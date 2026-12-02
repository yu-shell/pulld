// semver-input holds a version or a range, and every way it can be wrong is a comparison that
// reads correct on the examples people check. The cases below are written to fail against the
// versions that go wrong:
//
//   - `a < b` on the text, which puts `1.10.0` before `1.9.0`.
//   - `Intl.Collator(undefined, { numeric: true })`, which fixes that pair and still reports a
//     release as older than its own pre-release.
//   - `Number(field)` for the three numbers, which reads `1.01.0` as a valid `1.1.0`, and
//     `parseInt`, which finds `1` inside `1e2`.
//   - one identifier check reused for all three positions, which refuses the legal `1.0.0+build.01`.
//   - `===` for "is this the same version", which reports `1.0.0+build.1` and `1.0.0` as different.
//   - `compareVersions` ignoring §10, which would report them as different too.
//   - a caret expanded as "the same major", which turns `^0.0.3` into 999 versions it never meant.
//   - a caret upper bound written `<2.0.0` instead of `<2.0.0-0`, which admits `2.0.0-alpha` the
//     moment a resolver is asked to consider pre-releases.
//   - `includePrerelease` implemented as a filter over fixed bounds, which answers `false` for
//     `1.0.0-alpha` against `^1` because the bound was never relaxed.
//   - a pre-release filter keyed on "the range mentions any pre-release" rather than one on the
//     same `major.minor.patch`, which lets `^1.0.0-alpha` match `1.2.0-beta`.
//   - a hyphen range that fills both ends with zeros, which excludes `2.3.1` from `1.2 - 2.3`.
//
// The facts asserted as measurements here were measured against node-semver 7.8.6 while this file
// was written: 3,920 `satisfies` verdicts over 56 ranges × 35 versions × both pre-release modes
// agreed, as did every pair of `compare` and every accept/reject of `valid`. That run is not part
// of this suite, because it would make the package a dependency of a component whose point is
// having none; what it found is written below as explicit expectations instead.
import { test } from "node:test"
import assert from "node:assert/strict"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

import { loadComponent, render, walk, byTag, byRole } from "./_react-harness.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")

const {
  parseVersion,
  formatVersion,
  isPrerelease,
  compareVersions,
  compareVersionText,
  samePrecedence,
  sortVersions,
  diffVersions,
  parseRange,
  formatRange,
  satisfiesRange,
  rangeExcludesPrereleases,
  describeRange,
  parseSemverText,
  suggestVersion,
  SemverInput,
} = loadComponent(join(ROOT, "registry/ui/semver-input.tsx"))

const v = (text) => {
  const parsed = parseVersion(text)
  assert.ok(parsed, `expected ${text} to parse`)
  return parsed
}
const r = (text, options) => {
  const parsed = parseRange(text, options)
  assert.ok(parsed, `expected ${text} to parse as a range`)
  return parsed
}
const expand = (text, options) => formatRange(r(text, options))
const holds = (version, range, options) => satisfiesRange(v(version), r(range, options))

// --- the grammar ------------------------------------------------------------------------------

test("three numbers, and nothing else is a version", () => {
  assert.deepEqual(
    { ...v("1.2.3"), prerelease: [], build: [] },
    { major: 1, minor: 2, patch: 3, prerelease: [], build: [] }
  )
  for (const text of ["1.2", "1", "1.2.3.4", "", "x", "a.b.c", "-1.0.0", "1.-1.0"]) {
    assert.equal(parseVersion(text), null, `${JSON.stringify(text)} is not a version`)
  }
})

test("a leading zero makes a version invalid rather than equal to its stripped form", () => {
  // The assertion that fails against `Number`: measured, `Number("01")` is 1, so a parser built on
  // it reports `1.01.0` as the perfectly ordinary `1.1.0` and the invalid text is gone.
  assert.equal(Number("01"), 1)
  for (const text of ["01.0.0", "1.01.0", "1.0.01"]) {
    assert.equal(parseVersion(text), null, `${text} has a leading zero`)
  }
  assert.ok(parseVersion("0.0.0"), "a lone zero is not a leading zero")
  assert.ok(parseVersion("0.1.0"))
})

test("parseInt finds numbers inside values the grammar rejects", () => {
  assert.equal(Number.parseInt("1e2"), 1)
  assert.equal(Number.parseInt("3abc"), 3)
  assert.equal(Number(""), 0)
  for (const text of ["1e2.0.0", "3abc.0.0", "1..0", "1.0.0 0"]) {
    assert.equal(parseVersion(text), null, `${JSON.stringify(text)} is not a version`)
  }
})

test("there are three leading-zero rules and the third one has no rule", () => {
  // §2 on the core and §9 on a numeric pre-release identifier both refuse a leading zero; §10 on
  // build metadata has nothing to refuse, because a build identifier is not a number. A parser
  // that reuses one check for all three positions rejects the last of these.
  assert.equal(parseVersion("1.01.0"), null, "§2: the version core")
  assert.equal(parseVersion("1.0.0-rc.01"), null, "§9: a numeric pre-release identifier")
  assert.equal(formatVersion(v("1.0.0+build.01")), "1.0.0+build.01", "§10: build metadata")
  assert.equal(formatVersion(v("1.0.0-rc.1")), "1.0.0-rc.1")
})

test("an identifier that is not all digits may start with a zero anywhere", () => {
  assert.equal(formatVersion(v("1.0.0-0A")), "1.0.0-0A")
  assert.equal(formatVersion(v("1.0.0-0.3.7")), "1.0.0-0.3.7")
  assert.equal(formatVersion(v("1.0.0-x.7.z.92")), "1.0.0-x.7.z.92")
  assert.equal(formatVersion(v("1.0.0--")), "1.0.0--")
})

test("empty and malformed identifiers are refused in both tails", () => {
  for (const text of ["1.0.0-", "1.0.0+", "1.0.0-rc..1", "1.0.0-rc_1", "1.0.0+a_b", "1.0.0+a..b"]) {
    assert.equal(parseVersion(text), null, `${text} has an illegal identifier`)
  }
})

test("the dash of a pre-release and the dash inside build metadata are different characters", () => {
  // Build is split off before pre-release, because a `-` after a `+` is an ordinary identifier
  // character. Splitting on `-` first reads a pre-release out of `1.0.0+build-1`.
  const parsed = v("1.0.0+build-1")
  assert.deepEqual([...parsed.prerelease], [])
  assert.deepEqual([...parsed.build], ["build-1"])
  const both = v("1.0.0-rc.1+build.1")
  assert.deepEqual([...both.prerelease], ["rc", 1])
  assert.deepEqual([...both.build], ["build", "1"])
})

test("a lowercase v is accepted and a capital V is not", () => {
  // Measured: node-semver 7.8.6 reads `v1.0.0` as `1.0.0` and refuses `V1.0.0`. A field that took
  // the capital would accept text the resolver downstream refuses, and the person would find that
  // out from the registry rather than from the field.
  assert.equal(formatVersion(v("v1.0.0")), "1.0.0", "the v is not part of the version")
  assert.equal(formatVersion(v(" 1.0.0 ")), "1.0.0")
  assert.equal(parseVersion("V1.0.0"), null)
  assert.equal(parseVersion("1.0.0", { allowPrefix: false }).major, 1)
  assert.equal(parseVersion("v1.0.0", { allowPrefix: false }), null)
})

