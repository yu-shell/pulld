# pulld Search — integration guide

Hosted semantic (meaning-based) search for your app. You index your content; queries match by
meaning and return ranked results — no vector database or embedding pipeline to run.

This guide is written so an AI coding agent can wire pulld Search end to end. Follow it in order.

## 1. Get your keys

After subscribing, your keys appear at <https://pulld.pages.dev/account> — Polar's post-checkout
redirect opens it automatically. You can also paste your Polar license key there anytime, or fetch
them with `GET https://pulld.pages.dev/api/search/account?license=<POLAR_LICENSE_KEY>`.

That endpoint answers with your secret `admin_key`, so it is rate-limited to **20 lookups / 60s per
IP** — ample for the page, which fetches once per load, but not something to put in a loop. Over it
you get `429 { "error": "rate_limited" }` with a `retry-after` header carrying the seconds left in
the current window; read your keys once and keep them in your own secret store rather than fetching
them per deploy.

You get two keys:

- `query_key` (starts `pk_`) — **public**, read-only, safe in client code. Used to **search**.
- `admin_key` (starts `ak_`) — **secret**, server-side only. Used to **index** (ingest). Never ship it to the browser or commit it.

## 2. Wire search into the UI

With pulld's command-palette component, one line:

```tsx
import { CommandPalette, pulldSearchSource } from "@/components/ui/command-palette"

;<CommandPalette source={pulldSearchSource({ queryKey: "pk_your_public_key" })} />
```

Or call the query endpoint directly from any UI:

```
GET https://pulld.pages.dev/api/search/query?key=<query_key>&q=<text>&limit=8
→ { "results": [ { "id", "label", "url", "snippet", "score" } ] }
```

Public and CORS-enabled — `GET`, `POST` and the `x-pulld-key` header are all allowed from the
browser.

Rules:

- `limit` is how many documents come back. Default **8**, range **1–20**. A value outside that
  range is clamped rather than rejected, a fractional one is floored, and a non-numeric one falls
  back to the default — so a stray `?limit=` never fails the request.
- **Fewer than `limit` results is normal, not an error.** A long document is stored as several
  neighbouring chunks; matches are over-fetched and then deduped to one row per document, so a
  query whose best matches all come from the same few documents returns a shorter list.
- `key` may travel in an `x-pulld-key` header instead of the query string. It is the same public
  `query_key` — the header just keeps it out of URLs, referrers and access logs.
- `POST` takes the same three fields as a JSON body: `{ "q", "key", "limit" }`. Use it when the
  query text is long enough to be awkward in a URL. A field present in the body wins over the same
  one in the query string.
- **An empty or whitespace-only `q` returns `{ "results": [] }` without spending a query against
  your monthly quota**, so a palette that fires on every keystroke pays nothing for the empty box
  it opens in. It still counts against the burst limit below — keep the debounce.
- Errors: `401 { "error": "unauthorized" }` for a missing, unknown or deactivated `query_key`;
  `429 { "error": "rate_limited" }` with a `retry-after` header when the burst limit is hit; and
  `429 { "error": "quota_exceeded" }` once the month's queries are spent (see Notes & limits).

Rate-limited to 120 requests / 60s per `query_key` + IP. The window is a fixed one, so the
`retry-after` on a 429 is the number of seconds left in it: wait that out and the next request is
served, retry sooner and it is refused again (and the early retry still counts against the window).

## 3. Index your content (ingest)

Search only returns what you have indexed. Send your content — docs, help articles, products, FAQ —
to the ingest endpoint. Server-to-server only (uses the secret `admin_key`).

```
POST https://pulld.pages.dev/api/search/ingest
Headers: x-pulld-admin-key: <admin_key>
         content-type: application/json
Body:    { "documents": [ { "id", "title", "url", "content" } ] }
→ { "ok": true, "indexed_docs": N, "skipped_docs": S, "truncated_docs": T,
     "truncated_ids": [...], "indexed_chunks": M, "docs_this_month": K }
```

Rules:

- Up to **100 documents per request** (each doc is chunked: ≤20 chunks/doc, ≤400 chunks/request).
  A request over the per-request total is refused whole with
  `413 { "error": "too_many_chunks" }` — split it into more requests.
- **The chunk total is the cap that binds first, so 100 is not a batch size.** 100 documents only
  fit in one request while each is under ~3,000 characters of text; a catalogue of ordinary pages
  is refused on the chunk total long before the document count matters — at 10,000 characters a
  page, 28 fit. **A batch of 20 documents can never cross the chunk total**, whatever it contains:
  a document is itself capped at 20 chunks, so 20 of them cannot pass 400. Step 4's script batches
  at 20 for that reason, and a refused request indexes nothing — read the status (see step 4).
- **A document longer than 20 chunks (~15,000 characters of text) is indexed only up to that
  point, and the rest is not searchable.** The request still succeeds, and the documents it
  happened to are reported in `truncated_docs` (how many) and `truncated_ids` (which ones, up to
  10 of them). This is the one limit that costs you content rather than a retry, so treat
  a non-zero `truncated_docs` as a signal to split that document into several — one per section,
  each with its own `id` and a `url` pointing at that section, which also makes the result the
  command palette navigates to land where the answer is.
- `id` is your stable key. **Re-sending the same `id` overwrites** that document — that is how you update it.
  Within one request too: if an `id` appears more than once, the last copy with text is the one indexed.
  An `id` may be **at most 44 bytes** of UTF-8 — 44 ASCII characters, fewer for other scripts.
  A request carrying a longer one is refused whole with
  `400 { "error": "id_too_long", "max_id_bytes", "ids": [...] }` and nothing in it is indexed;
  use a short slug, or a hash of a long path.
