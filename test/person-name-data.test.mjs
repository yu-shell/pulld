// fetchNameOrders decides which languages name-input.tsx renders surname-first, and `--check`
// trusts what it reports. These pin the line between a locale upstream did not answer for
// (`missing`) and a locale that was never asked because its fetch failed (the run is refused).
// No network: the fetch is a stand-in.
import { test } from "node:test"
import assert from "node:assert/strict"

import { fetchNameOrders, languagesOf } from "../scripts/person-name-data.mjs"

const json = (body) => ({ ok: true, status: 200, json: async () => body })
const status = (code) => ({ ok: false, status: code, json: async () => ({}) })

/** A locale's personNames.json, listing `surnameFirst` as the locales it writes surname-first. */
const names = (locale, surnameFirst) =>
  json({ main: { [locale]: { personNames: { surnameFirst } } } })

/** `files` maps a locale to the response its personNames.json gets; the list is its keys. */
function fakeFetch(files) {
  const asked = []
  const impl = async (url) => {
    asked.push(url)
    if (url.includes("api.github.com")) return json(Object.keys(files).map((name) => ({ name })))
    const locale = url.split("/").at(-2)
    return files[locale] ?? status(404)
  }
  impl.asked = asked
  return impl
}

test("locales are sorted by the order they report for themselves", async () => {
  const out = await fetchNameOrders(
    fakeFetch({
      ja: names("ja", ["ja", "ko", "zh"]),
      // `en` lists other languages as surname-first, never itself.
      en: names("en", ["ja", "ko", "zh"]),
      "hu-HU": names("hu-HU", ["hu"]),
    })
  )
  assert.equal(out.total, 3)
  assert.deepEqual(out.surnameFirst, ["hu-HU", "ja"])
  assert.deepEqual(out.givenFirst, ["en"])
  assert.deepEqual(out.missing, [])
  assert.deepEqual(languagesOf(out.surnameFirst), ["hu", "ja"])
})

test("a locale upstream has nothing for is missing, not given-first", async () => {
  const out = await fetchNameOrders(
    fakeFetch({
      ja: names("ja", ["ja"]),
      gone: status(404),
      empty: json({ main: { empty: {} } }),
    })
  )
  assert.deepEqual(out.surnameFirst, ["ja"])
  assert.deepEqual(out.givenFirst, [])
  assert.deepEqual(out.missing, ["empty", "gone"])
})

for (const code of [429, 403, 500, 503]) {
  test(`an HTTP ${code} refuses the run instead of shrinking the set`, async () => {
    // Before the fix this resolved with `ko` in `missing` and out of `surnameFirst`, which
    // `--check` reported as upstream no longer listing Korean.
    await assert.rejects(
      fetchNameOrders(fakeFetch({ ja: names("ja", ["ja"]), ko: status(code) })),
      (e) => e.message.includes("ko") && e.message.includes(`HTTP ${code}`)
    )
  })
}

test("a refused run stops handing out locales", async () => {
  const files = { bad: status(503) }
  for (let i = 0; i < 200; i++) files[`l${i}`] = names(`l${i}`, [])
  const impl = fakeFetch(files)
  await assert.rejects(fetchNameOrders(impl))
  // The rejection arrives while the other workers are still running; let them drain before
  // counting, or a worker that keeps going would not have had time to show it.
  await new Promise((resolve) => setTimeout(resolve, 20))
  // One list request plus at most one file per worker already in flight, not all 201 files.
  assert.ok(impl.asked.length < 50, `asked ${impl.asked.length} URLs after the run was refused`)
})
