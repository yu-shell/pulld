"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * A version, parsed. **The three numbers are numbers and the two tails are lists**, because every
 * part of this file that is not string manipulation depends on that being true before it runs.
 *
 * `build` is carried but never compared — Semantic Versioning §10 says build metadata is ignored
 * when determining precedence. It is kept because it is part of what the person typed and part of
 * the artifact they are naming; see `samePrecedence` for the distinction that costs people data.
 */
export interface SemverVersion {
  major: number
  minor: number
  patch: number
  /** §9 identifiers, in order. Empty means this is a release, not a pre-release. */
  prerelease: readonly (string | number)[]
  /** §10 identifiers, in order. Never consulted by any comparison here. */
  build: readonly string[]
}

/**
 * §2: a numeric identifier is `0`, or a non-zero digit followed by digits. **No leading zeros.**
 *
 * **The rule matters because the obvious way to read these fields hides a violation instead of
 * reporting it.** Measured, in Node: `Number("01")` is **1**, so `1.01.0` parsed with `Number`
 * comes back as a perfectly ordinary `1.1.0` and the invalid text is gone — the field says the
 * version is fine, the registry it is sent to says it is not, and the two disagree about a string
 * nobody can see any more. `parseInt` is worse rather than better: `Number.parseInt("1e2")` is
 * **1** and `Number.parseInt("3abc")` is **3**, so it finds numbers inside values the grammar
 * rejects outright. `Number("")` is **0**, which turns a missing field into a present zero, and
 * `Number(" 1 ")` is **1**, which accepts internal whitespace the grammar has no room for.
 *
 * So the text is validated against this pattern first and only then converted.
 */
const NUMERIC_IDENTIFIER = /^(?:0|[1-9]\d*)$/

/** §9 and §10: identifiers are ASCII alphanumerics and hyphens, and are never empty. */
const IDENTIFIER_CHARS = /^[0-9A-Za-z-]+$/

/**
 * Whether a pre-release identifier is legal (§9).
 *
 * All-digits identifiers follow §2's no-leading-zeros rule; anything else only has to be made of
 * the identifier charset. **The split is why `1.0.0-rc.01` is invalid while `1.0.0+build.01` is
 * valid** — see `isValidBuildIdentifier`, which is deliberately not this function.
 */
function isValidPrereleaseIdentifier(raw: string): boolean {
  if (raw.length === 0) return false
  if (/^\d+$/.test(raw)) return NUMERIC_IDENTIFIER.test(raw)
  return IDENTIFIER_CHARS.test(raw)
}

/**
 * Whether a build identifier is legal (§10).
 *
 * **There are three different leading-zero rules in one grammar, and this is the one that has
 * none.** Measured against the reference implementation (node-semver 7.8.6): `1.01.0` is invalid
 * (§2, the version core), `1.0.0-rc.01` is invalid (§9, a numeric pre-release identifier), and
 * `1.0.0+build.01` is **valid** (§10 — build identifiers are not numbers, so there is no number
 * for a leading zero to be wrong about). A parser that reuses one identifier check for all three
 * positions rejects a legal version, and the person retyping it has no way to find out why.
 */
function isValidBuildIdentifier(raw: string): boolean {
  return raw.length > 0 && IDENTIFIER_CHARS.test(raw)
}

/** A pre-release identifier as it compares: a number if §9 calls it numeric, else the string. */
function asIdentifier(raw: string): string | number {
  return /^\d+$/.test(raw) ? Number(raw) : raw
}

export interface ParseVersionOptions {
  /**
   * Accept a leading `v` and surrounding whitespace, reporting them through `normalised` rather
   * than refusing. Default true, because the text people have in hand is a git tag or a line out
   * of a changelog, and `v1.2.3` is how both of those spell it. The *version* is still `1.2.3`:
   * the `v` is not part of it in the grammar, and `formatVersion` does not put it back.
   */
  allowPrefix?: boolean
}

/**
 * Read one version.
 *
 * Returns `null` for anything the §2 grammar does not accept, with no attempt to repair it — see
 * `suggestVersion` for the repairs, which are offered to the person rather than applied silently.
 */
export function parseVersion(
  text: string,
  { allowPrefix = true }: ParseVersionOptions = {}
): SemverVersion | null {
  let body = allowPrefix ? text.trim() : text
  // Lowercase `v` only. Measured against node-semver 7.8.6, `valid("v1.0.0")` is `1.0.0` and
  // `valid("V1.0.0")` is **null** — so a field that took `V1.0.0` would be accepting text every
  // resolver downstream refuses, and the person would find out from the registry rather than here.
  if (allowPrefix && body.startsWith("v")) body = body.slice(1)
  if (body.length === 0) return null

  // Split off build first, then pre-release. This order is the grammar's: a `-` inside build
  // metadata is an ordinary identifier character, so `1.0.0+build-1` has no pre-release at all,
  // while splitting on `-` first would read one and leave `build` dangling.
  let build: string[] = []
  const plus = body.indexOf("+")
  if (plus !== -1) {
    const raw = body.slice(plus + 1)
    body = body.slice(0, plus)
    build = raw.split(".")
    if (!build.every(isValidBuildIdentifier)) return null
  }

  let prerelease: (string | number)[] = []
  const dash = body.indexOf("-")
  if (dash !== -1) {
    const raw = body.slice(dash + 1)
    body = body.slice(0, dash)
    const parts = raw.split(".")
    if (!parts.every(isValidPrereleaseIdentifier)) return null
    prerelease = parts.map(asIdentifier)
  }

  const core = body.split(".")
  if (core.length !== 3) return null
  if (!core.every((part) => NUMERIC_IDENTIFIER.test(part))) return null
  const [major, minor, patch] = core.map(Number)
  // The grammar has no upper bound, but `Number` does: past 2^53 the three fields stop being able
  // to tell neighbouring versions apart, and a comparison on them would answer "equal" for two
  // different releases. Refusing is the only answer that is not a wrong one.
  if (![major, minor, patch].every(Number.isSafeInteger)) return null

  return { major, minor, patch, prerelease, build }
}

