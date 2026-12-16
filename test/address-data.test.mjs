// fetchAddressData builds the per-country table address-input.tsx carries, and `--check` trusts
// what it returns. These pin the line between a country upstream has no file for (left out) and a
// country that was never asked because its fetch failed (the run is refused).
// No network: the fetch is a stand-in.
import { test } from "node:test"
import assert from "node:assert/strict"

import { buildTable, fetchAddressData } from "../scripts/address-data.mjs"

const json = (body) => ({ ok: true, status: 200, json: async () => body })
const status = (code) => ({ ok: false, status: code, json: async () => ({}) })

const ZZ = { fmt: "%N%n%O%n%A%n%C", require: "AC" }

/** `files` maps a path under /data ("" for the list, "ZZ", a country code) to its response. */
function fakeFetch(files) {
  const asked = []
  const impl = async (url) => {
    asked.push(url)
    const key = url.replace(/^.*\/ssl-address\/data\/?/, "")
    return files[key] ?? status(404)
  }
  impl.asked = asked
  return impl
}

const listed = (codes, extra = {}) => ({
  "": json({ countries: codes.join("~") }),
  ZZ: json(ZZ),
  ...extra,
})

test("every listed country with a file is returned", async () => {
  const data = await fetchAddressData(
    fakeFetch(
      listed(["JP", "US"], {
        JP: json({ fmt: "〒%Z%n%S%n%A", require: "ASZ" }),
        US: json({ fmt: "%A%n%C, %S %Z", require: "ACSZ" }),
      })
    )
  )
  assert.deepEqual(Object.keys(data.countries), ["JP", "US"])
  assert.deepEqual(data.zz, ZZ)
  assert.equal(buildTable(data).table.JP.order, "ZSA")
})

test("a country upstream has no file for is left out, not refused", async () => {
  const data = await fetchAddressData(
    fakeFetch(listed(["JP", "XX"], { JP: json({ fmt: "%Z%S%A" }), XX: status(404) }))
  )
  assert.deepEqual(Object.keys(data.countries), ["JP"])
})

for (const code of [429, 403, 500, 503]) {
  test(`an HTTP ${code} on a country refuses the run instead of shrinking the table`, async () => {
    // Before the fix this resolved without JP, which `--check` reported as drift with
    // `upstream: null` — upstream apparently no longer knowing Japan.
    await assert.rejects(
      fetchAddressData(
        fakeFetch(listed(["JP", "US"], { JP: status(code), US: json({ fmt: "%A%C" }) }))
      ),
      (e) => e.message.includes("/JP") && e.message.includes(`HTTP ${code}`)
    )
  })
}

for (const key of ["", "ZZ"]) {
  const what = key || "the country list"
  test(`a failed fetch of ${what} is refused with its URL, not a TypeError later`, async () => {
    const files = listed(["US"], { US: json({ fmt: "%A%C" }) })
    files[key] = status(503)
    await assert.rejects(fetchAddressData(fakeFetch(files)), (e) => e.message.includes("HTTP 503"))
  })
}

test("an empty country list is refused rather than read as zero countries", async () => {
  await assert.rejects(
    fetchAddressData(fakeFetch({ "": json({}), ZZ: json(ZZ) })),
    /no country list/
  )
})
