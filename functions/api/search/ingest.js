// POST /api/search/ingest — index documents for a project (admin_key required).
// Server-to-server only: admin_key is a secret write key, so no CORS is offered.
// Body: { documents: [{ id, title, url, content }] }. Chunks + embeds + upserts to Vectorize
// under the project's namespace.
import {
  json,
  embed,
  chunk,
  projectByKey,
  bumpUsage,
  usageThisMonth,
  MAX_CHUNKS_PER_DOC,
  vecId,
  docIdFits,
  maxDocIdBytes,
} from "./_lib.js"

// The two per-request caps a caller can hit (the per-document one is MAX_CHUNKS_PER_DOC, in
// _lib.js, where delete.js needs it too). Exported for the same reason delete.js's twin is: each
// is quoted as a number in public/search-integration.md, and test/search-guide-limits.test.mjs
// pins the prose to the constant so neither side can move alone.
export const MAX_DOCS_PER_REQUEST = 100
export const MAX_CHUNKS_PER_REQUEST = 400
const PRUNE_BATCH = 1000 // vector ids per deleteByIds call (mirrors delete.js)
// How many truncated ids the response names. The count beside them carries the real total, and a
// request may hold 100 documents with ids of 200 characters each — naming them all would put 20 KB
// of diagnostics in a success response. Ten is enough to find the content that needs splitting.
export const MAX_REPORTED_IDS = 10
const j = (data, status = 200) => json(data, status, { cors: false })