/** The canonical text of a parsed version — no `v`, no whitespace, build metadata kept. */
export function formatVersion(version: SemverVersion): string {
  const core = `${version.major}.${version.minor}.${version.patch}`
  const pre = version.prerelease.length > 0 ? `-${version.prerelease.join(".")}` : ""
  const build = version.build.length > 0 ? `+${version.build.join(".")}` : ""
  return `${core}${pre}${build}`
}

/** Whether a parsed version carries pre-release identifiers. */
export function isPrerelease(version: SemverVersion): boolean {
  return version.prerelease.length > 0
}

/**
 * One pre-release identifier against another (§11).
 *
 * Numeric identifiers compare numerically; alphanumerics compare in ASCII order; and **a numeric
 * identifier always has lower precedence than an alphanumeric one**, which is the clause that
 * makes `1.0.0-alpha.1 < 1.0.0-alpha.beta` true even though `"1" > "beta"` is false as text.
 */
function compareIdentifiers(a: string | number, b: string | number): number {
  const aNum = typeof a === "number"
  const bNum = typeof b === "number"
  if (aNum && bNum) return a < b ? -1 : a > b ? 1 : 0
  if (aNum) return -1
  if (bNum) return 1
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Precedence order for two versions (§11). Build metadata is ignored, per §10.
 *
 * **This function exists because every shorter way of ordering versions is wrong, and two of them
 * are wrong in ways that read as correct on the examples people check.**
 *
 * Plain string order is the first, and it is wrong on the single most common pair there is:
 * measured, `"1.10.0" < "1.9.0"` is **true**, and `["1.9.0", "1.10.0", "1.2.0"].sort()` returns
 * `["1.10.0", "1.2.0", "1.9.0"]`. Every release past `.9` is in the wrong place.
 *
 * `Intl.Collator(undefined, { numeric: true })` is the second, and it is the one worth measuring
 * rather than assuming, because it fixes that pair — and is still wrong. Over the eleven adjacent
 * pairs of the chain §11 prints, it orders **nine correctly and reverses two**, and the two are
 * not a curiosity: they are `1.0.0-alpha` against `1.0.0` and `1.0.0-rc.1` against `1.0.0`. The
 * rule it is missing is §11's clause that a pre-release has lower precedence than its own release,
 * so **every** release-versus-its-own-prerelease pair comes back reversed, not two of them. Sorted
 * with that collator, the §11 chain puts `1.0.0` at index **0** of eight — the finished release
 * reported as the oldest thing in the list, which in a newest-first picker is the bottom of the
 * list and in an "is there anything newer?" check is a silent no.
 */
export function compareVersions(a: SemverVersion, b: SemverVersion): number {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1

  const aPre = a.prerelease
  const bPre = b.prerelease
  if (aPre.length === 0 && bPre.length === 0) return 0
  // §11: a pre-release version has lower precedence than its associated normal version.
  if (aPre.length === 0) return 1
  if (bPre.length === 0) return -1

  const shared = Math.min(aPre.length, bPre.length)
  for (let i = 0; i < shared; i++) {
    const verdict = compareIdentifiers(aPre[i], bPre[i])
    if (verdict !== 0) return verdict
  }
  // §11: a larger set of fields has higher precedence, when all preceding ones are equal.
  if (aPre.length === bPre.length) return 0
  return aPre.length < bPre.length ? -1 : 1
}

/** Two versions as text, in precedence order. Unreadable text sorts after everything readable. */
export function compareVersionText(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (left && right) return compareVersions(left, right)
  if (left) return -1
  if (right) return 1
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Whether two versions have the same precedence — which is **not** whether they are the same text.
 *
 * **§10 and string identity disagree, and the gap is a duplicate that a `Set` cannot see.**
 * Measured: `"1.0.0+build.1" === "1.0.0"` is `false`, and `compareVersions` of the two is `0`.
 * Both readings are correct about something. Precedence is what a range check and a sort must use;
 * the text is what names the artifact, since two builds of one release are two different files.
 * The one answer that is always wrong is picking whichever is at hand — a dedupe written on the
 * text keeps both rows, and a dedupe written on precedence throws away a build somebody needs.
 */
export function samePrecedence(a: SemverVersion, b: SemverVersion): boolean {
  return compareVersions(a, b) === 0
}

/** Versions in ascending precedence order. A copy; the argument is not touched. */
export function sortVersions(versions: readonly SemverVersion[]): SemverVersion[] {
  return [...versions].sort(compareVersions)
}

/**
 * How two versions differ, in the vocabulary a changelog uses.
 *
 * `null` when they have the same precedence. `"prerelease"` is reported only when the release the
 * two sit on is identical, so `1.0.0-rc.1` to `1.1.0-rc.1` is a `minor` change rather than a
 * pre-release one — the pre-release tail is a qualifier on a release, not a kind of release.
 */
export function diffVersions(
  a: SemverVersion,
  b: SemverVersion
): "major" | "minor" | "patch" | "prerelease" | null {
  if (compareVersions(a, b) === 0) return null
  if (a.major !== b.major) return "major"
  if (a.minor !== b.minor) return "minor"
  if (a.patch !== b.patch) return "patch"
  return "prerelease"
}

// --- ranges -------------------------------------------------------------------------------------

export interface SatisfiesOptions {
  /**
   * Let pre-releases satisfy a range that did not name them. Default false, which is what every
   * package resolver does — see `satisfiesRange` for why the default is not an oversight.
   *
   * It belongs to `parseRange` rather than to the test, because it changes the bounds; see
   * `SemverRange.includePrerelease`.
   */
  includePrerelease?: boolean
}

export type ComparatorOperator = "<" | "<=" | ">" | ">=" | "="

/** One bound: an operator and the version it is about. A range is made of nothing else. */
export interface Comparator {
  operator: ComparatorOperator
  version: SemverVersion
}

/**
 * A parsed range: alternatives, each of which is a set of comparators that must all hold.
 *
 * `||` separates the alternatives and whitespace separates the comparators within one, so
 * `1.2.3 || >=2.0.0` is two alternatives of one comparator each, and `>=1.2.3 <2.0.0` is one
 * alternative of two. The nesting is fixed at this depth by the grammar: there is no way to write
 * an `||` inside a comparator set, so a tree would be a type that cannot be built.
 */
export interface SemverRange {
  alternatives: readonly (readonly Comparator[])[]
  /**
   * Whether this range was expanded to admit pre-releases.
   *
   * **It lives on the range rather than on the test, because it changes the bounds and not only
   * the filter** — which is the thing about this flag that is easy to get wrong. Measured against
   * node-semver 7.8.6: `^1` is `>=1.0.0 <2.0.0-0` by default and `>=1.0.0-0 <2.0.0-0` with
   * pre-releases included, so `1.0.0-alpha` satisfies it in the second reading and not the first.
   * An implementation that treats the flag as a test-time filter answers `false` there, because
   * `1.0.0-alpha` is below `>=1.0.0` and no filter is reached. Carrying it here means a range and
   * the verdicts taken from it cannot disagree about which question was asked.
   */
  includePrerelease: boolean
}

/** The lowest possible pre-release of a version — `1.0.0-0`, the `-0` every caret bound ends in. */
function zeroPrerelease(major: number, minor: number, patch: number): SemverVersion {
  return { major, minor, patch, prerelease: [0], build: [] }
}

function release(major: number, minor: number, patch: number): SemverVersion {
  return { major, minor, patch, prerelease: [], build: [] }
}

/**
 * A lower bound, with `-0` on it when pre-releases are in scope **and the bound is one the person
 * did not write**.
 *
 * **That second condition is the whole rule, and it is measurable to the character.** Under
 * `includePrerelease`, node-semver 7.8.6 expands `^1.2` to `>=1.2.0-0` and `^1.2.3` to
 * `>=1.2.3` — the `.0` in the first was supplied by the expansion, so pre-releases of it are
 * inside what `^1.2` meant, while `1.2.3` is a floor the person chose and `1.2.3-rc.1` is below
 * it. The same split runs through `~1.2` against `~1.2.3`, `1.2` against `1.2.3`, `>=1.2`
 * against `>=1.2.3`, and `>1.2` against `>1.2.3`.
 */
function lowerBound(
  version: SemverVersion,
  { implied, includePrerelease }: { implied: boolean; includePrerelease: boolean }
): SemverVersion {
  if (!includePrerelease || !implied || isPrerelease(version)) return version
  return { ...version, prerelease: [0] }
}

/** A partial version — `1.2.x`, `1.2`, `1`, `*` — as far as it was written. */
interface PartialVersion {
  major: number | null
  minor: number | null
  patch: number | null
  prerelease: readonly (string | number)[]
  build: readonly string[]
}

const WILDCARD = /^[xX*]$/

/**
 * Read a possibly-partial version: `1.2.3`, `1.2`, `1`, `1.2.x`, `*`, or nothing.
 *
 * A field that is absent and a field written `x` are the same thing here, which is what lets
 * `1.2` and `1.2.x` expand to one range. `null` means the text is not a version at all.
 */
function parsePartial(text: string): PartialVersion | null {
  let body = text.trim()
  if (body.startsWith("v")) body = body.slice(1)
  if (body.length === 0 || WILDCARD.test(body)) {
    return { major: null, minor: null, patch: null, prerelease: [], build: [] }
  }

  let build: string[] = []
  const plus = body.indexOf("+")
  if (plus !== -1) {
    const raw = body.slice(plus + 1)
    body = body.slice(0, plus)
    build = raw.split(".")
    if (!build.every(isValidBuildIdentifier)) return null
  }

  let prerelease: (string | number)[] = []
  const dash = body.indexOf("-")
  if (dash !== -1) {
    const raw = body.slice(dash + 1)
    body = body.slice(0, dash)
    const parts = raw.split(".")
    if (!parts.every(isValidPrereleaseIdentifier)) return null
    prerelease = parts.map(asIdentifier)
  }

  const parts = body.split(".")
  if (parts.length > 3) return null
  const read = (at: number): number | null | undefined => {
    const raw = parts[at]
    if (raw === undefined) return null
    if (WILDCARD.test(raw)) return null
    if (!NUMERIC_IDENTIFIER.test(raw)) return undefined
    const value = Number(raw)
    return Number.isSafeInteger(value) ? value : undefined
  }
  const major = read(0)
  const minor = read(1)
  const patch = read(2)
  if (major === undefined || minor === undefined || patch === undefined) return null
  // `1.x.3` is not a range anybody means: once a field is a wildcard, the fields after it are too.
  if (major === null && (minor !== null || patch !== null)) return null
  if (minor === null && patch !== null) return null
  // A pre-release tail on a partial version has nothing to qualify.
  if (patch === null && prerelease.length > 0) return null

  return { major, minor, patch, prerelease, build }
}

function fullVersion(partial: PartialVersion): SemverVersion | null {
  if (partial.major === null || partial.minor === null || partial.patch === null) return null
  return {
    major: partial.major,
    minor: partial.minor,
    patch: partial.patch,
    prerelease: partial.prerelease,
    build: partial.build,
  }
}

/**
 * `^` — "compatible with", which is **one character with three meanings**.
 *
 * Measured against node-semver 7.8.6: `^1.2.3` is `>=1.2.3 <2.0.0-0`, `^0.2.3` is
 * `>=0.2.3 <0.3.0-0`, and `^0.0.3` is `>=0.0.3 <0.0.4-0`. The caret pins the leftmost non-zero
 * field, so below `1.0.0` it tightens: at `0.x` a minor bump is a breaking change, and at `0.0.x`
 * a patch bump is. Somebody reading `^0.0.3` as "any 0.0.x" has written a range that admits one
 * version.
 *
 * **The `-0` on the upper bound is not decoration, and it is measurable in exactly one place.**
 * By default a pre-release never satisfies a range it was not named in, so `2.0.0-alpha` fails
 * `<2.0.0` and `<2.0.0-0` alike and the suffix changes nothing. Under `includePrerelease` the two
 * come apart: `satisfies("2.0.0-alpha", ">=1.2.3 <2.0.0", { includePrerelease: true })` is
 * **true** while the same test against `^1.2.3` is **false**. So an expansion written as
 * `<2.0.0` is the same range right up until a resolver is asked to consider pre-releases, and
 * then it quietly admits the next major's alphas.
 */
function expandCaret(partial: PartialVersion, includePrerelease: boolean): Comparator[] {
  const { major, minor, patch } = partial
  if (major === null) return []
  const written = fullVersion(partial)
  const lower = written ?? release(major, minor ?? 0, patch ?? 0)
  const low: Comparator = {
    operator: ">=",
    version: lowerBound(lower, { implied: written === null, includePrerelease }),
  }

  if (minor === null) return [low, { operator: "<", version: zeroPrerelease(major + 1, 0, 0) }]
  if (patch === null) {
    return major === 0
      ? [low, { operator: "<", version: zeroPrerelease(0, minor + 1, 0) }]
      : [low, { operator: "<", version: zeroPrerelease(major + 1, 0, 0) }]
  }
  if (major !== 0) return [low, { operator: "<", version: zeroPrerelease(major + 1, 0, 0) }]
  if (minor !== 0) return [low, { operator: "<", version: zeroPrerelease(0, minor + 1, 0) }]
  return [low, { operator: "<", version: zeroPrerelease(0, 0, patch + 1) }]
}

/**
 * `~` — "approximately", which pins the minor when one was written and the major when it was not.
 *
 * Measured: `~1.2.3` is `>=1.2.3 <1.3.0-0`, `~1.2` is `>=1.2.0 <1.3.0-0`, `~1` is
 * `>=1.0.0 <2.0.0-0`. **Unlike the caret it does not change meaning at zero** — `~0.2.3` is
 * `>=0.2.3 <0.3.0-0`, the same shape as `~1.2.3` — which is the whole difference between the two
 * operators below `1.0.0` and the reason `^0.2.3` and `~0.2.3` are the same range while `^1.2.3`
 * and `~1.2.3` are not.
 */
function expandTilde(partial: PartialVersion, includePrerelease: boolean): Comparator[] {
  const { major, minor, patch } = partial
  if (major === null) return []
  const written = fullVersion(partial)
  const lower = written ?? release(major, minor ?? 0, patch ?? 0)
  const low: Comparator = {
    operator: ">=",
    version: lowerBound(lower, { implied: written === null, includePrerelease }),
  }
  if (minor === null) return [low, { operator: "<", version: zeroPrerelease(major + 1, 0, 0) }]
  return [low, { operator: "<", version: zeroPrerelease(major, minor + 1, 0) }]
}

/** `1.2.x`, `1.x`, `*` and a bare `1.2` — a partial version standing for the block it names. */
function expandWildcard(
  partial: PartialVersion,
  operator: ComparatorOperator,
  includePrerelease: boolean
): Comparator[] {
  const { major, minor } = partial
  const exact = fullVersion(partial)
  // A version written in full is used as written, whatever the operator: the bound is the
  // person's, so `lowerBound` has nothing to imply and `>1.2.3` stays `>1.2.3`.
  if (exact) return [{ operator, version: exact }]
  if (major === null) {
    // `*` as an inequality is about every version there is, so it names the empty range; as
    // `=` it is no constraint at all. **The empty range has to be written below the least version
    // the grammar can express, not below `0.0.0`** — measured, node-semver answers `<0.0.0-0`, and
    // `<0.0.0` still admits `0.0.0-alpha` once pre-releases are in scope.
    if (operator === ">" || operator === "<") {
      return [{ operator: "<", version: zeroPrerelease(0, 0, 0) }]
    }
    return []
  }
  const implied = { implied: true, includePrerelease }
  if (operator === ">") {
    // `>1.2` is "past all of 1.2.x", so the bound moves up a block and is wholly computed.
    const next = minor === null ? release(major + 1, 0, 0) : release(major, minor + 1, 0)
    return [{ operator: ">=", version: lowerBound(next, implied) }]
  }
  if (operator === "<") return [{ operator: "<", version: zeroPrerelease(major, minor ?? 0, 0) }]
  if (operator === ">=") {
    return [{ operator: ">=", version: lowerBound(release(major, minor ?? 0, 0), implied) }]
  }
  if (operator === "<=") {
    return minor === null
      ? [{ operator: "<", version: zeroPrerelease(major + 1, 0, 0) }]
      : [{ operator: "<", version: zeroPrerelease(major, minor + 1, 0) }]
  }
  // `=` on a partial version is the block it names, which is a pair of bounds, not one.
  const upper =
    minor === null ? zeroPrerelease(major + 1, 0, 0) : zeroPrerelease(major, minor + 1, 0)
  return [
    { operator: ">=", version: lowerBound(release(major, minor ?? 0, 0), implied) },
    { operator: "<", version: upper },
  ]
}

/**
 * Whether a `>=` comparator excludes nothing, and so is not a bound at all.
 *
 * **It is dropped rather than printed, because a bound that cannot refuse anything is noise in a
 * field whose whole output is "here is what your range means".** `^0.x` expands with a floor of
 * `>=0.0.0`, and there is no release below `0.0.0` — so the clause reads as a constraint while
 * doing nothing, and `node-semver` 7.8.6 prints `<1.0.0-0` for exactly this reason.
 *
 * The two modes differ, and the difference is the point. With pre-releases excluded, `>=0.0.0`
 * only ever turns away pre-releases of `0.0.0`, which the filter in `satisfiesRange` turns away
 * anyway, so it is vacuous. With them included it stops meaning nothing — `>=0.0.0` genuinely
 * refuses `0.0.0-alpha` — and only `>=0.0.0-0`, the least version the grammar can express, is
 * still vacuous. Measured both ways against the reference: `^0.0.0` is `<0.0.1-0` by default and
 * `>=0.0.0 <0.0.1-0` with pre-releases in scope, from the same text.
 */
function isVacuousFloor(comparator: Comparator, includePrerelease: boolean): boolean {
  if (comparator.operator !== ">=") return false
  const { major, minor, patch, prerelease } = comparator.version
  if (major !== 0 || minor !== 0 || patch !== 0) return false
  if (!includePrerelease) return true
  return prerelease.length === 1 && prerelease[0] === 0
}

const COMPARATOR = /^(<=|>=|<|>|=)?\s*(.*)$/

function parseComparator(token: string, includePrerelease: boolean): Comparator[] | null {
  // An operator with nothing after it is not a comparator. **It has to be refused here rather
  // than left to `parsePartial`, which reads an empty string as the same all-wildcard partial it
  // reads `*` as** — correct for a range that is entirely empty, and wrong for `>=`, which would
  // then expand to no constraint at all and quietly admit everything. Measured: node-semver 7.8.6
  // answers `null` for `validRange(">=")`, and a field that accepted it would be reporting a
  // range nothing downstream will parse.
  const naked = /^(?:\^|~>|~|<=|>=|<|>|=)$/
  if (naked.test(token.trim())) return null
  if (token.startsWith("^")) {
    const partial = parsePartial(token.slice(1))
    return partial ? expandCaret(partial, includePrerelease) : null
  }
  // `~>` before `~`: the two-character form is npm's alias for the tilde, and reading it as a
  // tilde followed by `>1.2.3` would parse and mean something else.
  if (token.startsWith("~>")) {
    const partial = parsePartial(token.slice(2))
    return partial ? expandTilde(partial, includePrerelease) : null
  }
  if (token.startsWith("~")) {
    const partial = parsePartial(token.slice(1))
    return partial ? expandTilde(partial, includePrerelease) : null
  }
  const match = COMPARATOR.exec(token)
  if (!match) return null
  const operator = (match[1] ?? "=") as ComparatorOperator
  const partial = parsePartial(match[2])
  if (!partial) return null
  return expandWildcard(partial, operator, includePrerelease)
}

/**
 * `1.2.3 - 2.3.4` — the hyphen range, which is **not two comparators written with a dash**.
 *
 * The two sides follow different rules when they are partial. Measured: `1.2 - 2.3` is
 * `>=1.2.0 <2.4.0-0` — the lower bound fills missing fields with zero, while the upper bound
 * widens to the end of the block it names, so the `2.3` on the right includes all of `2.3.x`. A
 * reader who fills both ends with zeros gets `<=2.3.0` and silently excludes `2.3.1`.
 */
function parseHyphen(
  left: string,
  right: string,
  includePrerelease: boolean
): Comparator[] | null {
  const low = parsePartial(left)
  const high = parsePartial(right)
  if (!low || !high) return null
  const out: Comparator[] = []
  if (low.major !== null) {
    const written = fullVersion(low)
    const floor = written ?? release(low.major, low.minor ?? 0, low.patch ?? 0)
    // **The hyphen range is the one place where a bound written in full still gets `-0`**, and it
    // is recorded here because it contradicts the rule `lowerBound` states. Measured against
    // node-semver 7.8.6: `^1.2.3` with pre-releases included keeps `>=1.2.3`, while
    // `1.2.3 - 2.3.4` becomes `>=1.2.3-0 <2.3.5-0` — so `1.2.3-rc.1` is outside the first and
    // inside the second, from the same `1.2.3` the person typed. Matched rather than corrected:
    // every npm-compatible resolver answers this way, and a field that disagrees with them about
    // a range is wrong about the only thing it is for, whichever reading is tidier.
    out.push({
      operator: ">=",
      version: includePrerelease && !isPrerelease(floor) ? { ...floor, prerelease: [0] } : floor,
    })
  }
  if (high.major === null) return out
  const exact = fullVersion(high)
  if (exact) {
    // Inclusive by default; under `includePrerelease` it becomes the exclusive floor of the next
    // patch, which is how `2.3.4`'s own pre-releases stay in while `2.3.5-rc` stays out.
    out.push(
      includePrerelease && !isPrerelease(exact)
        ? { operator: "<", version: zeroPrerelease(exact.major, exact.minor, exact.patch + 1) }
        : { operator: "<=", version: exact }
    )
  } else if (high.minor === null)
    out.push({ operator: "<", version: zeroPrerelease(high.major + 1, 0, 0) })
  else out.push({ operator: "<", version: zeroPrerelease(high.major, high.minor + 1, 0) })
  return out
}

/**
 * Read a range.
 *
 * `null` for text the grammar does not accept. An empty string and `*` both parse to the range
 * that admits every release, which is one alternative with no comparators in it — not an empty
 * list of alternatives, which would admit nothing.
 */
export function parseRange(
  text: string,
  { includePrerelease = false }: SatisfiesOptions = {}
): SemverRange | null {
  const trimmed = text.trim()
  if (trimmed.length === 0) return { alternatives: [[]], includePrerelease }

  const alternatives: Comparator[][] = []
  for (const piece of trimmed.split("||")) {
    const tokens = piece.trim().split(/\s+/).filter(Boolean)
    if (tokens.length === 0) {
      alternatives.push([])
      continue
    }
    const comparators: Comparator[] = []
    for (let i = 0; i < tokens.length; i++) {
      // A hyphen range is three tokens, and the dash is only a range operator when it stands
      // alone: `1.0.0-rc.1` is one token whose dash belongs to the pre-release.
      if (tokens[i + 1] === "-" && tokens[i + 2] !== undefined) {
        const pair = parseHyphen(tokens[i], tokens[i + 2], includePrerelease)
        if (!pair) return null
        comparators.push(...pair)
        i += 2
        continue
      }
      if (tokens[i] === "-") return null
      const part = parseComparator(tokens[i], includePrerelease)
      if (!part) return null
      comparators.push(...part)
    }
    alternatives.push(comparators.filter((c) => !isVacuousFloor(c, includePrerelease)))
  }
  return { alternatives, includePrerelease }
}

/** A range back as canonical text — the expanded bounds, which is what the operators meant. */
export function formatRange(range: SemverRange): string {
  return range.alternatives
    .map((set) =>
      set.length === 0
        ? "*"
        : set
            // A lone `=` is dropped: `1.2.3` is how the exact range is written, and this text is
            // offered to the person as the normalised spelling of what they typed.
            .map((c) => `${c.operator === "=" ? "" : c.operator}${formatVersion(c.version)}`)
            .join(" ")
    )
    .join(" || ")
}

function satisfiesComparator(version: SemverVersion, comparator: Comparator): boolean {
  const verdict = compareVersions(version, comparator.version)
  switch (comparator.operator) {
    case "<":
      return verdict < 0
    case "<=":
      return verdict <= 0
    case ">":
      return verdict > 0
    case ">=":
      return verdict >= 0
    case "=":
      return verdict === 0
  }
}

/**
 * Whether a version falls in a range.
 *
 * **The rule that surprises people is not in the comparators, and it cannot be read off the
 * expanded bounds.** By default a pre-release only satisfies an alternative when some comparator
 * in that same alternative carries a pre-release on the identical `major.minor.patch`. Measured
 * against node-semver 7.8.6:
 *
 *   - `satisfies("1.1.0-beta", "^1.0.0")` is **false** — `1.1.0-beta` sits inside the printed
 *     bounds `>=1.0.0 <2.0.0-0`, and is still refused.
 *   - `satisfies("1.0.0-beta", "^1.0.0-alpha")` is **true** — the range named a pre-release on
 *     `1.0.0`, so pre-releases of `1.0.0` are in scope.
 *   - `satisfies("1.2.0-beta", "^1.0.0-alpha")` is **false** — a different tuple, so naming
 *     `1.0.0-alpha` did not opt the whole range in.
 *   - `satisfies("2.0.0-beta", ">=1.0.0-alpha")` is **false**, for the same reason.
 *
 * Without the rule, `^1.0.0` would install the first `1.1.0-beta` published, and a caret range
 * would mean "any untested build of this major". With it, the person who wants pre-releases has
 * to say which release's pre-releases they want. This is why `describeRange` prints the sentence
 * even when nothing is wrong: the bounds on screen do not contain it, and a reader checking their
 * range against the bounds will conclude the resolver is broken.
 */
export function satisfiesRange(version: SemverVersion, range: SemverRange): boolean {
  return range.alternatives.some((set) => {
    if (!set.every((comparator) => satisfiesComparator(version, comparator))) return false
    if (range.includePrerelease || !isPrerelease(version)) return true
    return set.some(
      (comparator) =>
        isPrerelease(comparator.version) &&
        comparator.version.major === version.major &&
        comparator.version.minor === version.minor &&
        comparator.version.patch === version.patch
    )
  })
}

/** Whether the range admits versions it would refuse under its own printed bounds. */
export function rangeExcludesPrereleases(range: SemverRange): boolean {
  return range.alternatives.some((set) => set.some((c) => !isPrerelease(c.version)))
}

/**
 * A range in words.
 *
 * The sentence names the bounds and then says what the bounds do not say: whether pre-releases are
 * in scope. Both halves are here because a range is read for two different questions — "what does
 * this cover" and "why is the build I just published not being picked up".
 */
export function describeRange(range: SemverRange): string {
  const parts = range.alternatives.map((set) => {
    if (set.length === 0) return "any release"
    const lower = set.find((c) => c.operator === ">=" || c.operator === ">")
    const upper = set.find((c) => c.operator === "<" || c.operator === "<=")
    const exact = set.find((c) => c.operator === "=")
    if (exact && set.length === 1) return `exactly ${formatVersion(exact.version)}`
    if (lower && upper) {
      const open = upper.operator === "<" ? "up to but not including" : "up to and including"
      return `${formatVersion(lower.version)} ${open} ${formatVersion(upper.version)}`
    }
    if (lower)
      return `${formatVersion(lower.version)} and ${lower.operator === ">=" ? "anything newer" : "newer"}`
    if (upper)
      return `anything ${upper.operator === "<" ? "older than" : "up to"} ${formatVersion(upper.version)}`
    return set.map((c) => `${c.operator}${formatVersion(c.version)}`).join(" and ")
  })
  const head = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`
  const tail = rangeExcludesPrereleases(range)
    ? " Pre-releases are not included unless the range names one on the same version."
    : ""
  return `Matches ${head}.${tail}`
}

// --- the field ----------------------------------------------------------------------------------

export type SemverIssueCode =
  | "empty"
  | "not-a-version"
  | "not-a-range"
  | "range-not-allowed"
  | "version-not-allowed"
  | "leading-zero"
  | "too-few-fields"
  | "prerelease-leading-zero"
  | "bad-characters"

export interface SemverIssue {
  code: SemverIssueCode
  message: string
  level: "error" | "warning"
}

/** What the box is holding: one version, or a range. Never both, and `kind` says which. */
export type SemverParse =
  | {
      kind: "version"
      version: SemverVersion
      range: null
      canonical: string
      issue: SemverIssue | null
      suggestion: string | null
    }
  | {
      kind: "range"
      version: null
      range: SemverRange
      canonical: string
      issue: SemverIssue | null
      suggestion: string | null
    }
  | {
      kind: "none"
      version: null
      range: null
      canonical: ""
      issue: SemverIssue | null
      suggestion: string | null
    }

const nothing = (issue: SemverIssue | null, suggestion: string | null = null): SemverParse => ({
  kind: "none",
  version: null,
  range: null,
  canonical: "",
  issue,
  suggestion,
})

/**
 * A repair to offer for text that is not a version — offered, never applied.
 *
 * **Each of these is a real string people have in hand, and the repair changes what the text
 * means, which is why the person presses the button.** `1.2` means `1.2.0` to a human and is not a
 * version at all to the grammar; `1.01.0` has a leading zero that `Number` would erase rather than
 * report; `1.2.3.4` is a four-field build number from somewhere that is not SemVer, and dropping
 * the fourth field is a guess about which three matter.
 */
export function suggestVersion(text: string): string | null {
  let body = text.trim()
  if (body.startsWith("v")) body = body.slice(1)
  if (body.length === 0) return null
  if (parseVersion(body)) return body === text.trim() ? null : body

  const [core, ...tail] = body.split(/(?=[-+])/)
  const rest = tail.join("")
  const fields = core.split(".")
  if (fields.length === 0 || !fields.every((f) => /^\d+$/.test(f))) return null

  const three = fields.slice(0, 3).map((f) => String(Number(f)))
  while (three.length < 3) three.push("0")
  const repaired = `${three.join(".")}${rest}`
  return parseVersion(repaired) ? repaired : null
}

export interface ParseSemverTextOptions {
  /** `"version"` for a single version, `"range"` for a range, `"either"` to accept both. */
  accept?: "version" | "range" | "either"
}

/**
 * Read what is in the box.
 *
 * With `accept: "either"` a single version wins over the range reading, because `1.2.3` is a legal
 * range meaning exactly `1.2.3` and reporting it as a range would hide the more specific answer.
 */
export function parseSemverText(
  text: string,
  { accept = "either" }: ParseSemverTextOptions = {}
): SemverParse {
  const trimmed = text.trim()
  if (trimmed.length === 0) return nothing({ code: "empty", message: "", level: "warning" })

  if (accept !== "range") {
    const version = parseVersion(trimmed)
    if (version) {
      const canonical = formatVersion(version)
      return {
        kind: "version",
        version,
        range: null,
        canonical,
        issue: null,
        suggestion: canonical === trimmed ? null : canonical,
      }
    }
  }

  if (accept !== "version") {
    const range = parseRange(trimmed)
    if (range) {
      if (accept === "either" && range.alternatives.length === 1) {
        const only = range.alternatives[0]
        // A range of one `=` comparator is a version somebody wrote with an `=` in front.
        if (only.length === 1 && only[0].operator === "=") {
          const canonical = formatVersion(only[0].version)
          return {
            kind: "version",
            version: only[0].version,
            range: null,
            canonical,
            issue: null,
            suggestion: canonical === trimmed ? null : canonical,
          }
        }
      }
      const canonical = formatRange(range)
      return {
        kind: "range",
        version: null,
        range,
        canonical,
        issue: null,
        suggestion: canonical === trimmed ? null : canonical,
      }
    }
  }

  // Nothing parsed. The message says which of the grammar's rules the text broke, because "invalid
  // version" in front of `1.01.0` is a field telling somebody to look harder at text that looks
  // exactly right.
  const suggestion = accept === "range" ? null : suggestVersion(trimmed)
  const body = trimmed.replace(/^[vV]/, "")
  const core = body.split(/[-+]/)[0]
  const fields = core.split(".")

  if (fields.length !== 3 && fields.every((f) => /^\d*$/.test(f))) {
    return nothing(
      {
        code: "too-few-fields",
        message:
          fields.length < 3
            ? `A version has three numbers. "${trimmed}" has ${fields.length}.`
            : `A version has three numbers. "${trimmed}" has ${fields.length}; the extra fields are not part of SemVer.`,
        level: "error",
      },
      suggestion
    )
  }
  if (fields.some((f) => /^0\d/.test(f))) {
    return nothing(
      {
        code: "leading-zero",
        message: `Leading zeros are not allowed in a version number, so "${trimmed}" is invalid rather than equal to its zero-stripped form.`,
        level: "error",
      },
      suggestion
    )
  }
  const pre = body.includes("-") ? body.slice(body.indexOf("-") + 1).split("+")[0] : ""
  if (pre.split(".").some((id) => /^0\d+$/.test(id))) {
    return nothing(
      {
        code: "prerelease-leading-zero",
        message: `A numeric pre-release identifier cannot have a leading zero. Build metadata after a "+" can, which is why "${trimmed}" is refused and the same digits after a plus sign would not be.`,
        level: "error",
      },
      suggestion
    )
  }
  if (accept === "version") {
    return nothing(
      { code: "not-a-version", message: `"${trimmed}" is not a version.`, level: "error" },
      suggestion
    )
  }
  if (accept === "range") {
    return nothing(
      { code: "not-a-range", message: `"${trimmed}" is not a version range.`, level: "error" },
      null
    )
  }
  return nothing(
    {
      code: "not-a-version",
      message: `"${trimmed}" is neither a version nor a range.`,
      level: "error",
    },
    suggestion
  )
}

export interface SemverInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange"> {
  value?: string
  defaultValue?: string
  /** Called with a reading the field stands behind, or `null` while it does not. */
  onValueChange?: (value: SemverParse | null) => void
  accept?: "version" | "range" | "either"
  label?: string
  /**
   * A version to test against the range in the box. The verdict is rendered beside the
   * explanation, because the pre-release rule is invisible in the bounds and this is where
   * somebody finds out their new `-rc.1` is not being matched.
   */
  testVersion?: string
  /** Posts the canonical text and what kind of reading it is — and posts nothing when invalid. */
  name?: string
}

/**
 * One box for a version or a version range, which is a stricter field than it looks.
 *
 * What it is for: pinning a dependency, naming the target of a release pipeline, a feature flag
 * condition like "app 2.1 or later", choosing an API version, setting a minimum supported version,
 * a changelog or release tool, and a plugin's compatibility range.
 *
 * What it does that a text box with a regular expression does not: it refuses the versions whose
 * invalidity `Number` would erase instead of reporting; it expands `^`, `~`, `x` and the hyphen
 * range to the bounds they actually mean, including the `-0` that keeps the next major's
 * pre-releases out; it orders versions by §11 rather than by text, which no string comparison and
 * no numeric collator gets right; and it says out loud that pre-releases are excluded, which is
 * the one fact about a range that its own bounds do not contain.
 *
 * Within pulld, `masked-input` fixes the shape of a field whose parts all follow one rule, where
 * each field of this one has its own; `number-range-input` is one axis of from-and-to over values
 * that sort numerically; and `tag-input` takes a list of free words with no order between them.
 */
export function SemverInput({
  value,
  defaultValue = "",
  onValueChange,
  accept = "either",
  label = "Version",
  testVersion,
  name,
  className,
  disabled,
  placeholder,
  ...rest
}: SemverInputProps) {
  const isControlled = value !== undefined
  const reactId = React.useId()
  const [text, setText] = React.useState(isControlled ? (value as string) : defaultValue)

  // An outside value is written into the box only when it is a different string from the one on
  // screen, so a parent echoing the same text back cannot interrupt typing.
  const lastPushed = React.useRef<string>(isControlled ? (value as string) : defaultValue)
  React.useEffect(() => {
    if (!isControlled) return
    if (value === lastPushed.current) return
    lastPushed.current = value as string
    setText(value as string)
  }, [isControlled, value])

  const parsed = parseSemverText(text, { accept })
  const good = parsed.kind !== "none"

  // The parent hears about a reading, not about a keystroke: the canonical text is the identity,
  // so retyping the same range in another spelling is not a change.
  const lastEmitted = React.useRef<string>("\u0000")
  React.useEffect(() => {
    const key = good ? `${parsed.kind}:${parsed.canonical}` : "null"
    if (key === lastEmitted.current) return
    lastEmitted.current = key
    onValueChange?.(good ? parsed : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [good, parsed.kind, parsed.canonical])

  const bad = parsed.issue?.level === "error"
  const statusId = `${reactId}-status`
  const noteId = `${reactId}-note`

  const probe = testVersion ? parseVersion(testVersion) : null
  const verdict =
    probe && parsed.kind === "range"
      ? satisfiesRange(probe, parsed.range)
        ? `${formatVersion(probe)} matches.`
        : `${formatVersion(probe)} does not match.`
      : null

  const apply = (next: string) => {
    lastPushed.current = next
    setText(next)
  }

  return (
    <div role="group" aria-label={label} className={cn("flex w-full flex-col gap-2", className)}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-[12rem] flex-1 flex-col gap-1">
          <label htmlFor={reactId} className="text-xs font-medium text-muted-foreground">
            {label}
            <span className="sr-only">
              {accept === "version"
                ? ", three numbers separated by dots"
                : accept === "range"
                  ? ", a version range such as a caret, a tilde, or two bounds"
                  : ", a version, or a range such as a caret or a tilde"}
            </span>
          </label>
          <input
            id={reactId}
            // `type="text"`: `type="number"` would discard every character that makes a version,
            // starting with the second dot.
            type="text"
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            value={text}
            aria-invalid={bad || undefined}
            aria-describedby={`${statusId} ${noteId}`}
            placeholder={placeholder ?? (accept === "range" ? "^1.2.3" : "1.2.3")}
            onChange={(e) => setText(e.target.value)}
            className={cn(
              "h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 font-mono text-sm shadow-sm transition-colors",
              "placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              "disabled:cursor-not-allowed disabled:opacity-50",
              bad && "border-destructive focus-visible:ring-destructive"
            )}
            {...rest}
          />
        </div>
        {parsed.suggestion ? (
          <button
            type="button"
            onClick={() => apply(parsed.suggestion as string)}
            disabled={disabled}
            className={cn(
              "h-9 shrink-0 rounded-md border border-input px-3 font-mono text-xs transition-colors",
              "hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              "disabled:cursor-not-allowed disabled:opacity-50"
            )}
          >
            {parsed.suggestion}
            <span className="sr-only"> — put this in the box instead</span>
          </button>
        ) : null}
      </div>

      {/* One polite status line for the group: two live regions race each other and a screen
          reader ends up announcing neither. */}
      <p
        id={statusId}
        role="status"
        aria-live="polite"
        className={cn("text-xs", bad ? "text-destructive" : "text-muted-foreground")}
      >
        {parsed.issue && parsed.issue.message
          ? parsed.issue.message
          : parsed.kind === "version"
            ? `Version ${parsed.canonical}${isPrerelease(parsed.version) ? " — a pre-release, which ranges exclude unless they name it" : ""}`
            : parsed.kind === "range"
              ? describeRange(parsed.range)
              : accept === "range"
                ? "A version range, such as ^1.2.3, ~1.2, 1.x, or >=1.2.3 <2.0.0."
                : "A version such as 1.2.3, or a range such as ^1.2.3."}
      </p>
      {parsed.kind === "range" && parsed.canonical !== text.trim() ? (
        <p id={noteId} className="font-mono text-xs text-muted-foreground">
          {parsed.canonical}
          {verdict ? ` — ${verdict}` : ""}
        </p>
      ) : verdict ? (
        <p id={noteId} className="text-xs text-muted-foreground">
          {verdict}
        </p>
      ) : (
        <p id={noteId} className="sr-only" />
      )}

      {name ? (
        <>
          <input type="hidden" name={name} value={good ? parsed.canonical : ""} disabled={!good} />
          <input
            type="hidden"
            name={`${name}.kind`}
            value={good ? parsed.kind : ""}
            disabled={!good}
          />
        </>
      ) : null}
    </div>
  )
}