test("a version too large for the three fields to distinguish is refused", () => {
  assert.equal(parseVersion("99999999999999999999.0.0"), null)
  assert.ok(parseVersion("9007199254740991.0.0"), "the largest safe integer still parses")
})

// --- precedence -------------------------------------------------------------------------------

test("text order is wrong about the most common pair there is", () => {
  assert.equal("1.10.0" < "1.9.0", true, "the failure this component exists for")
  assert.deepEqual(["1.9.0", "1.10.0", "1.2.0"].sort(), ["1.10.0", "1.2.0", "1.9.0"])
  assert.equal(compareVersions(v("1.10.0"), v("1.9.0")), 1)
  assert.deepEqual(
    sortVersions([v("1.9.0"), v("1.10.0"), v("1.2.0")]).map(formatVersion),
    ["1.2.0", "1.9.0", "1.10.0"]
  )
})

test("a numeric collator fixes that pair and still reverses every release against its own pre-release", () => {
  const collator = new Intl.Collator(undefined, { numeric: true })
  assert.equal(collator.compare("1.10.0", "1.9.0") > 0, true, "the collator gets this one right")
  // And this one wrong, in the direction that matters: it reports the finished release as the
  // older of the two, so an ascending sort puts `1.0.0` at index 0 of the §11 chain rather than 7.
  assert.equal(collator.compare("1.0.0-rc.1", "1.0.0") > 0, true)
  assert.equal(collator.compare("1.0.0-alpha", "1.0.0") > 0, true)

  const chain = [
    "1.0.0-alpha",
    "1.0.0-alpha.1",
    "1.0.0-alpha.beta",
    "1.0.0-beta",
    "1.0.0-beta.2",
    "1.0.0-beta.11",
    "1.0.0-rc.1",
    "1.0.0",
  ]
  assert.equal([...chain].sort(collator.compare).indexOf("1.0.0"), 0, "the collator's answer")
  assert.deepEqual(sortVersions(chain.map(v)).map(formatVersion), chain, "§11's answer")
})

test("§11's chain, pair by pair", () => {
  const chain = [
    "1.0.0",
    "2.0.0",
    "2.1.0",
    "2.1.1",
  ]
  for (let i = 0; i < chain.length - 1; i++) {
    assert.equal(compareVersions(v(chain[i]), v(chain[i + 1])), -1, `${chain[i]} < ${chain[i + 1]}`)
    assert.equal(compareVersions(v(chain[i + 1]), v(chain[i])), 1)
  }
  // The clause no shorter comparison has: a pre-release is older than its own release.
  assert.equal(compareVersions(v("1.0.0-alpha"), v("1.0.0")), -1)
  assert.equal(compareVersions(v("1.0.0"), v("1.0.0-alpha")), 1)
  // Fewer fields is older, when the shared ones are equal.
  assert.equal(compareVersions(v("1.0.0-alpha"), v("1.0.0-alpha.1")), -1)
  assert.equal(compareVersions(v("1.0.0-rc.1"), v("1.0.0-rc.1.1")), -1)
  // A numeric identifier is always older than an alphanumeric one, whatever the text says.
  assert.equal("1" > "beta", false, "the text comparison that happens to agree")
  assert.equal(compareVersions(v("1.0.0-alpha.1"), v("1.0.0-alpha.beta")), -1)
  assert.equal(compareVersions(v("1.0.0-1"), v("1.0.0-alpha")), -1)
  // Numeric identifiers compare as numbers, so 2 is before 10.
  assert.equal(compareVersions(v("1.0.0-beta.2"), v("1.0.0-beta.11")), -1)
  assert.equal("beta.2" < "beta.11", false, "the text comparison that does not")
})

test("build metadata is ignored for precedence and is not ignored for identity", () => {
  assert.equal("1.0.0+build.1" === "1.0.0", false, "the strings differ")
  assert.equal(compareVersions(v("1.0.0+build.1"), v("1.0.0")), 0, "§10: precedence does not")
  assert.equal(compareVersions(v("1.0.0+build.1"), v("1.0.0+build.2")), 0)
  assert.equal(samePrecedence(v("1.0.0+build.1"), v("1.0.0")), true)
  // Both readings are kept, so a caller can dedupe on whichever one its question is about.
  assert.equal(formatVersion(v("1.0.0+build.1")), "1.0.0+build.1")
  assert.notEqual(formatVersion(v("1.0.0+build.1")), formatVersion(v("1.0.0+build.2")))
})

test("text that does not parse sorts after text that does, rather than throwing", () => {
  assert.equal(compareVersionText("1.9.0", "1.10.0"), -1)
  assert.equal(compareVersionText("1.0.0", "garbage"), -1)
  assert.equal(compareVersionText("garbage", "1.0.0"), 1)
  assert.equal(compareVersionText("garbage", "garbage"), 0)
  assert.equal(compareVersionText("a", "b"), -1)
})

test("the pre-release tail qualifies a release rather than being a kind of release", () => {
  assert.equal(diffVersions(v("1.0.0"), v("2.0.0")), "major")
  assert.equal(diffVersions(v("1.0.0"), v("1.1.0")), "minor")
  assert.equal(diffVersions(v("1.0.0"), v("1.0.1")), "patch")
  assert.equal(diffVersions(v("1.0.0-rc.1"), v("1.0.0-rc.2")), "prerelease")
  assert.equal(diffVersions(v("1.0.0-rc.1"), v("1.1.0-rc.1")), "minor", "not a pre-release change")
  assert.equal(diffVersions(v("1.0.0+a"), v("1.0.0+b")), null, "§10 again")
  assert.equal(isPrerelease(v("1.0.0-rc.1")), true)
  assert.equal(isPrerelease(v("1.0.0+build.1")), false)
})

// --- ranges -----------------------------------------------------------------------------------

test("the caret is one character with three meanings", () => {
  assert.equal(expand("^1.2.3"), ">=1.2.3 <2.0.0-0", "pins the major")
  assert.equal(expand("^0.2.3"), ">=0.2.3 <0.3.0-0", "pins the minor, because 0.x has no major")
  assert.equal(expand("^0.0.3"), ">=0.0.3 <0.0.4-0", "pins the patch — one version")
  // The reading that is wrong by 999 versions: `^0.0.3` is not "any 0.0.x".
  assert.equal(holds("0.0.4", "^0.0.3"), false)
  assert.equal(holds("0.3.0", "^0.2.3"), false)
  assert.equal(holds("1.9.0", "^1.2.3"), true)
})