export async function onRequestPost(context) {
  const { request, env } = context
  const url = new URL(request.url)
  const key =
    request.headers.get("x-pulld-admin-key") || url.searchParams.get("admin_key") || ""

  const project = await projectByKey(env, "admin_key", key)
  if (!project) return j({ error: "unauthorized" }, 401)
  if (!env.VEC || !env.AI) return j({ error: "search not configured" }, 503)

  let body
  try {
    body = await request.json()
  } catch {
    return j({ error: "bad json" }, 400)
  }
  const docs = Array.isArray(body?.documents) ? body.documents : []
  if (!docs.length) return j({ error: "no documents" }, 400)
  if (docs.length > MAX_DOCS_PER_REQUEST)
    return j({ error: `max ${MAX_DOCS_PER_REQUEST} documents per request` }, 400)

  const texts = []
  const meta = []
  // Tail chunk ids to prune after upserting (see below): when a doc is re-indexed with fewer
  // chunks than a previous version, the higher-index chunks would otherwise linger.
  const staleIds = []
  // What the request actually indexed, versus what it silently dropped. Not every entry in
  // `documents` becomes a document: one with no `id`, or with no text in title+content, produces no
  // chunks and is never written. Counting those charges the customer's monthly `docs` usage — which
  // usage-alert.mjs turns into a doc-quota alert — for content that isn't there, and reports them
  // back as indexed, so a caller with a broken field mapping sees `ok` and a full count while
  // search stays empty. Distinct ids: the same id twice in one request is the one document it
  // overwrites into.
  const indexedIds = new Set()
  // Documents whose text ran past MAX_CHUNKS_PER_DOC, so only the first chunks of them were
  // indexed. Distinct ids, the way `indexedIds` is — an id sent twice in one request is one
  // document, and one report.
  //
  // The cap itself is deliberate and unchanged; what was missing is that crossing it said nothing.
  // A 40,000-character article chunks to 54 and keeps 20, which is the first 15,150 characters:
  // the response was `ok: true, indexed_docs: 1, skipped_docs: 0, indexed_chunks: 20`, and 62% of
  // the document was dropped without a number anywhere naming it. Search then answers for the
  // opening of that article and has never seen the rest, which reads as a ranking problem rather
  // than as content that was never indexed.
  //
  // Its sibling limit is loud about exactly this: cross MAX_CHUNKS_PER_REQUEST and the request is
  // refused with `too_many_chunks` and a message naming both caps — which, until now, was the only
  // place a caller could learn the per-document one exists at all. The asymmetry was the bug: the
  // per-request cap costs the caller a retry, the per-document cap costs them content they believe
  // is searchable.
  const truncatedIds = new Set()
  // The same id sent twice in one request is one document, and the copy sent last is that
  // document. Both copies used to be chunked and upserted together, and the overlap was only
  // guarded against pruning: a 6-chunk version followed by a 1-chunk one wrote chunk 0 twice (in
  // one upsert batch, with no defined winner) and chunks 1..5 from the copy the request had just
  // replaced. Those five kept matching queries for content the caller had overwritten — the
  // documented "re-sending the same id overwrites that document", broken inside a single request.
  //
  // So only the last copy of each id that would actually be indexed is kept. A later copy that
  // indexes nothing (no text) does not supersede an earlier one with text: it is skipped and
  // counted as skipped, as it always was, because removing a document is the delete endpoint's
  // job and not a side effect of an empty entry.
  const prepared = docs.map((d) => {
    const id = String(d?.id ?? "").slice(0, 200)
    return { d, id, whole: id ? chunk(`${d.title ?? ""}\n${d.content ?? ""}`) : [] }
  })
  const lastCopy = new Map()
  prepared.forEach(({ id, whole }, i) => {
    if (whole.length) lastCopy.set(id, i)
  })

  // An id too long to fit inside a Vectorize vector id (see maxDocIdBytes in _lib.js) cannot be
  // stored, and sending it would fail the one upsert that carries every document in this request.
  // Refused whole and up front, the way too_many_chunks is — before embedding or charging anything
  // — with the offending ids named, so the caller learns which mapping to shorten instead of
  // retrying a 502. Only ids that would be written are checked: an entry with no text is skipped
  // whatever its id, as it always was.
  const tooLong = new Set()
  for (const { id, whole } of prepared) {
    if (whole.length && !docIdFits(project.id, id)) tooLong.add(id)
  }
  if (tooLong.size) {
    const max = maxDocIdBytes(project.id)
    return j(
      {
        error: "id_too_long",
        message:
          `Document ids must be at most ${max} bytes (UTF-8). Nothing in this request was ` +
          `indexed; shorten the ids listed in \`ids\` (a hash of a long path works) and resend.`,
        max_id_bytes: max,
        ids: [...tooLong].slice(0, MAX_REPORTED_IDS),
      },
      400
    )
  }
  let skipped = 0
  for (const [i, { d, id, whole }] of prepared.entries()) {
    if (!id) {
      skipped++
      continue
    }
    if (whole.length && lastCopy.get(id) !== i) continue // superseded later in this request
    const parts = whole.slice(0, MAX_CHUNKS_PER_DOC)
    if (whole.length > parts.length) truncatedIds.add(id)
    // A doc can shrink on re-index. Upserting only overwrites chunks 0..N-1; any higher-index
    // chunks from a previous, longer version would survive and keep matching queries —
    // contradicting the documented "re-sending the same id overwrites that document". Mark the
    // now-unused tail (N..MAX_CHUNKS_PER_DOC-1) for deletion. Skip empty docs (0 chunks): removing
    // a document is the delete endpoint's job, not a silent side effect of empty-content ingest.
    if (parts.length > 0) {
      indexedIds.add(id)
      for (let ci = parts.length; ci < MAX_CHUNKS_PER_DOC; ci++) {
        staleIds.push(vecId(project.id, id, ci))
      }
    } else {
      skipped++
    }
    for (let ci = 0; ci < parts.length; ci++) {
      if (texts.length >= MAX_CHUNKS_PER_REQUEST) {
        return j(
          {
            error: "too_many_chunks",
            message: `Content too large; split into more documents (max ${MAX_CHUNKS_PER_REQUEST} chunks/request, ${MAX_CHUNKS_PER_DOC} chunks/doc).`,
          },
          413
        )
      }
      texts.push(parts[ci])
      meta.push({
        vid: vecId(project.id, id, ci),
        docId: id,
        title: String(d.title ?? id).slice(0, 200),
        url: String(d.url ?? "").slice(0, 500),
        text: parts[ci].slice(0, 400),
      })
    }
  }
  if (!texts.length) return j({ error: "nothing to index" }, 400)

  // Enforce the plan's monthly document quota, mirroring the query quota in query.js. It was
  // already defined (search_projects.doc_limit), metered (the `docs` bump below) and reported on
  // (usage-alert.mjs alerts at 80% of it; public/search-integration.md sells the Pro plan's 5,000)
  // — but nothing refused a request over it, so indexing was effectively unlimited and the alert
  // had no backstop. Checked after parsing and before embed/upsert, because those are the Workers
  // AI and Vectorize costs the quota exists to bound; a query is one cheap unit, so query.js can
  // afford to bump first and compare afterwards. Only the documents that will actually be indexed
  // count, matching what the meter charges. An absent limit falls back to the schema default the
  // same way q_limit does; a non-numeric one fails open, since blocking a paying customer over a
  // bad column value is the worse failure.
  //
  // What the meter charges is a *flow*, not a stock: nothing tracks which ids a project already
  // holds, so re-indexing a document costs another unit (test/ingest-count.test.mjs pins this).
  // The message has to say so. Called "indexed this month" it reads as a count of stored
  // documents, and the obvious remedy — send fewer per request — does nothing, because the quota
  // is monthly and splitting a batch changes no total. The customer following the guide's
  // build-time recipe hits this by re-sending an unchanged catalogue on every deploy, and the only
  // fix that works is to send less often or only what changed.
  const docLimit = Number(project.doc_limit ?? 200)
  if (Number.isFinite(docLimit)) {
    const already = await usageThisMonth(env, project.id, "docs")
    if (already + indexedIds.size > docLimit) {
      return j(
        {
          error: "quota_exceeded",
          message:
            `Monthly document limit reached (${already}/${docLimit} sent this month). Every ` +
            `document sent counts, including re-indexing an id you already have — send only what ` +
            `changed, or wait for next month. Splitting this batch will not help.`,
          docs_this_month: already,
          doc_limit: docLimit,
        },
        429
      )
    }
  }

  let embeddings
  try {
    embeddings = await embed(env, texts)
  } catch (e) {
    console.error("ingest embed failed:", e?.message || e)
    return j({ error: "embedding failed" }, 502)
  }
  if (embeddings.length !== texts.length) {
    return j({ error: "embedding count mismatch" }, 502)
  }

  const vectors = embeddings.map((values, i) => ({
    id: meta[i].vid,
    values,
    namespace: project.id,
    metadata: {
      docId: meta[i].docId,
      title: meta[i].title,
      url: meta[i].url,
      text: meta[i].text,
    },
  }))

  try {
    await env.VEC.upsert(vectors)
  } catch (e) {
    console.error("ingest upsert failed:", e?.message || e)
    return j({ error: "upsert failed" }, 502)
  }

  // Prune orphaned tail chunks left by previous, longer versions of these docs. Never delete a
  // vector we just wrote — only one copy of an id is written now (see `lastCopy` above), so this is
  // a backstop that keeps a future change to that rule from pruning fresh content. Best-effort:
  // the new content is already indexed, so a prune hiccup degrades to a few stale chunks (which the
  // next re-index or an explicit delete clears), not a failed update.
  const upserted = new Set(vectors.map((v) => v.id))
  const toPrune = staleIds.filter((vid) => !upserted.has(vid))
  if (toPrune.length) {
    try {
      for (let i = 0; i < toPrune.length; i += PRUNE_BATCH) {
        await env.VEC.deleteByIds(toPrune.slice(i, i + PRUNE_BATCH))
      }
    } catch (e) {
      console.error("ingest prune failed:", e?.message || e)
    }
  }

  const docsThisMonth = await bumpUsage(env, project.id, "docs", indexedIds.size)
  return j({
    ok: true,
    indexed_docs: indexedIds.size,
    skipped_docs: skipped,
    // Always present, `skipped_docs`-style, rather than appearing only when non-zero: a field a
    // caller has to check for the existence of before reading is one they will read as 0.
    truncated_docs: truncatedIds.size,
    truncated_ids: [...truncatedIds].slice(0, MAX_REPORTED_IDS),
    indexed_chunks: vectors.length,
    docs_this_month: docsThisMonth,
  })
}