- `url` is where a result points (the command palette navigates there on select).
- `content` is the text searched over; `title` becomes the result label.
- A document with no `id`, or with no text in `title` + `content`, is **skipped** and reported in
  `skipped_docs`. `indexed_docs` counts only documents actually indexed (distinct `id`s), and only
  those count toward your monthly doc usage — so check `skipped_docs` after a run: a non-zero value
  usually means a field-mapping bug on your side, not an empty result set on ours.
- **The doc quota counts documents you send each month, not documents you have stored.** Every
  document that gets indexed is charged, including re-sending an `id` you already indexed — so a
  full re-index of 300 documents costs 300 against the month whether it is the first one this month
  or the twentieth. (Sending the same `id` twice *within one request* is still one document: it is
  one overwrite. Skipped documents are never charged.) Nothing is credited back when you delete.
- A request that would take you past your monthly doc quota is rejected whole, with
  `429 { "error": "quota_exceeded", "docs_this_month", "doc_limit" }`, and nothing in it is indexed
  or charged. Splitting the same content over more requests does not help — the quota is monthly,
  not per request. Send only what changed (see step 4), or wait for the next month.

Example:

```bash
curl -X POST https://pulld.pages.dev/api/search/ingest \
  -H "x-pulld-admin-key: ak_your_secret_key" \
  -H "content-type: application/json" \
  -d '{"documents":[{"id":"refunds","title":"Refund policy","url":"/docs/refunds","content":"You can request a refund within 30 days of purchase..."}]}'
```

### Remove documents

To remove documents (e.g. content was deleted or unpublished), POST their ids to the delete
endpoint. Server-to-server, same `admin_key`.

```
POST https://pulld.pages.dev/api/search/delete
Headers: x-pulld-admin-key: <admin_key>
         content-type: application/json
Body:    { "ids": ["refunds", "old-article"] }
→ { "ok": true, "deleted_docs": 2 }
```

Up to 100 ids per request, counted as sent — a repeated id spends two of them. Repeating an
`id` within one request still removes one document and is reported once in `deleted_docs`,
the way ingest counts a repeated `id` as one document. Deleting an id that doesn't exist is a
harmless no-op — including one over the 44-byte `id` limit, which can never have been indexed.

## 4. Keep the index in sync

pulld does **not** crawl your site — you push content. Pick whichever fits your stack, with one
number in view: each document you send costs one against the month's doc quota **every time you
send it** (see step 3). How often you re-send the whole catalogue is therefore the main thing that
decides whether your quota fits, not how much content you have.

**A. Build-time (simplest).** Add a script to your build/deploy that reads your content and POSTs it.
It re-runs on every deploy, so the index tracks your latest content — and re-charges the whole
catalogue each time: budget `documents × deploys per month`. Good for a small catalogue or an
occasional deploy; if that product exceeds your quota, use B.

```ts
// scripts/index-content.ts — run in CI/build. PULLD_ADMIN_KEY is a server-side secret.
const docs = await loadAllDocs() // your markdown / CMS / DB → [{ id, title, url, content }]

// 20, not the 100-document cap: a document is capped at 20 chunks and a request at 400, so 20
// documents is the largest batch that cannot be refused with a 413 (see step 3).
const BATCH = 20
let skipped = 0
const truncated: string[] = []

for (let i = 0; i < docs.length; i += BATCH) {
  const res = await fetch("https://pulld.pages.dev/api/search/ingest", {
    method: "POST",
    headers: {
      "x-pulld-admin-key": process.env.PULLD_ADMIN_KEY!,
      "content-type": "application/json",
    },
    body: JSON.stringify({ documents: docs.slice(i, i + BATCH) }),
  })
  const body = await res.json()
  // Fail the build. A refused batch indexes nothing at all — a 413 or a 429 nobody reads is a
  // green deploy over content that search has never seen.
  if (!res.ok) throw new Error(`ingest ${res.status}: ${JSON.stringify(body)}`)
  skipped += body.skipped_docs
  truncated.push(...body.truncated_ids)
}

// Both succeed quietly, and both mean content is missing: `skipped_docs` is usually a field
// mapping that produced no id or no text, `truncated_ids` are documents to split (see step 3).
if (skipped) console.warn(`${skipped} document(s) skipped — check your id/title/content mapping`)
if (truncated.length) console.warn(`truncated, split these: ${truncated.join(", ")}`)
```

**B. On-change (freshest, and the cheapest against the quota).** In your CMS's publish/update
webhook, POST just the changed document(s) with the same `id` to overwrite. Only what actually
changed is charged, so the monthly cost tracks how much you edit rather than how much you have.

**C. Manual.** Run the build-time script by hand whenever content changes. Same cost as A, once per
run.

Keep `admin_key` as a server-side secret (e.g. `PULLD_ADMIN_KEY`) — never in client code or git.

## Notes & limits

- Pro plan: 50,000 queries/month, 5,000 documents indexed per month. Both are monthly counters and
  both reset at the start of each UTC month — the doc one charges each document you send,
  re-indexes included (step 3), so it is not a cap on how many documents your index may hold.
- Multilingual (English, Japanese, and more) for both content and queries.
- Indexing and deletion are asynchronous — a freshly ingested or removed document can take a few
  seconds to take effect in search results.
- Update a document by re-indexing it with the same `id`; remove it with the delete endpoint above.