test("the tilde does not change meaning at zero, which is the whole difference from the caret", () => {
  assert.equal(expand("~1.2.3"), ">=1.2.3 <1.3.0-0")
  assert.equal(expand("~0.2.3"), ">=0.2.3 <0.3.0-0")
  assert.equal(expand("~0.0.3"), ">=0.0.3 <0.1.0-0")
  assert.equal(expand("~1.2"), ">=1.2.0 <1.3.0-0")
  assert.equal(expand("~1"), ">=1.0.0 <2.0.0-0")
  // Below 1.0.0 the two operators coincide; above it they do not.
  assert.equal(expand("^0.2.3"), expand("~0.2.3"))
  assert.notEqual(expand("^1.2.3"), expand("~1.2.3"))
  assert.equal(expand("~>1.2.3"), expand("~1.2.3"), "~> is npm's alias")
})

test("the -0 on a caret's upper bound is load-bearing exactly once, and it is measurable", () => {
  assert.equal(expand("^1.2.3"), ">=1.2.3 <2.0.0-0")
  // With pre-releases out of scope the suffix changes nothing: the filter already refuses it.
  assert.equal(holds("2.0.0-alpha", "^1.2.3"), false)
  assert.equal(holds("2.0.0-alpha", ">=1.2.3 <2.0.0"), false)
  // With them in scope the two come apart, and the hand-written expansion is the loose one.
  const inc = { includePrerelease: true }
  assert.equal(holds("2.0.0-alpha", "^1.2.3", inc), false, "the caret still refuses the next major")
  assert.equal(holds("2.0.0-alpha", ">=1.2.3 <2.0.0", inc), true, "written without the -0, it does not")
})

test("includePrerelease moves the bounds, so it cannot be a filter over fixed ones", () => {
  const inc = { includePrerelease: true }
  // A floor the expansion supplied is relaxed; a floor the person wrote is not.
  assert.equal(expand("^1", inc), ">=1.0.0-0 <2.0.0-0")
  assert.equal(expand("^1.2", inc), ">=1.2.0-0 <2.0.0-0")
  assert.equal(expand("^1.2.3", inc), ">=1.2.3 <2.0.0-0", "1.2.3 is a floor somebody chose")
  assert.equal(expand(">=1.2", inc), ">=1.2.0-0")
  assert.equal(expand(">=1.2.3", inc), ">=1.2.3")
  assert.equal(expand(">1.2", inc), ">=1.3.0-0")
  assert.equal(expand(">1.2.3", inc), ">1.2.3")
  // The verdict a filter-only implementation gets wrong: nothing relaxed `>=1.0.0`, so it says no.
  assert.equal(holds("1.0.0-alpha", "^1", inc), true)
  assert.equal(holds("1.0.0-alpha", "^1.2.3", inc), false)
})

test("a pre-release is only admitted by a comparator on its own major.minor.patch", () => {
  assert.equal(holds("1.1.0-beta", "^1.0.0"), false, "inside the printed bounds, still refused")
  assert.equal(holds("1.0.0-beta", "^1.0.0-alpha"), true, "the range named a pre-release on 1.0.0")
  assert.equal(holds("1.2.0-beta", "^1.0.0-alpha"), false, "naming one did not open the whole range")
  assert.equal(holds("2.0.0-beta", ">=1.0.0-alpha"), false)
  assert.equal(holds("1.5.0", ">=1.0.0-alpha"), true, "a release is unaffected by the rule")
  assert.equal(holds("1.2.3-rc.2", "~1.2.3-rc"), true)
  assert.equal(holds("1.2.4-rc.1", "~1.2.3-rc"), false, "a different patch, so out of scope")
})

test("the hyphen range's two ends follow different rules when they are partial", () => {
  assert.equal(expand("1.2.3 - 2.3.4"), ">=1.2.3 <=2.3.4")
  // The lower end fills with zeros; the upper end widens to the end of the block it names. A
  // reader who fills both with zeros gets `<=2.3.0` and silently excludes 2.3.1.
  assert.equal(expand("1.2 - 2.3"), ">=1.2.0 <2.4.0-0")
  assert.equal(holds("2.3.1", "1.2 - 2.3"), true)
  assert.equal(expand("1 - 2"), ">=1.0.0 <3.0.0-0")
  assert.equal(expand("1.2.3 - 2.3"), ">=1.2.3 <2.4.0-0")
  // Measured against the reference, and recorded because it contradicts the caret's rule: here a
  // fully written lower bound does get the -0 once pre-releases are in scope.
  assert.equal(expand("1.2.3 - 2.3.4", { includePrerelease: true }), ">=1.2.3-0 <2.3.5-0")
  assert.equal(holds("1.2.3-rc.1", "1.2.3 - 2.3.4", { includePrerelease: true }), true)
  assert.equal(holds("1.2.3-rc.1", "^1.2.3", { includePrerelease: true }), false, "the same 1.2.3")
})

test("a dash is only a range operator when it stands alone", () => {
  // `1.0.0-rc.1` is one token whose dash belongs to the pre-release; splitting on the character
  // would read a hyphen range out of it.
  assert.equal(expand("1.0.0-rc.1"), "1.0.0-rc.1")
  assert.equal(expand("1.2.3-rc.1 - 2.0.0"), ">=1.2.3-rc.1 <=2.0.0")
  assert.equal(parseRange("- 1.0.0"), null)
  assert.equal(parseRange("1.0.0 -"), null, "a dangling dash is not a range")
})

test("wildcards, partial versions and the empty range", () => {
  assert.equal(expand("1.2.x"), ">=1.2.0 <1.3.0-0")
  assert.equal(expand("1.x"), ">=1.0.0 <2.0.0-0")
  assert.equal(expand("1.2"), ">=1.2.0 <1.3.0-0")
  assert.equal(expand("1"), ">=1.0.0 <2.0.0-0")
  assert.equal(expand("*"), "*")
  assert.equal(expand(""), "*")
  assert.equal(expand("x"), "*")
  // `*` admits every release and no pre-release, which is the rule applied to a range with no
  // comparators to name one.
  assert.equal(holds("1.2.3", "*"), true)
  assert.equal(holds("1.2.3-rc.1", "*"), false)
  assert.equal(holds("1.2.3-rc.1", "*", { includePrerelease: true }), true)
  // Once a field is a wildcard the fields after it are too, so `1.x.3` is not a range.
  assert.equal(parseRange("1.x.3"), null)
  assert.equal(parseRange("x.2.3"), null)
})

test("a bound that cannot refuse anything is not printed as a bound", () => {
  // `^0.x` has a floor of `>=0.0.0`, and no release is below 0.0.0.
  assert.equal(expand("^0.x"), "<1.0.0-0")
  assert.equal(expand("^0"), "<1.0.0-0")
  assert.equal(expand("0.x"), "<1.0.0-0")
  assert.equal(expand("^0.0.0"), "<0.0.1-0")
  assert.equal(expand(">=0.0.0"), "*")
  // With pre-releases in scope `>=0.0.0` stops meaning nothing — it refuses 0.0.0's own alphas —
  // and only `>=0.0.0-0`, the least version expressible, is still vacuous.
  assert.equal(expand("^0.0.0", { includePrerelease: true }), ">=0.0.0 <0.0.1-0")
  assert.equal(expand("^0.x", { includePrerelease: true }), "<1.0.0-0")
  assert.equal(holds("0.0.0-alpha", "^0.0.0", { includePrerelease: true }), false)
  assert.equal(holds("0.0.0-alpha", "^0.x", { includePrerelease: true }), true)
})

