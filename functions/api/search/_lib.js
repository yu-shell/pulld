// Shared helpers for pulld Search (semantic search). Underscore prefix = not routed.

const EMBED_MODEL = "@cf/baai/bge-m3" // multilingual, 1024-dim, cheap

// Max chunks (vectors) a single document is split into. ingest caps at this; delete removes the
// full `<project>:<id>:<0..MAX_CHUNKS_PER_DOC-1>` range, so both must use the same value.
export const MAX_CHUNKS_PER_DOC = 20

// Vector id for one chunk: `<project>:<doc>:<chunkIndex>`. ingest writes these ids and delete
// reconstructs the same 0..MAX_CHUNKS_PER_DOC-1 range to remove a document — so the two endpoints
// MUST derive the id identically. Centralize the format here so they can never silently drift and
// leave orphaned vectors that keep matching queries.
export const vecId = (projectId, docId, ci) => `${projectId}:${docId}:${ci}`

// Vectorize refuses a vector id longer than 64 bytes
// (https://developers.cloudflare.com/vectorize/platform/limits/). A document id is only part of
// one: vecId wraps it in the project id and a chunk index, so the document id's own budget is
// whatever those leave — 44 bytes for a webhook-provisioned project (`prj_` + 12 hex characters).
//
// ingest used to accept document ids up to 200 characters, and nothing between the request and
// Vectorize knew the real limit. A 45-byte id is an ordinary path slug, and one of them in a batch
// put an over-length id into the single upsert call that carries the whole request — a call the
// documented limit says Vectorize refuses — so every document in it failed together as
// `502 upsert failed`, with nothing naming which id did it. The
// fakes in test/ never enforced the limit either, which is why no test could show it.
export const MAX_VECTOR_ID_BYTES = 64

const utf8Bytes = (s) => new TextEncoder().encode(s).length

// The longest document id, in UTF-8 bytes, whose every chunk id fits MAX_VECTOR_ID_BYTES. Measured
// against the last chunk index, which has the most digits, so chunk 0 fits whenever chunk 19 does.
export const maxDocIdBytes = (projectId) =>
  MAX_VECTOR_ID_BYTES - utf8Bytes(vecId(projectId, "", MAX_CHUNKS_PER_DOC - 1))

export const docIdFits = (projectId, docId) => utf8Bytes(docId) <= maxDocIdBytes(projectId)

export function json(data, status = 200, opts = {}) {
  const { cors = true, ...extra } = opts
  const headers = {
    "content-type": "application/json",
    "cache-control": "no-store",
    ...extra,
  }
  // CORS only for the public query endpoint; ingest is server-to-server (secret admin key).
  if (cors) {
    headers["access-control-allow-origin"] = "*"
    // Sending a header cross-origin is not the same as letting the page read it. A browser hands
    // `fetch` only the seven CORS-safelisted response headers (cache-control, content-language,
    // content-length, content-type, expires, last-modified, pragma) unless the response names the
    // others here — everything else is on the wire and invisible to `res.headers.get(...)`.
    //
    // The one that mattered: the burst limiter answers 429 with `retry-after`, and
    // public/search-integration.md documents that header as part of a contract it describes in the
    // same breath as "Public and CORS-enabled … from the browser". So the header telling the
    // documented audience how long to back off was the one header they could not read; every
    // browser client had to fall back to a guessed delay while the real number sat in the response.
    // Nothing showed it: curl and the unit test both read the header straight off the response,
    // where it has always been present, and only a real cross-origin page sees the null.
    //
    // Derived from the headers this helper was explicitly asked to add rather than from a literal
    // list, so the next non-safelisted header added through the same door arrives readable instead
    // of repeating this. Naming a safelisted one (a `cache-control` override) is a no-op, and
    // naming one the response does not carry is allowed — so the rule needs no exceptions.
    //
    // It belongs on the actual response, not on the preflight: `cors()` below answers OPTIONS, and
    // access-control-expose-headers is ignored there.
    const exposed = Object.keys(extra)
    if (exposed.length) headers["access-control-expose-headers"] = exposed.join(", ")
  }
  return new Response(JSON.stringify(data), { status, headers })
}

export function cors() {
  return new Response(null, {
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type,x-pulld-key,x-pulld-admin-key",
      "access-control-max-age": "86400",
    },
  })
}

// Embed texts in batches (Workers AI caps batch size).
export async function embed(env, texts, batch = 50) {
  const out = []
  for (let i = 0; i < texts.length; i += batch) {
    const part = texts.slice(i, i + batch)
    const res = await env.AI.run(EMBED_MODEL, { text: part })
    const data = res?.data ?? []
    out.push(...data)
  }
  return out
}

// Naive length-based chunking with overlap.
export function chunk(text, size = 900, overlap = 150) {
  const clean = String(text || "").replace(/\s+/g, " ").trim()
  if (!clean) return []
  const out = []
  const step = Math.max(1, size - overlap)
  for (let i = 0; i < clean.length; i += step) {
    out.push(clean.slice(i, i + size))
    if (i + size >= clean.length) break
  }
  return out
}

const KEY_FIELDS = new Set(["admin_key", "query_key"])

export async function projectByKey(env, field, key) {
  if (!key || !KEY_FIELDS.has(field) || !env.DB) return null
  try {
    return await env.DB.prepare(
      `SELECT * FROM search_projects WHERE ${field} = ? AND active = 1`
    )
      .bind(key)
      .first()
  } catch {
    return null
  }
}

