// Handler-level tests for how long a document id may be. A document id is stored inside every
// Vectorize vector id the document is chunked into (`<project>:<doc>:<chunk>`), and Vectorize
// refuses a vector id over MAX_VECTOR_ID_BYTES — refusing with it the single upsert that carries
// the whole request. ingest accepted ids up to 200 characters, so one ordinary 45-byte path slug
// failed every document in its batch as `502 upsert failed`, naming none of them.
//
// The contract pinned here: an id that cannot fit is refused up front, by name, before anything is
// embedded, written or charged; an id at the exact budget is indexed with every chunk id inside the
// limit; and the budget is counted in UTF-8 bytes, which is what Vectorize counts. The fake in
// _ingest-env.mjs enforces the same limit, so a handler that let an over-length id through would
// fail here with Vectorize's error instead of passing on a permissive fake.
import { test } from "node:test"
import assert from "node:assert/strict"
import { onRequestPost, MAX_REPORTED_IDS } from "../functions/api/search/ingest.js"
import {
  MAX_CHUNKS_PER_DOC,
  MAX_VECTOR_ID_BYTES,
  maxDocIdBytes,
  vecId,
} from "../functions/api/search/_lib.js"
import { newProjectId } from "../functions/api/polar-webhook.js"
import { fakeEnv, request, PROJECT } from "./_ingest-env.mjs"

const bytes = (s) => new TextEncoder().encode(s).length
const BUDGET = maxDocIdBytes(PROJECT)

test("maxDocIdBytes: every chunk id of an id at the budget fits, and one byte more does not", () => {
  // Measured on a project id the webhook actually mints, not only on the test fixture's.
  for (const project of [PROJECT, newProjectId()]) {
    const max = maxDocIdBytes(project)
    const edge = "a".repeat(max)
    for (let ci = 0; ci < MAX_CHUNKS_PER_DOC; ci++) {
      assert.ok(bytes(vecId(project, edge, ci)) <= MAX_VECTOR_ID_BYTES, `chunk ${ci} overflows`)
    }
    // The last chunk index is the one the budget is tight against.
    const over = vecId(project, "a".repeat(max + 1), MAX_CHUNKS_PER_DOC - 1)
    assert.equal(bytes(over), MAX_VECTOR_ID_BYTES + 1)
  }
})

test("ingest: an id at the byte budget is indexed, its longest chunk id exactly at the limit", async () => {
  const { env, upserted } = fakeEnv()
  const edge = "e".repeat(BUDGET)
  // Long enough to reach the last chunk index, which carries the most digits.
  const content = "word ".repeat(6000)
  const res = await onRequestPost({ request: request([{ id: edge, content }]), env })

  assert.equal(res.status, 200)
  assert.equal(upserted.length, MAX_CHUNKS_PER_DOC)
  assert.equal(Math.max(...upserted.map(bytes)), MAX_VECTOR_ID_BYTES)
})

test("ingest: an id one byte over is refused whole, by name, before anything is spent", async () => {
  const { env, upserted, deleted, docBumps } = fakeEnv()
  const tooLong = "o".repeat(BUDGET + 1)
  const res = await onRequestPost({
    request: request([
      { id: "fine", content: "alpha beta" },
      { id: tooLong, content: "gamma delta" },
    ]),
    env,
  })

  assert.equal(res.status, 400)
  const b = await res.json()
  assert.equal(b.error, "id_too_long")
  assert.equal(b.max_id_bytes, BUDGET)
  assert.deepEqual(b.ids, [tooLong])
  // Nothing written, pruned or charged — the same "refused whole" the guide promises.
  assert.deepEqual(upserted, [])
  assert.deepEqual(deleted, [])
  assert.deepEqual(docBumps, [])
})

test("ingest: the budget is in UTF-8 bytes, not characters", async () => {
  // "é" is two bytes: half the budget in characters is already the whole budget in bytes.
  const atBudget = "é".repeat(BUDGET / 2)
  const over = atBudget + "é"
  assert.equal(bytes(atBudget), BUDGET)

  const ok = await onRequestPost({ request: request([{ id: atBudget, content: "x" }]), env: fakeEnv().env })
  assert.equal(ok.status, 200)

  const refused = await onRequestPost({ request: request([{ id: over, content: "x" }]), env: fakeEnv().env })
  assert.equal(refused.status, 400)
  assert.deepEqual((await refused.json()).ids, [over])
})

test("ingest: the refusal names each over-length id once, and at most MAX_REPORTED_IDS of them", async () => {
  const ids = Array.from({ length: MAX_REPORTED_IDS + 5 }, (_, i) => `${i}-`.padEnd(BUDGET + 1, "q"))
  const docs = [...ids, ids[0]].map((id) => ({ id, content: "text" }))
  const res = await onRequestPost({ request: request(docs), env: fakeEnv().env })

  assert.equal(res.status, 400)
  const named = (await res.json()).ids
  assert.equal(named.length, MAX_REPORTED_IDS)
  assert.equal(new Set(named).size, named.length)
})

test("ingest: an over-length id on an entry with no text is skipped, not refused", async () => {
  // Such an entry is never written, so its id never reaches Vectorize: it stays the skipped entry
  // it always was rather than costing the rest of the request.
  const { env, upserted } = fakeEnv()
  const res = await onRequestPost({
    request: request([
      { id: "fine", content: "alpha beta" },
      { id: "s".repeat(BUDGET + 1), content: "" },
    ]),
    env,
  })

  assert.equal(res.status, 200)
  const b = await res.json()
  assert.equal(b.indexed_docs, 1)
  assert.equal(b.skipped_docs, 1)
  assert.deepEqual(upserted, [vecId(PROJECT, "fine", 0)])
})