test("alternatives and comparator sets nest at exactly one depth", () => {
  const range = r("1.2.3 || >=2.0.0")
  assert.equal(range.alternatives.length, 2)
  assert.equal(formatRange(range), "1.2.3 || >=2.0.0")
  assert.equal(holds("1.2.3", "1.2.3 || >=2.0.0"), true)
  assert.equal(holds("1.5.0", "1.2.3 || >=2.0.0"), false)
  assert.equal(holds("3.0.0", "1.2.3 || >=2.0.0"), true)
  assert.equal(r(">=1.2.3 <2.0.0").alternatives.length, 1)
  assert.equal(r(">=1.2.3 <2.0.0").alternatives[0].length, 2)
  assert.equal(holds("1.5.0", "^1.0.0 || ^2.0.0"), true)
  assert.equal(holds("3.0.0", "^1.0.0 || ^2.0.0"), false)
})

test("a lone = is dropped from the normalised text and still parses back", () => {
  assert.equal(expand("=1.2.3"), "1.2.3")
  assert.equal(expand("1.2.3"), "1.2.3")
  assert.equal(expand("v1.2.3"), "1.2.3")
  assert.equal(expand(expand("^1.2.3")), ">=1.2.3 <2.0.0-0", "the normalised text round-trips")
  assert.equal(expand(expand("1.2 - 2.3")), ">=1.2.0 <2.4.0-0")
})

test("describeRange says the thing the bounds do not contain", () => {
  assert.match(describeRange(r("^1.2.3")), /1\.2\.3/)
  assert.match(describeRange(r("^1.2.3")), /Pre-releases are not included/)
  assert.match(describeRange(r("*")), /any release/)
  assert.match(describeRange(r("1.2.3")), /exactly 1\.2\.3/)
  assert.match(describeRange(r(">=1.2.3")), /anything newer/)
  assert.match(describeRange(r("<2.0.0")), /older than/)
  assert.match(describeRange(r("1.2.3 || >=2.0.0")), / or /)
  assert.equal(rangeExcludesPrereleases(r("^1.2.3")), true)
  assert.equal(rangeExcludesPrereleases(r("*")), false, "no comparator, nothing to say")
})

// --- the reading in the box -------------------------------------------------------------------

test("a single version wins over the range that would also accept it", () => {
  const parsed = parseSemverText("1.2.3")
  assert.equal(parsed.kind, "version")
  assert.equal(parsed.canonical, "1.2.3")
  assert.equal(parseSemverText("=1.2.3").kind, "version", "an = in front is still one version")
  assert.equal(parseSemverText("^1.2.3").kind, "range")
  assert.equal(parseSemverText("1.2.3", { accept: "range" }).kind, "range")
  assert.equal(parseSemverText("^1.2.3", { accept: "version" }).kind, "none")
})

test("an empty box is not an unreadable one", () => {
  const empty = parseSemverText("")
  assert.equal(empty.kind, "none")
  assert.equal(empty.issue.code, "empty")
  assert.equal(empty.issue.level, "warning", "nothing typed yet is not an error")
  assert.equal(empty.issue.message, "", "and it says nothing")
  const broken = parseSemverText("nonsense")
  assert.equal(broken.issue.level, "error")
  assert.ok(broken.issue.message.length > 0)
})

test("the message names the rule the text broke", () => {
  assert.equal(parseSemverText("1.01.0").issue.code, "leading-zero")
  assert.match(parseSemverText("1.01.0").issue.message, /Leading zeros/)
  assert.equal(parseSemverText("1.0.0-rc.01").issue.code, "prerelease-leading-zero")
  assert.match(parseSemverText("1.0.0-rc.01").issue.message, /Build metadata/)
  assert.equal(parseSemverText("1.2", { accept: "version" }).issue.code, "too-few-fields")
  assert.match(parseSemverText("1.2", { accept: "version" }).issue.message, /has 2/)
  assert.match(parseSemverText("1.2.3.4").issue.message, /has 4/)
})

test("a repair is offered, never applied", () => {
  assert.equal(suggestVersion("1.2"), "1.2.0")
  assert.equal(suggestVersion("1"), "1.0.0")
  assert.equal(suggestVersion("1.01.0"), "1.1.0")
  assert.equal(suggestVersion("1.2.3.4"), "1.2.3")
  assert.equal(suggestVersion("1.2-rc.1"), "1.2.0-rc.1")
  assert.equal(suggestVersion("1.2.3"), null, "nothing to repair")
  assert.equal(suggestVersion("v1.2.3"), "1.2.3", "the v comes off")
  assert.equal(suggestVersion("nonsense"), null)
  assert.equal(suggestVersion(""), null)
  // The suggestion is in the parse result, and the text in the box is unchanged by reading it.
  assert.equal(parseSemverText("1.2", { accept: "version" }).suggestion, "1.2.0")
})

test("the canonical spelling is offered when it differs from what was typed", () => {
  assert.equal(parseSemverText("v1.2.3").suggestion, "1.2.3")
  assert.equal(parseSemverText("1.2.3").suggestion, null)
  assert.equal(parseSemverText("^1.2.3").suggestion, ">=1.2.3 <2.0.0-0")
  assert.equal(parseSemverText(">=1.2.3 <2.0.0-0").suggestion, null, "already canonical")
})

// --- the field --------------------------------------------------------------------------------

const find = (tree, predicate) => walk(tree).find(predicate)

test("the field labels its box and describes it", () => {
  const { tree } = render(SemverInput, { label: "Compatible with" })
  const nodes = walk(tree)
  const input = byTag(nodes, "input").find((n) => n.props.type === "text")
  const label = byTag(nodes, "label")[0]
  assert.ok(input, "there is a text box")
  assert.equal(label.props.htmlFor, input.props.id, "the label points at it")
  assert.ok(String(input.props["aria-describedby"]).includes(`${input.props.id}-status`))
  assert.equal(byRole(nodes, "group")[0].props["aria-label"], "Compatible with")
  assert.equal(input.props.autoComplete, "off")
  assert.equal(input.props.spellCheck, false)
})

test("the status line is one polite region, and it explains the range", () => {
  const { tree } = render(SemverInput, { defaultValue: "^1.2.3" })
  const status = byRole(walk(tree), "status")
  assert.equal(status.length, 1, "two live regions race each other and neither is announced")
  assert.equal(status[0].props["aria-live"], "polite")
  const said = String(status[0].props.children)
  assert.match(said, /1\.2\.3/)
  assert.match(said, /Pre-releases are not included/)
})

test("an unreadable version marks the box invalid and says which rule broke", () => {
  const { tree } = render(SemverInput, { defaultValue: "1.01.0" })
  const nodes = walk(tree)
  const input = byTag(nodes, "input").find((n) => n.props.type === "text")
  assert.equal(input.props["aria-invalid"], true)
  assert.match(String(byRole(nodes, "status")[0].props.children), /Leading zeros/)
})