export function monthKey() {
  return new Date().toISOString().slice(0, 7) // YYYY-MM
}

export const RL_WINDOW = 60 // seconds per fixed window
export const RL_LIMIT = 120 // requests per window per key, when a caller names no tighter one

// Short-window burst limit, defense-in-depth on top of the monthly quota: a flood from one client
// can't drain a customer's quota or spike cost in minutes. Fixed window counter in D1 (strongly
// consistent — KV's read-after-write is too loose for a limiter; Pages doesn't support the native
// rate-limit binding). Fail-open on any error so a limiter hiccup never takes search down. Returns
// true when the caller should be rejected (429).
//
// `limit` is per call rather than one constant for the whole service, because the two endpoints
// that need bounding are not bounding the same thing. 120/window is sized for search-as-you-type,
// where the limiter exists to stop a runaway client spending a customer's query quota — a budget
// question, and one the caller has already authenticated for. /api/search/account is reached with
// no credential at all and answers with a secret `admin_key`, so there the limiter is the only
// ceiling on guessing at license keys and on how much work an anonymous caller can make this
// Worker do (one outbound Polar call plus a D1 read per listed key). A search-sized allowance is
// the wrong ceiling for that, and hardcoding one here would have made the account endpoint pay
// for the shape of a different endpoint's traffic.
//
// A non-positive or non-numeric limit falls back to RL_LIMIT rather than through the comparison:
// `n > NaN` is false for every n, so a typo in a caller's constant would not loosen the limit, it
// would silently remove it — and a limiter that never fires looks exactly like a quiet hour.
export async function rateLimited(env, key, limit = RL_LIMIT) {
  if (!env.DB) return false
  const cap = Number.isFinite(limit) && limit > 0 ? limit : RL_LIMIT
  try {
    const bucket = Math.floor(Date.now() / 1000 / RL_WINDOW)
    const row = await env.DB.prepare(
      "INSERT INTO rate_limits (k, bucket, n) VALUES (?, ?, 1) " +
        "ON CONFLICT(k, bucket) DO UPDATE SET n = n + 1 RETURNING n"
    )
      .bind(key, bucket)
      .first()
    // Opportunistically prune stale buckets so the table can't grow unbounded (fire-and-forget).
    if (Math.random() < 0.02) {
      env.DB.prepare("DELETE FROM rate_limits WHERE bucket < ?").bind(bucket).run().catch(() => {})
    }
    return (row?.n ?? 0) > cap
  } catch {
    return false
  }
}

// How long a refused caller must actually wait, in seconds: the time left in the fixed window
// `rateLimited` counts in. The counter is keyed on `Math.floor(now / RL_WINDOW)` and the refusal
// lifts at that bucket's end and nowhere else, so the number is derivable — and both 429s put a
// different guess in the header instead.
//
// query.js sent a flat `10`. Measured against the bucket it is refused in, that lands the retry
// back inside the same window at 50 of the 60 second-positions in it: a client that obeys the
// header is refused again 83% of the time, up to five times over, each retry another D1 write on
// the counter. It does not extend the block — a fixed window rolls on the clock, not on the last
// request — but it is paid for on both sides, and it is the one number a browser client can read.
// json() exposes this header cross-origin precisely so the documented audience can stop guessing
// a backoff; what they could read was a guess. account.js sent the whole `RL_WINDOW`, which is
// never early but over-waits by up to a window.
//
// Floored at 1, never 0: `retry-after: 0` reads as "retry immediately" to a client that honours
// it, which is the one answer a limiter must not give. Read off the clock when the response is
// built rather than carried out of `rateLimited`, so a window that rolls between the two is
// over-reported by at most one window — the harmless direction, and the rare one.
export const retryAfterSeconds = (now = Date.now()) => {
  const sec = now / 1000
  return Math.max(1, Math.ceil((Math.floor(sec / RL_WINDOW) + 1) * RL_WINDOW - sec))
}

const COUNTERS = new Set(["queries", "docs"])

async function readUsage(env, project, counter, month) {
  const row = await env.DB.prepare(
    `SELECT ${counter} AS n FROM search_usage WHERE project = ? AND month = ?`
  )
    .bind(project, month)
    .first()
  return Number(row?.n) || 0
}

// The read-only companion to bumpUsage. A query costs one unit, so query.js can bump first and
// compare the new total against the plan. Ingest cannot: by the time a total exists it has already
// embedded and upserted every chunk of the request, which is the cost the quota is there to bound.
// Reading the running total up front is what lets that quota be enforced before the work runs.
export async function usageThisMonth(env, project, counter) {
  if (!COUNTERS.has(counter) || !env.DB) return 0
  try {
    return await readUsage(env, project, counter, monthKey())
  } catch {
    return 0
  }
}

// Increment a usage counter for this month and return the new total.
export async function bumpUsage(env, project, counter, by = 1) {
  if (!COUNTERS.has(counter) || !env.DB) return 0
  const m = monthKey()
  try {
    await env.DB.prepare(
      `INSERT INTO search_usage (project, month, ${counter}) VALUES (?, ?, ?) ` +
        `ON CONFLICT(project, month) DO UPDATE SET ${counter} = ${counter} + ?`
    )
      .bind(project, m, by, by)
      .run()
    return await readUsage(env, project, counter, m)
  } catch {
    return 0
  }
}