test("a valid version does not claim to be invalid", () => {
  const { tree } = render(SemverInput, { defaultValue: "1.2.3" })
  const input = byTag(walk(tree), "input").find((n) => n.props.type === "text")
  assert.equal(input.props["aria-invalid"], undefined)
})

test("the repair button carries the repaired text and says what pressing it does", () => {
  const { tree } = render(SemverInput, { defaultValue: "1.2", accept: "version" })
  const button = byTag(walk(tree), "button")[0]
  assert.ok(button, "a repair is offered")
  assert.equal(button.props.type, "button", "a submit button would post the broken form")
  assert.ok(String(JSON.stringify(button.props.children)).includes("1.2.0"))
  assert.match(JSON.stringify(button.props.children), /put this in the box instead/)
})

test("pressing the repair button puts the repair in the box", () => {
  const instance = render(SemverInput, { defaultValue: "1.2", accept: "version" })
  byTag(walk(instance.tree), "button")[0].props.onClick()
  instance.rerender()
  const input = byTag(walk(instance.tree), "input").find((n) => n.props.type === "text")
  assert.equal(input.props.value, "1.2.0")
  assert.equal(input.props["aria-invalid"], undefined, "and the box is valid now")
})

test("the parent hears about a reading, not about a keystroke", () => {
  const seen = []
  const instance = render(SemverInput, {
    defaultValue: "1.2.3",
    onValueChange: (value) => seen.push(value && `${value.kind}:${value.canonical}`),
  })
  assert.deepEqual(seen, ["version:1.2.3"])
  // The same version in another spelling is the same reading, so it is not a change.
  instance.update({ defaultValue: "1.2.3", value: "v1.2.3", onValueChange: (x) => seen.push(x && `${x.kind}:${x.canonical}`) })
  assert.deepEqual(seen, ["version:1.2.3"], "v1.2.3 is 1.2.3")
})

test("a reading the field does not stand behind is reported as nothing", () => {
  const seen = []
  render(SemverInput, {
    defaultValue: "1.01.0",
    onValueChange: (value) => seen.push(value),
  })
  assert.deepEqual(seen, [null])
})

test("an outside value that matches the box does not interrupt typing", () => {
  const instance = render(SemverInput, { value: "1.2.3", onValueChange: () => {} })
  const input = () => byTag(walk(instance.tree), "input").find((n) => n.props.type === "text")
  input().props.onChange({ target: { value: "1.2.4" } })
  instance.rerender()
  assert.equal(input().props.value, "1.2.4")
  // The parent echoes the old value back; the box keeps what was typed because the string it was
  // last handed has not changed.
  instance.update({ value: "1.2.3", onValueChange: () => {} })
  assert.equal(input().props.value, "1.2.4")
  // A genuinely different value from outside is written in.
  instance.update({ value: "2.0.0", onValueChange: () => {} })
  assert.equal(input().props.value, "2.0.0")
})

test("the hidden fields post the canonical text and nothing when invalid", () => {
  const good = render(SemverInput, { defaultValue: "v1.2.3", name: "engine" })
  const posted = byTag(walk(good.tree), "input").filter((n) => n.props.type === "hidden")
  assert.deepEqual(
    posted.map((n) => [n.props.name, n.props.value, n.props.disabled]),
    [
      ["engine", "1.2.3", false],
      ["engine.kind", "version", false],
    ]
  )
  const bad = render(SemverInput, { defaultValue: "1.01.0", name: "engine" })
  for (const node of byTag(walk(bad.tree), "input").filter((n) => n.props.type === "hidden")) {
    assert.equal(node.props.disabled, true, "a disabled field is not submitted")
    assert.equal(node.props.value, "")
  }
})

test("no hidden fields without a name", () => {
  const { tree } = render(SemverInput, { defaultValue: "1.2.3" })
  assert.equal(byTag(walk(tree), "input").filter((n) => n.props.type === "hidden").length, 0)
})

test("the test version's verdict is rendered, which is where the pre-release rule becomes visible", () => {
  const refused = render(SemverInput, { defaultValue: "^1.0.0", testVersion: "1.1.0-beta" })
  assert.match(JSON.stringify(walk(refused.tree).map((n) => n.props?.children)), /does not match/)
  const admitted = render(SemverInput, { defaultValue: "^1.0.0", testVersion: "1.1.0" })
  const said = JSON.stringify(walk(admitted.tree).map((n) => n.props?.children))
  assert.match(said, /1\.1\.0 matches/)
})

test("a pre-release in the box is announced as one", () => {
  const { tree } = render(SemverInput, { defaultValue: "1.0.0-rc.1" })
  assert.match(String(byRole(walk(tree), "status")[0].props.children), /pre-release/)
})

test("the placeholder follows what the field accepts", () => {
  const version = render(SemverInput, { accept: "version" })
  const range = render(SemverInput, { accept: "range" })
  const box = (t) => byTag(walk(t), "input").find((n) => n.props.type === "text")
  assert.equal(box(version.tree).props.placeholder, "1.2.3")
  assert.equal(box(range.tree).props.placeholder, "^1.2.3")
  assert.equal(box(version.tree).props.type, "text", "type=number eats the second dot")
})

test("disabled reaches the box and the repair button", () => {
  const { tree } = render(SemverInput, { defaultValue: "1.2", accept: "version", disabled: true })
  const nodes = walk(tree)
  assert.equal(byTag(nodes, "input").find((n) => n.props.type === "text").props.disabled, true)
  assert.equal(byTag(nodes, "button")[0].props.disabled, true)
})

// --- the edges, and the other direction -------------------------------------------------------
//
// Mutation testing put 484 mutants through the suite above and 117 lived. Reading them, the
// survivors in the logic had two shapes and both were the same mistake: **every ordering was
// asserted in one direction only, and every range was tested away from its own bound.** A
// comparison that returns `-1` for `a, b` was never asked what it returns for `b, a`, so swapping
// `<` for `<=` or dropping a minus sign went unnoticed; and `^1.2.3` was checked against `1.9.0`
// and `0.0.4` but never against `1.2.3` itself, so `>=` turning into `>` changed no verdict the
// suite looked at. The cases below are the missing halves.

test("every comparison answers in both directions", () => {
  const pairs = [
    ["1.0.0", "2.0.0"],
    ["1.0.0", "1.1.0"],
    ["1.0.0", "1.0.1"],
    ["1.9.0", "1.10.0"],
    ["1.0.0-alpha", "1.0.0"],
    ["1.0.0-alpha", "1.0.0-alpha.1"],
    ["1.0.0-alpha.1", "1.0.0-alpha.beta"],
    ["1.0.0-1", "1.0.0-alpha"],
    ["1.0.0-a", "1.0.0-b"],
    ["1.0.0-beta.2", "1.0.0-beta.11"],
    ["1.0.0-rc.1", "1.0.0-rc.1.1"],
  ]
  for (const [lower, higher] of pairs) {
    assert.equal(compareVersions(v(lower), v(higher)), -1, `${lower} < ${higher}`)
    assert.equal(compareVersions(v(higher), v(lower)), 1, `${higher} > ${lower}`)
    assert.equal(compareVersions(v(lower), v(lower)), 0, `${lower} equals itself`)
    assert.equal(compareVersions(v(higher), v(higher)), 0, `${higher} equals itself`)
  }
})

test("an identifier that matches is stepped over rather than answered", () => {
  // The shared prefix is equal at index 1, so the verdict comes from index 2 — and it comes out in
  // both directions. A comparison that answers on the first equal identifier returns the same -1
  // for both of these.
  assert.equal(compareVersions(v("1.0.0-rc.1.2"), v("1.0.0-rc.1.3")), -1)
  assert.equal(compareVersions(v("1.0.0-rc.1.3"), v("1.0.0-rc.1.2")), 1)
  assert.equal(compareVersions(v("1.0.0-a.2"), v("1.0.0-a.1")), 1)
  assert.equal(compareVersions(v("1.0.0-a.1"), v("1.0.0-a.2")), -1)
  assert.equal(compareVersions(v("1.0.0-a.b.c"), v("1.0.0-a.b.d")), -1)
  assert.equal(compareVersions(v("1.0.0-a.b.d"), v("1.0.0-a.b.c")), 1)
})

test("two versions with the same pre-release and different builds have the same precedence", () => {
  // This reaches the "all identifiers equal, same number of them" return, which nothing above
  // reached with a pre-release present: versions with no pre-release leave earlier.
  assert.equal(compareVersions(v("1.0.0-rc.1+a"), v("1.0.0-rc.1+b")), 0)
  assert.equal(samePrecedence(v("1.0.0-rc.1+a"), v("1.0.0-rc.1+b")), true)
  assert.notEqual(formatVersion(v("1.0.0-rc.1+a")), formatVersion(v("1.0.0-rc.1+b")))
  assert.equal(compareVersions(v("1.0.0-rc.1.2+a"), v("1.0.0-rc.1.2+b")), 0)
})

test("unreadable text answers in both directions too", () => {
  assert.equal(compareVersionText("a", "b"), -1)
  assert.equal(compareVersionText("b", "a"), 1)
  assert.equal(compareVersionText("a", "a"), 0)
  assert.equal(compareVersionText("garbage", "1.0.0"), 1)
  assert.equal(compareVersionText("1.0.0", "garbage"), -1)
})

test("a single build identifier survives the round trip", () => {
  // `build.length > 0` against `> 1`: with one identifier the tail is dropped by the second, and
  // every other case in this file happens to use two.
  assert.equal(formatVersion(v("1.0.0+build")), "1.0.0+build")
  assert.equal(formatVersion(v("1.0.0+1")), "1.0.0+1")
  assert.equal(formatVersion(v("1.0.0+build-1")), "1.0.0+build-1")
  assert.equal(formatVersion(v("1.0.0-rc")), "1.0.0-rc", "and one pre-release identifier")
})

test("each operator is tested on the bound it is about", () => {
  // Away from the bound, `>=` and `>` agree about everything; on it they disagree about the only
  // version either was written for.
  assert.equal(holds("1.2.3", ">=1.2.3"), true)
  assert.equal(holds("1.2.3", ">1.2.3"), false)
  assert.equal(holds("1.2.3", "<=1.2.3"), true)
  assert.equal(holds("1.2.3", "<1.2.3"), false)
  assert.equal(holds("1.2.3", "1.2.3"), true)
  assert.equal(holds("1.2.4", "1.2.3"), false)
  assert.equal(holds("1.2.2", ">=1.2.3"), false)
  assert.equal(holds("1.2.4", "<=1.2.3"), false)
  // The caret's own floor, which every case above stepped past.
  assert.equal(holds("1.2.3", "^1.2.3"), true)
  assert.equal(holds("1.2.2", "^1.2.3"), false)
  assert.equal(holds("2.0.0", "^1.2.3"), false, "and its ceiling, which is exclusive")
  assert.equal(holds("1.2.3", "~1.2.3"), true)
  assert.equal(holds("1.3.0", "~1.2.3"), false)
  assert.equal(holds("0.0.3", "^0.0.3"), true)
})

test("the hyphen range's upper bound is inclusive, which is the whole point of writing one", () => {
  assert.equal(holds("2.3.4", "1.2.3 - 2.3.4"), true)
  assert.equal(holds("2.3.5", "1.2.3 - 2.3.4"), false)
  assert.equal(holds("1.2.3", "1.2.3 - 2.3.4"), true)
  assert.equal(holds("1.2.2", "1.2.3 - 2.3.4"), false)
  assert.equal(holds("2.3.9", "1.2 - 2.3"), true, "a partial upper end covers its whole block")
  assert.equal(holds("2.4.0", "1.2 - 2.3"), false)
})

test("a partial version with every operator in front of it", () => {
  // The `minor === null` half of each branch, which `>1.2` and `<=1.2` do not reach.
  assert.equal(expand(">1"), ">=2.0.0")
  assert.equal(expand(">1.2"), ">=1.3.0")
  assert.equal(expand(">=1"), ">=1.0.0")
  assert.equal(expand("<1"), "<1.0.0-0")
  assert.equal(expand("<1.2"), "<1.2.0-0")
  assert.equal(expand("<=1"), "<2.0.0-0")
  assert.equal(expand("<=1.2"), "<1.3.0-0")
  assert.equal(expand("=1"), ">=1.0.0 <2.0.0-0")
  assert.equal(expand("=1.2"), ">=1.2.0 <1.3.0-0")
  assert.equal(holds("2.0.0", ">1"), true)
  assert.equal(holds("1.9.9", ">1"), false)
  assert.equal(holds("1.0.0", "<=1"), true)
  assert.equal(holds("1.9.9", "<=1"), true)
  assert.equal(holds("2.0.0", "<=1"), false)
})

test("an inequality against a bare wildcard names an empty range rather than everything", () => {
  assert.equal(expand(">*"), "<0.0.0-0", "the least version expressible, not 0.0.0")
  assert.equal(holds("1.0.0", ">*"), false)
  assert.equal(holds("0.0.0", ">*"), false)
  assert.equal(holds("0.0.0-alpha", ">*", { includePrerelease: true }), false)
})

test("once a field is a wildcard every field after it must be", () => {
  for (const text of ["1.x.3", "x.2.3", "x.2.x", "x.x.3", "1.x.x.1"]) {
    assert.equal(parseRange(text), null, `${text} is not a range`)
  }
  assert.equal(expand("1.x"), ">=1.0.0 <2.0.0-0", "and the legal shapes still parse")
  assert.equal(expand("1.2.x"), ">=1.2.0 <1.3.0-0")
})

test("a pre-release tail needs a patch to qualify", () => {
  for (const text of ["1.2-rc", "1-rc", "1.2-rc.1", "1.x-rc"]) {
    assert.equal(parseRange(text), null, `${text} has nothing for the tail to qualify`)
  }
  assert.equal(expand("1.2.3-rc"), "1.2.3-rc")
})

test("a hyphen range with one unreadable end is not a range", () => {
  assert.equal(parseRange("1.0.0 - nonsense"), null)
  assert.equal(parseRange("nonsense - 1.0.0"), null)
  assert.equal(parseRange("1.0.0 - 1.01.0"), null)
})

test("only the least version expressible is dropped as a vacuous floor", () => {
  const inc = { includePrerelease: true }
  // `>=0.0.0-rc` refuses `0.0.0-alpha`, so it is a bound and stays. A check written on "the floor
  // has a pre-release" rather than "the floor is 0.0.0-0" drops it and widens the range.
  assert.equal(expand(">=0.0.0-rc", inc), ">=0.0.0-rc")
  assert.equal(holds("0.0.0-alpha", ">=0.0.0-rc", inc), false)
  assert.equal(holds("0.0.0-rc", ">=0.0.0-rc", inc), true)
  assert.equal(expand(">=0.0.0-0", inc), "*", "and this one genuinely refuses nothing")
  assert.equal(expand(">=0.0.1", inc), ">=0.0.1", "a floor above zero is never vacuous")
})

test("describeRange words each bound according to whether it includes it", () => {
  assert.match(describeRange(r("1.2.3 - 2.3.4")), /up to and including 2\.3\.4/)
  assert.match(describeRange(r("^1.2.3")), /up to but not including 2\.0\.0-0/)
  assert.match(describeRange(r(">=1.2.3")), /1\.2\.3 and anything newer/)
  assert.match(describeRange(r(">1.2.3")), /1\.2\.3 and newer/)
  assert.match(describeRange(r("<=2.0.0")), /up to 2\.0\.0/)
  assert.match(describeRange(r("<2.0.0")), /older than 2\.0\.0/)
  // Three alternatives, so the join has both a comma and the final "or".
  const three = describeRange(r("1.0.0 || 2.0.0 || 3.0.0"))
  assert.match(three, /1\.0\.0, exactly 2\.0\.0 or exactly 3\.0\.0/)
  assert.match(describeRange(r("1.0.0 || 2.0.0")), /1\.0\.0 or exactly 2\.0\.0/)
})

test("an operator with nothing after it is not a range", () => {
  // `parsePartial("")` reads an empty string as the all-wildcard partial, which is right for a
  // range that is entirely empty and wrong for a lone operator — `>=` would expand to no
  // constraint and admit everything. The reference answers null for all of these.
  for (const text of [">=", ">", "<", "<=", "=", "^", "~", "~>"]) {
    assert.equal(parseRange(text), null, `${text} has no version after it`)
  }
  assert.equal(expand("*"), "*", "and a bare wildcard is still a range")
  assert.equal(expand(""), "*")
})

test("a partial version keeps its build metadata out of the way of the dot that splits it", () => {
  // `body.slice(plus + 1)` and `body.slice(0, plus)`: get either index wrong and `1.2.3+build.1`
  // either fails to parse or parses as a different version. Every other case in this file reaches
  // the build branch through `parseVersion`, not through the range parser's own copy.
  assert.equal(expand("1.2.3+build.1"), "1.2.3+build.1")
  assert.equal(expand("1.2+build.1"), ">=1.2.0 <1.3.0-0")
  assert.equal(expand(">=1.2.3+build.1"), ">=1.2.3+build.1")
  assert.equal(holds("1.2.3+build.1", "1.2.3"), true, "§10: the build is not part of precedence")
  assert.equal(holds("1.2.3", "1.2.3+build.1"), true)
  assert.equal(parseRange("1.2.3+bu+ild"), null)
})

test("the caret on a partial zero-major version pins the minor it was given", () => {
  // `^0.2` reaches the branch where the major is zero and the patch was not written, which
  // `^0.2.3` (all three written) and `^0.x` (no minor) both step around.
  assert.equal(expand("^0.2"), ">=0.2.0 <0.3.0-0")
  assert.equal(expand("^0.1"), ">=0.1.0 <0.2.0-0")
  assert.equal(holds("0.2.5", "^0.2"), true)
  assert.equal(holds("0.3.0", "^0.2"), false)
  assert.equal(holds("0.1.0", "^0.2"), false)
  assert.equal(expand("^0.2", { includePrerelease: true }), ">=0.2.0-0 <0.3.0-0")
})

test("the tilde's floor follows the same written-or-implied rule as the caret's", () => {
  const inc = { includePrerelease: true }
  assert.equal(expand("~1.2.3", inc), ">=1.2.3 <1.3.0-0", "written in full, so not relaxed")
  assert.equal(expand("~1.2", inc), ">=1.2.0-0 <1.3.0-0", "the .0 was supplied, so relaxed")
  assert.equal(expand("~1", inc), ">=1.0.0-0 <2.0.0-0")
  assert.equal(holds("1.2.3-rc.1", "~1.2.3", inc), false)
  assert.equal(holds("1.2.0-rc.1", "~1.2", inc), true)
})

test("a strict greater-than admits the versions above it", () => {
  // Every other case reaching `>` asserts a false; the operator's true branch was never taken,
  // because `>1` and `>1.2` expand to `>=` on the next block instead.
  assert.equal(holds("1.2.4", ">1.2.3"), true)
  assert.equal(holds("2.0.0", ">1.2.3"), true)
  assert.equal(holds("1.2.3", ">1.2.3"), false)
  assert.equal(holds("1.2.2", ">1.2.3"), false)
  assert.equal(expand(">1.2.3"), ">1.2.3", "and it stays a > rather than becoming a >=")
})

test("describeRange's sentence is asserted whole, not searched for a fragment", () => {
  // A loose `assert.match` passes against "Matches  or exactly 1.2.3." — the single-alternative
  // branch collapsing into the joining one leaves a dangling "or" that a substring test cannot
  // see.
  const prerelease =
    " Pre-releases are not included unless the range names one on the same version."
  // The sentence belongs on an exact range too: `1.2.3` genuinely refuses `1.2.3-rc.1`, which is
  // the question it exists to answer before somebody opens a bug about it.
  assert.equal(describeRange(r("1.2.3")), `Matches exactly 1.2.3.${prerelease}`)
  assert.equal(holds("1.2.3-rc.1", "1.2.3"), false)
  assert.equal(describeRange(r("*")), "Matches any release.")
  assert.equal(
    describeRange(r("^1.2.3")),
    `Matches 1.2.3 up to but not including 2.0.0-0.${prerelease}`
  )
  assert.equal(describeRange(r("1.0.0 || 2.0.0")).startsWith("Matches exactly 1.0.0 or"), true)
})

test("an = in front is reported as a version and the = is offered off", () => {
  const parsed = parseSemverText("=1.2.3")
  assert.equal(parsed.kind, "version")
  assert.equal(parsed.canonical, "1.2.3")
  assert.equal(parsed.suggestion, "1.2.3", "the = is not part of the version")
  assert.equal(parseSemverText("1.2.3").suggestion, null)
})

test("the refusal names what the field was asked to accept", () => {
  // Reached only by text that is not a field-count or leading-zero problem, so the cases above
  // that assert a code never arrive here.
  const asVersion = parseSemverText("^1.2.3", { accept: "version" })
  assert.equal(asVersion.kind, "none")
  assert.equal(asVersion.issue.code, "not-a-version")
  assert.match(asVersion.issue.message, /is not a version\./)
  const asRange = parseSemverText("nonsense", { accept: "range" })
  assert.equal(asRange.kind, "none")
  assert.equal(asRange.issue.code, "not-a-range")
  assert.match(asRange.issue.message, /is not a version range\./)
  assert.equal(asRange.suggestion, null, "a range field does not offer a version")
  const either = parseSemverText("nonsense")
  assert.equal(either.issue.code, "not-a-version")
  assert.match(either.issue.message, /neither a version nor a range\./)
})

// The note paragraph, which carries the expansion — found by its id rather than by searching the
// serialised tree, because a nested child is serialised once per ancestor and a count over that
// text measures the depth of the markup rather than what the page says.
const noteOf = (tree) =>
  byTag(walk(tree), "p").find((n) => String(n.props.id ?? "").endsWith("-note"))

test("the field renders the bounds the operators expand to", () => {
  // The expansion is the component's output: the status line says what the range means, and this
  // line says what it is. A reader checking their range against a resolver needs the text itself.
  const note = noteOf(render(SemverInput, { defaultValue: "^1.2.3" }).tree)
  assert.equal(String(note.props.children[0]), ">=1.2.3 <2.0.0-0")
  assert.match(String(note.props.className), /font-mono/)
  // Once the box already holds the canonical text there is nothing left to add, and the paragraph
  // goes back to being the empty describedby target.
  const same = noteOf(render(SemverInput, { defaultValue: ">=1.2.3 <2.0.0-0" }).tree)
  assert.equal(same.props.children, undefined)
  assert.match(String(same.props.className), /sr-only/)
  // A single version is not expanded, so it does not get a second line either.
  assert.equal(noteOf(render(SemverInput, { defaultValue: "1.2.3" }).tree).props.children, undefined)
})

test("the label and the empty-box hint follow what the field accepts", () => {
  const texts = (props) =>
    JSON.stringify(walk(render(SemverInput, props).tree).map((n) => n.props?.children))
  assert.match(texts({ accept: "version" }), /three numbers separated by dots/)
  assert.match(texts({ accept: "range" }), /a version range such as/)
  assert.match(texts({ accept: "either" }), /a version, or a range such as/)
  // The hint in an empty box, which is a different sentence from the label's.
  assert.match(texts({ accept: "range" }), /A version range, such as \^1\.2\.3/)
  assert.match(texts({ accept: "either" }), /A version such as 1\.2\.3, or a range/)
  assert.match(texts({ accept: "version" }), /A version such as 1\.2\.3, or a range/)
})

test("only a range that is one = comparator collapses into a version", () => {
  // Both halves of the condition matter. A single comparator that is not an `=` is still a range,
  // and an `=` that has company is still a range — collapsing either would report a reading the
  // text does not have, and would drop the comparators beside it.
  assert.equal(parseSemverText("=1.2.3").kind, "version")
  assert.equal(parseSemverText(">=1.2.3").kind, "range", "one comparator, but not an =")
  assert.equal(parseSemverText(">=1.2.3").canonical, ">=1.2.3")
  assert.equal(parseSemverText("=1.2.3 <2.0.0").kind, "range", "an = with company")
  assert.equal(parseSemverText("=1.2.3 <2.0.0").canonical, "1.2.3 <2.0.0")
  assert.equal(parseSemverText("<1.2.3").kind, "range")
})

test("the field-count message does not accuse a short version of having extra fields", () => {
  // `fields.length < 3` picks between two sentences, and both of them contain "has N", so a test
  // that searches for that fragment passes against either.
  assert.equal(
    parseSemverText("1.2", { accept: "version" }).issue.message,
    'A version has three numbers. "1.2" has 2.'
  )
  assert.equal(
    parseSemverText("1.2.3.4").issue.message,
    'A version has three numbers. "1.2.3.4" has 4; the extra fields are not part of SemVer.'
  )
})

test("a leading zero in the first pre-release identifier is caught like any other", () => {
  // The diagnostic slices the tail off at the first `-`; an index out by one still finds a bad
  // identifier whenever there is a good one in front of it, so the single-identifier case is the
  // only one that pins the arithmetic.
  assert.equal(parseSemverText("1.0.0-01").issue.code, "prerelease-leading-zero")
  assert.equal(parseSemverText("1.0.0-rc.01").issue.code, "prerelease-leading-zero")
  assert.equal(parseSemverText("1.0.0-0").kind, "version", "a lone zero is legal")
  assert.equal(parseSemverText("1.0.0-0.1").kind, "version")
})

test("the invalid box is marked in its border as well as to a screen reader", () => {
  const classOf = (value) => {
    const { tree } = render(SemverInput, { defaultValue: value })
    return String(byTag(walk(tree), "input").find((n) => n.props.type === "text").props.className)
  }
  assert.match(classOf("1.01.0"), /border-destructive/)
  assert.doesNotMatch(classOf("1.2.3"), /border-destructive/, "and a valid one is not")
  assert.match(classOf("1.2.3"), /border-input/)
})

test("every refusal is an error and the empty box is not", () => {
  for (const [text, options] of [
    ["1.01.0", undefined],
    ["1.0.0-rc.01", undefined],
    ["1.2", { accept: "version" }],
    ["1.2.3.4", undefined],
    ["nonsense", undefined],
    ["^1.2.3", { accept: "version" }],
    ["nonsense", { accept: "range" }],
  ]) {
    const issue = parseSemverText(text, options).issue
    assert.equal(issue.level, "error", `${text} is refused`)
    assert.ok(issue.message.length > 0, `${text} says why`)
  }
  assert.equal(parseSemverText("").issue.level, "warning")
  assert.equal(parseSemverText("   ").issue.level, "warning", "whitespace is still empty")
})

test("the documented defaults are the defaults", () => {
  const { tree } = render(SemverInput, {})
  const nodes = walk(tree)
  assert.equal(byRole(nodes, "group")[0].props["aria-label"], "Version")
  assert.equal(byTag(nodes, "input").find((n) => n.props.type === "text").props.placeholder, "1.2.3")
  // `accept` defaults to "either", so both readings are available without being asked for.
  assert.equal(parseSemverText("1.2.3").kind, "version")
  assert.equal(parseSemverText("^1.2.3").kind, "range")
  // `allowPrefix` defaults to true.
  assert.equal(formatVersion(parseVersion("v1.2.3")), "1.2.3")
  // `includePrerelease` defaults to false.
  assert.equal(parseRange("^1.2.3").includePrerelease, false)
  assert.equal(parseRange("^1.2.3", { includePrerelease: true }).includePrerelease, true)
})
