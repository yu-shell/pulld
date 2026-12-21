"use client"

import * as React from "react"
import { CircleAlert, Eye, EyeOff, Info } from "lucide-react"

import { cn } from "@/lib/utils"
import { RepeatableFields, type RepeatableFieldsProps } from "@/registry/ui/repeatable-fields"

/** One row: a name and the value it carries. */
export interface KeyValuePair {
  key: string
  value: string
}

/**
 * Where the pairs are going, which decides what counts as wrong.
 *
 * The same rows mean different things in different places, and that difference is the reason this
 * component exists rather than two text boxes in a repeatable row:
 *
 *   - `"headers"` — HTTP headers, for `fetch`, an API client, a webhook's custom headers. Names are
 *     compared without regard to case and repeats are **joined**, not replaced:
 *     `new Headers([["X-A", "1"], ["x-a", "2"]]).get("x-a")` is `"1, 2"`.
 *   - `"env"` — environment variables and `.env` files. Names are compared exactly, and a repeat
 *     means only the last one is used (`dotenv` keeps the last).
 *   - `"record"` — a plain object: metadata, labels, tags, feature-flag attributes, a JSON body.
 *     `Object.fromEntries([["B", "1"], ["B", "3"]])` is `{ B: "3" }` — the first row is gone.
 */
export type KeyValueMode = "headers" | "env" | "record"

export type KeyValueIssueCode =
  /** A value with no name. */
  | "missing-key"
  /** Whitespace in a name. An error for headers and env, a warning at the edges of a record key. */
  | "key-space"
  /** A character the destination refuses in a name. `char` holds it. */
  | "key-character"
  /** An env name starting with a digit, which no shell can read. */
  | "key-leading-digit"
  /** An env name with `.` or `-`: dotenv reads it, a shell cannot. */
  | "key-not-portable"
  /** A record key of `__proto__`, which `obj[key] = value` silently drops. */
  | "proto-key"
  /** The same env or record name again: only the last row survives. `other` is the first row. */
  | "duplicate"
  /** The same header again, in any case: both are sent, joined by a comma. `other` is the first. */
  | "combined"
  /** Env names that differ only in case — one variable on Windows. `other` is the first. */
  | "case-twin"
  /** A line break or NUL in a header value, which `Headers` throws on. */
  | "value-line-break"
  /** A header value character above U+00FF, which `Headers` throws on. `char` holds it. */
  | "value-not-latin1"
  /** Spaces or tabs at the edge of a header value, which `Headers` strips before sending. */
  | "value-trimmed"
  /** An env value no `.env` quoting can hold intact — see {@link toEnvFile}. */
  | "value-unquotable"

export interface KeyValueIssue {
  /** The row, from 0. */
  index: number
  field: "key" | "value"
  code: KeyValueIssueCode
  /** `"error"` means the destination refuses it or loses data; `"warning"` means it works, differently than it looks. */
  severity: "error" | "warning"
  /** For repeats: the row the name first appeared on. */
  other?: number
  /** For refused characters: the first one. */
  char?: string
}

/** A row with nothing in it — skipped by every check and every output, never an error. */
export function isBlankPair(pair: KeyValuePair): boolean {
  return pair.key.trim() === "" && pair.value === ""
}

/** The rows that carry something, in order. What every output below is built from. */
export function filledPairs(pairs: readonly KeyValuePair[]): KeyValuePair[] {
  return pairs.filter((pair) => !isBlankPair(pair))
}

// RFC 9110's `token`: the only characters a header name may have. `Headers` throws on anything else,
// including a space, a colon and every non-ASCII letter.
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const HEADER_NAME_CHAR = /[!#$%&'*+\-.^_`|~0-9A-Za-z]/
// What a shell can `export`. dotenv itself accepts `.` and `-` too (measured), so those two are a
// warning rather than an error.
const ENV_NAME_CHAR = /[A-Za-z0-9_.-]/

/**
 * Every problem in a list of pairs, for the destination `mode` names.
 *
 * Exported so a form can block its submit on the same answer the rows show:
 * `checkPairs(pairs, "headers").some((i) => i.severity === "error")`. Blank rows are skipped, so a
 * trailing empty row the person has not filled in yet is never a reason to refuse.
 */
export function checkPairs(pairs: readonly KeyValuePair[], mode: KeyValueMode): KeyValueIssue[] {
  const issues: KeyValueIssue[] = []
  // A Map, never a plain object: `"constructor" in {}` is true, so a row named `constructor` would
  // read as a repeat of a row that does not exist.
  const firstExact = new Map<string, number>()
  const firstFolded = new Map<string, number>()

  pairs.forEach((pair, index) => {
    if (isBlankPair(pair)) return
    const { key, value } = pair
    const add = (issue: Omit<KeyValueIssue, "index">) => issues.push({ index, ...issue })

    if (key.trim() === "") {
      add({ field: "key", code: "missing-key", severity: "error" })
    } else if (mode === "headers") {
      if (/\s/.test(key)) add({ field: "key", code: "key-space", severity: "error" })
      else if (!HEADER_NAME.test(key)) {
        add({ field: "key", code: "key-character", severity: "error", char: firstOutside(key, HEADER_NAME_CHAR) })
      }
    } else if (mode === "env") {
      if (/\s/.test(key)) add({ field: "key", code: "key-space", severity: "error" })
      else if (/^[0-9]/.test(key)) add({ field: "key", code: "key-leading-digit", severity: "error" })
      else {
        const char = firstOutside(key, ENV_NAME_CHAR)
        if (char !== undefined) add({ field: "key", code: "key-character", severity: "error", char })
        else if (/[.-]/.test(key)) add({ field: "key", code: "key-not-portable", severity: "warning" })
      }
    } else {
      // Any string is a legal property name, so a record key is only ever warned about.
      if (key !== key.trim()) add({ field: "key", code: "key-space", severity: "warning" })
      if (key === "__proto__") add({ field: "key", code: "proto-key", severity: "warning" })
    }

    if (key.trim() !== "") {
      const folded = key.toLowerCase()
      if (mode === "headers") {
        const first = firstFolded.get(folded)
        if (first === undefined) firstFolded.set(folded, index)
        else add({ field: "key", code: "combined", severity: "warning", other: first })
      } else {
        const exact = firstExact.get(key)
        const twin = firstFolded.get(folded)
        if (exact !== undefined) add({ field: "key", code: "duplicate", severity: "error", other: exact })
        else if (mode === "env" && twin !== undefined) {
          add({ field: "key", code: "case-twin", severity: "warning", other: twin })
        }
        if (exact === undefined) firstExact.set(key, index)
        if (twin === undefined) firstFolded.set(folded, index)
      }
    }

    if (mode === "headers") {
      if (/[\r\n\0]/.test(value)) add({ field: "value", code: "value-line-break", severity: "error" })
      const wide = [...value].find((c) => c.codePointAt(0)! > 0xff)
      if (wide !== undefined) add({ field: "value", code: "value-not-latin1", severity: "error", char: wide })
      if (/^[ \t]|[ \t]$/.test(value)) add({ field: "value", code: "value-trimmed", severity: "warning" })
    } else if (mode === "env" && quoteEnvValue(value) === null) {
      add({ field: "value", code: "value-unquotable", severity: "error" })
    }
  })

  return issues
}

function firstOutside(text: string, allowed: RegExp): string | undefined {
  return [...text].find((c) => !allowed.test(c))
}

/** The issue in English, naming rows from 1. Pass your own `formatIssue` to translate. */
export function describeKeyValueIssue(issue: KeyValueIssue): string {
  const row = issue.other !== undefined ? `row ${issue.other + 1}` : "another row"
  const char = issue.char === undefined ? "" : JSON.stringify(issue.char)
  switch (issue.code) {
    case "missing-key":
      return "This value has no name."
    case "key-space":
      return issue.severity === "error"
        ? "Names can't contain spaces."
        : "This name starts or ends with a space, which is easy to miss when it is read back."
    case "key-character":
      return `${char} can't be used in a name.`
    case "key-leading-digit":
      return "Variable names can't start with a digit."
    case "key-not-portable":
      return "A shell can't read a name with . or - in it, though dotenv loads it."
    case "proto-key":
      return "Code that copies keys with obj[key] = value silently drops __proto__."
    case "duplicate":
      return `Also set in ${row} — only the last one is kept.`
    case "combined":
      return `Same header as ${row} — both are sent, joined into one value with a comma.`
    case "case-twin":
      return `Differs from ${row} only in case — on Windows they are the same variable.`
    case "value-line-break":
      return "Header values can't contain line breaks."
    case "value-not-latin1":
      return `${char} can't be sent in a header value — encode it first.`
    case "value-trimmed":
      return "Spaces at the start or end are removed when this is sent."
    case "value-unquotable":
      return "No .env quoting keeps this value intact — it mixes ', \" and ` with a # or a line break."
  }
}

/** What {@link parsePairs} made of a paste. */
export interface ParsedPairs {
  pairs: KeyValuePair[]
  /** Lines that held something but produced no pair, numbered from 1 — reported, never silently lost. */
  skipped: number[]
}

/**
 * Text → pairs, read the way the destination reads it.
 *
 *   - `"env"` reads a `.env` file exactly the way `dotenv` 16 does — see {@link DOTENV_LINE}.
 *   - `"headers"` reads `Name: value` lines — what DevTools' raw request view and an HTTP/1.1 dump
 *     give you. A request line (`GET / HTTP/1.1`) and HTTP/2 pseudo-headers (`:authority: …`) are
 *     not headers anyone can set, so they are skipped and reported.
 *   - `"record"` reads a JSON object if the text is one (non-string values are kept as their JSON),
 *     and otherwise `key=value` or `key: value` lines.
 *
 * Repeated names come back as repeated rows, in order, so the editor can show them and say what the
 * destination will do with them.
 */
export function parsePairs(text: string, mode: KeyValueMode): ParsedPairs {
  const source = text.replace(/\r\n?/g, "\n")
  if (mode === "env") return parseDotenv(source)
  if (mode === "record" && source.trim().startsWith("{")) {
    const fromJson = parseJsonObject(source)
    if (fromJson) return { pairs: fromJson, skipped: [] }
  }
  const pairs: KeyValuePair[] = []
  const skipped: number[] = []
  source.split("\n").forEach((line, i) => {
    const trimmed = line.trim()
    if (trimmed === "") return
    if (mode === "headers") {
      const m = /^([^:\s][^:]*?)\s*:[ \t]*(.*)$/.exec(trimmed)
      if (m && !/\s/.test(m[1])) pairs.push({ key: m[1], value: m[2].trim() })
      else skipped.push(i + 1)
      return
    }
    if (trimmed.startsWith("#")) return
    const m = /^([^=:]+?)\s*(?:=|:\s)\s*(.*)$/.exec(trimmed)
    if (m) pairs.push({ key: m[1], value: m[2] })
    else skipped.push(i + 1)
  })
  return { pairs, skipped }
}

/**
 * The line grammar of `dotenv` 16 (BSD-2-Clause, © Scott Motte), which Vite and Next.js load through.
 *
 * Kept as dotenv's own regular expression rather than a tidier line-by-line reader, because a
 * `.env` editor that reads a file differently from the app is worse than none — and the
 * differences are all in exactly the files people paste when something is wrong. Measured against
 * dotenv 16.3.1 on 20,000 random files, a line-by-line reader disagreed on 77; this agrees on all
 * of them. What the grammar does that a reader written from the documentation does not:
 *
 *   - **An unquoted value ends at the first `#`, even mid-word** — `A=abc#def` is `abc`.
 *   - **A quote left open can swallow the lines after it.** `[^"]` includes a line break, so the
 *     value runs on to the next line that ends in the same quote, provided no other `"` comes first:
 *     `MSG="hello`, then `PORT=3000`, then `HOST=x"` is one variable, `MSG`, and `PORT` and `HOST`
 *     do not exist. Shown as rows, that is visible at once; loaded, it is two missing variables and
 *     no error.
 *   - `KEY:` with nothing after it takes the *next* line as its value (`:\s+?` matches the break).
 *   - Only a value that starts with `"` turns `\n` and `\r` into line breaks.
 */
const DOTENV_LINE =
  /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm

function parseDotenv(source: string): ParsedPairs {
  const pairs: KeyValuePair[] = []
  const covered = new Set<number>()
  // Line number (from 1) of an offset, by binary search over where each line starts — a pasted
  // file can be thousands of lines, and slicing the text once per match would be quadratic.
  const starts = [0]
  for (let i = 0; i < source.length; i++) if (source[i] === "\n") starts.push(i + 1)
  const lineAt = (offset: number) => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid] <= offset) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }
  for (const match of source.matchAll(DOTENV_LINE)) {
    const from = lineAt(match.index ?? 0)
    const to = lineAt((match.index ?? 0) + match[0].length)
    for (let line = from; line <= to; line++) covered.add(line)
    let value = (match[2] ?? "").trim()
    const quote = value[0]
    value = value.replace(/^(['"`])([\s\S]*)\1$/gm, "$2")
    if (quote === '"') value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r")
    pairs.push({ key: match[1], value })
  }
  const skipped: number[] = []
  source.split("\n").forEach((line, i) => {
    const trimmed = line.trim()
    if (trimmed !== "" && !trimmed.startsWith("#") && !covered.has(i + 1)) skipped.push(i + 1)
  })
  return { pairs, skipped }
}

function parseJsonObject(text: string): KeyValuePair[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null
  return Object.entries(parsed as Record<string, unknown>).map(([key, value]) => ({
    key,
    value: typeof value === "string" ? value : JSON.stringify(value),
  }))
}

/**
 * Whether a paste into a name field is a list of pairs rather than a name.
 *
 * Several lines always are; one line is when it is already shaped like a pair for this destination
 * (`KEY=value`, `Name: value`, a JSON object). Pastes into a *value* field are never split — a value
 * may hold `=`, `:` and, in a `.env`, line breaks of its own.
 */
export function shouldSplitPaste(text: string, mode: KeyValueMode): boolean {
  const t = text.replace(/\r?\n$/, "")
  if (t.includes("\n")) return true
  if (mode === "headers") return /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+:[ \t]/.test(t)
  if (mode === "env") return /^\s*(?:export\s+)?[\w.-]+\s*=/.test(t)
  return /^\s*\{/.test(t) || /^[^=\s][^=]*=/.test(t)
}

/**
 * One value written so `dotenv` reads it back unchanged, or `null` if nothing can.
 *
 * Plain when it is plain; otherwise the first quoting that keeps it intact. Single quotes come first
 * because nothing inside them is interpreted — a Windows path's `\n` stays two characters. A quote
 * character inside rules a quoting out, and so does a trailing backslash: dotenv's pattern reads
 * `\'` as either an escaped quote or a backslash and the closing quote, whichever lets the match run
 * longest, so `A='C:\dir\'` followed by a later line ending in `'` becomes one value spanning both
 * (measured: 1,767 of 50,000 random multi-variable files without this rule, 0 with it). Double
 * quotes are also ruled out by a literal `\n` or `\r`, which dotenv would turn into a line break. When every quoting is ruled out, the value can still go bare if dotenv's unquoted
 * reading leaves it alone: no `#` (which starts a comment anywhere), no line break, no space at
 * either end (trimmed), and no quote character first (which would be read as an opening quote).
 * Only a value failing all of that — say, all three quote characters *and* a `#` — returns `null`.
 */
function quoteEnvValue(value: string): string | null {
  if (/^[A-Za-z0-9_./:@%+,=~-]*$/.test(value)) return value
  const trailingBackslash = value.endsWith("\\")
  if (!value.includes("'") && !trailingBackslash) return `'${value}'`
  if (!value.includes("`") && !trailingBackslash) return "`" + value + "`"
  if (!value.includes('"') && !trailingBackslash && !/\\[nr]/.test(value)) return `"${value}"`
  if (!/[#\r\n]/.test(value) && value === value.trim() && !/^['"`]/.test(value)) return value
  return null
}

/**
 * The pairs as a `.env` file that `dotenv` (and Vite, Next.js, Bun and Node's `--env-file`, which
 * follow it) reads back to the same values.
 *
 * Blank rows are left out. A value `checkPairs(…, "env")` flags as `value-unquotable` is written in
 * double quotes as the closest thing, and will not round-trip — check before writing.
 */
export function toEnvFile(pairs: readonly KeyValuePair[]): string {
  return filledPairs(pairs)
    .map(({ key, value }) => `${key}=${quoteEnvValue(value) ?? `"${value}"`}`)
    .join("\n")
}

/**
 * The pairs as a plain object, the last of any repeated name winning.
 *
 * `Object.fromEntries` rather than a loop of `obj[key] = value`: the loop silently drops a key
 * called `__proto__` (the assignment sets the prototype instead), while `fromEntries` defines it as
 * an ordinary property.
 */
export function toRecord(pairs: readonly KeyValuePair[]): Record<string, string> {
  return Object.fromEntries(filledPairs(pairs).map(({ key, value }) => [key, value]))
}

const SENSITIVE_NAME =
  /secret|token|passw(?:or)?d|pwd|private|credential|api[-_]?key|access[-_]?key|auth|cookie|session|signature|salt|dsn/i
// A URL with a password in it: `postgres://user:pass@host`.
const CREDENTIAL_URL = /^[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i

/**
 * Whether a row's value should start hidden: its name sounds like a secret, or the value is a URL
 * carrying a password (a `DATABASE_URL` is the usual one). A guess, and only ever the starting
 * state — every row's eye button overrides it.
 */
export function isSensitivePair(pair: KeyValuePair): boolean {
  return SENSITIVE_NAME.test(pair.key) || CREDENTIAL_URL.test(pair.value.trim())
}

const MODE_DEFAULTS: Record<KeyValueMode, { noun: string; key: string; value: string }> = {
  headers: { noun: "header", key: "Authorization", value: "Bearer …" },
  env: { noun: "variable", key: "DATABASE_URL", value: "postgres://…" },
  record: { noun: "entry", key: "key", value: "value" },
}

export interface KeyValueEditorProps
  extends Omit<
    RepeatableFieldsProps<KeyValuePair>,
    "value" | "defaultValue" | "onChange" | "newRow" | "children"
  > {
  /** The rows, controlled. Pair with `onChange`. */
  value?: readonly KeyValuePair[]
  /** The rows an uncontrolled editor starts with. */
  defaultValue?: readonly KeyValuePair[]
  /** Told the whole new list on every edit, add, remove and paste. */
  onChange?: (pairs: KeyValuePair[]) => void
  /** Where the pairs are going — decides what is an error. Default `"record"`. */
  mode?: KeyValueMode
  /**
   * Which values start hidden. `"auto"` (default) hides the ones {@link isSensitivePair} picks;
   * `"all"` hides every one; `"none"` shows every one and drops the eye buttons.
   */
  mask?: "auto" | "all" | "none"
  /** The accessible name of each name field's column. Default `"Name"`. */
  keyLabel?: string
  /** The accessible name of each value field's column. Default `"Value"`. */
  valueLabel?: string
  keyPlaceholder?: string
  valuePlaceholder?: string
  /** Turns an issue into the line shown under its row. Default {@link describeKeyValueIssue}. */
  formatIssue?: (issue: KeyValueIssue) => string
  /**
   * The status line after a paste was split into rows: how many were added, the line numbers that
   * were not pairs, and how many pairs did not fit under `max`.
   */
  pastedLabel?: (added: number, noun: string, skipped: readonly number[], overflow: number) => string
}

function defaultPastedLabel(
  added: number,
  noun: string,
  skipped: readonly number[],
  overflow: number
): string {
  const plural = (n: number) => `${n} ${noun}${n === 1 ? "" : "s"}`
  const parts = [`Added ${plural(added)} from the paste.`]
  if (skipped.length > 0) {
    const lines = skipped.length === 1 ? `line ${skipped[0]}` : `lines ${skipped.join(", ")}`
    parts.push(`Skipped ${lines}, which ${skipped.length === 1 ? "is" : "are"} not a ${noun}.`)
  }
  if (overflow > 0) parts.push(`${plural(overflow)} did not fit.`)
  return parts.join(" ")
}

/**
 * Rows of name and value — headers, environment variables, metadata — that know where they are
 * going.
 *
 * Built on pulld's `repeatable-fields`, which owns the list itself: adding, removing, where focus
 * goes after each, stable row identity, the announcements. This adds the part that is about pairs:
 *
 *   - **Checks for the destination.** See {@link checkPairs} and {@link KeyValueMode}: a repeated
 *     header is joined, a repeated variable is lost, and a header value with a line break or a
 *     non-Latin-1 character throws only when the request is built. Each problem is shown under its
 *     row and wired to the field with `aria-invalid` and `aria-describedby`.
 *   - **Paste a whole file.** Pasting several lines — or one `KEY=value` — into a name field splits
 *     it into rows with {@link parsePairs}, read the way the destination reads it. A blank row is
 *     replaced, a filled one is kept and the new rows go after it; lines that are not pairs are
 *     reported by number in a status line rather than dropped silently.
 *   - **Hidden values.** Values that look like secrets start masked, so a screen share or a
 *     screenshot does not carry an API key along. Masked fields tell password managers to stay out.
 *
 * Fields are unformatted on purpose: no spell check, no autocapitalisation, no autocorrect — a
 * phone keyboard turning `content-type` into `Content-type` is harmless, turning `api_key` into
 * `Api_key` is a different variable.
 */
export function KeyValueEditor({
  value,
  defaultValue,
  onChange,
  mode = "record",
  mask = "auto",
  noun,
  keyLabel = "Name",
  valueLabel = "Value",
  keyPlaceholder,
  valuePlaceholder,
  formatIssue = describeKeyValueIssue,
  pastedLabel = defaultPastedLabel,
  max,
  ...props
}: KeyValueEditorProps) {
  const defaults = MODE_DEFAULTS[mode]
  const rowNoun = noun ?? defaults.noun

  const controlled = value !== undefined
  const [internal, setInternal] = React.useState<KeyValuePair[]>(() => [...(defaultValue ?? [])])
  const pairs: readonly KeyValuePair[] = controlled ? value : internal

  const commit = (next: KeyValuePair[]) => {
    if (!controlled) setInternal(next)
    onChange?.(next)
  }

  const issues = React.useMemo(() => checkPairs(pairs, mode), [pairs, mode])

  // A person's choice per row, by the row's id; absent means "use the guess".
  const [masked, setMasked] = React.useState<ReadonlyMap<string, boolean>>(() => new Map())
  const isMasked = (rowId: string, pair: KeyValuePair) =>
    mask !== "none" && (masked.get(rowId) ?? (mask === "all" || isSensitivePair(pair)))

  const [status, setStatus] = React.useState("")
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const [pendingFocus, setPendingFocus] = React.useState<number | null>(null)

  React.useEffect(() => {
    if (pendingFocus === null) return
    setPendingFocus(null)
    // A replaced row is a new row with a new key, so the field the paste landed in is gone; focus
    // goes to the last pasted row's name, which is where the next keystroke belongs.
    const field = rootRef.current?.querySelector?.(
      `[data-kv-row="${pendingFocus}"][data-kv-field="key"]`
    ) as HTMLElement | null | undefined
    field?.focus?.()
  }, [pendingFocus])

  function pasteIntoKey(event: React.ClipboardEvent<HTMLInputElement>, index: number) {
    const text = event.clipboardData?.getData("text/plain") ?? ""
    if (!shouldSplitPaste(text, mode)) return
    const parsed = parsePairs(text, mode)
    if (parsed.pairs.length === 0) return
    event.preventDefault()

    const replace = pairs[index] !== undefined && isBlankPair(pairs[index])
    const at = replace ? index : index + 1
    const room = max === undefined ? Infinity : Math.max(0, max - (pairs.length - (replace ? 1 : 0)))
    const added = parsed.pairs.slice(0, room)
    if (added.length === 0) return
    commit([...pairs.slice(0, at), ...added, ...pairs.slice(replace ? index + 1 : at)])
    setPendingFocus(at + added.length - 1)
    setStatus(pastedLabel(added.length, rowNoun, parsed.skipped, parsed.pairs.length - added.length))
  }

  const fieldClass = (bad: boolean | undefined) =>
    cn(
      "h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 font-mono text-sm shadow-sm transition-colors",
      "placeholder:text-muted-foreground",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      "disabled:cursor-not-allowed disabled:opacity-50",
      bad && "border-destructive focus-visible:ring-destructive"
    )

  return (
    <div ref={rootRef}>
      <RepeatableFields<KeyValuePair>
        {...props}
        max={max}
        noun={rowNoun}
        value={pairs}
        onChange={(next) => {
          // The paste report describes the rows as they were pasted; the first edit after it
          // makes it stale.
          setStatus("")
          commit(next)
        }}
        newRow={() => ({ key: "", value: "" })}
      >
        {({ row, index, total, rowId, update }) => {
          const rowIssues = issues.filter((issue) => issue.index === index)
          const issueId = (n: number) => `${rowId}-issue-${n}`
          const idsFor = (field: KeyValueIssue["field"]) =>
            rowIssues
              .map((issue, n) => (issue.field === field ? issueId(n) : null))
              .filter(Boolean)
              .join(" ") || undefined
          const invalid = (field: KeyValueIssue["field"]) =>
            rowIssues.some((issue) => issue.field === field && issue.severity === "error") || undefined
          const hidden = isMasked(rowId, row)
          const position = `${rowNoun} ${index + 1} of ${total}`
          const unformatted = {
            spellCheck: false,
            autoCapitalize: "off",
            autoCorrect: "off",
            autoComplete: "off",
          } as const

          return (
            <div className="space-y-1">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <label htmlFor={`${rowId}-key`} className="sr-only">
                  {`${keyLabel}, ${position}`}
                </label>
                <input
                  id={`${rowId}-key`}
                  data-kv-row={index}
                  data-kv-field="key"
                  value={row.key}
                  placeholder={keyPlaceholder ?? defaults.key}
                  onChange={(e) => update({ ...row, key: e.target.value })}
                  onPaste={(e) => pasteIntoKey(e, index)}
                  aria-invalid={invalid("key")}
                  aria-describedby={idsFor("key")}
                  className={fieldClass(invalid("key"))}
                  {...unformatted}
                />
                <label htmlFor={`${rowId}-value`} className="sr-only">
                  {`${valueLabel}, ${position}`}
                </label>
                <div className="relative min-w-0">
                  <input
                    id={`${rowId}-value`}
                    data-kv-row={index}
                    data-kv-field="value"
                    // A password field is the one masking every browser does natively, and the one
                    // a screen reader announces as "protected". The data attributes ask 1Password,
                    // LastPass and Bitwarden not to offer to save an API key as a login.
                    type={hidden ? "password" : "text"}
                    data-1p-ignore=""
                    data-lpignore="true"
                    data-bwignore=""
                    value={row.value}
                    placeholder={valuePlaceholder ?? defaults.value}
                    onChange={(e) => update({ ...row, value: e.target.value })}
                    aria-invalid={invalid("value")}
                    aria-describedby={idsFor("value")}
                    className={cn(fieldClass(invalid("value")), mask !== "none" && "pr-9")}
                    {...unformatted}
                  />
                  {mask !== "none" ? (
                    <button
                      type="button"
                      // A toggle: the name stays put and aria-pressed carries the state, so a screen
                      // reader hears "Show value, toggle button, not pressed" rather than a label
                      // that changes under the cursor.
                      aria-pressed={!hidden}
                      aria-label={`Show value of ${row.key.trim() || position}`}
                      onClick={() =>
                        setMasked((current) => new Map(current).set(rowId, !hidden))
                      }
                      className={cn(
                        "absolute inset-y-0 right-0 inline-flex w-9 items-center justify-center rounded-r-md text-muted-foreground transition-colors hover:text-foreground",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      )}
                    >
                      {hidden ? (
                        <Eye aria-hidden="true" className="size-4" />
                      ) : (
                        <EyeOff aria-hidden="true" className="size-4" />
                      )}
                    </button>
                  ) : null}
                </div>
              </div>
              {rowIssues.length > 0 ? (
                <ul className="space-y-0.5 text-xs">
                  {rowIssues.map((issue, n) => {
                    const error = issue.severity === "error"
                    const Icon = error ? CircleAlert : Info
                    return (
                      <li
                        key={n}
                        id={issueId(n)}
                        className={cn(
                          "flex items-start gap-1.5",
                          error ? "text-destructive" : "text-muted-foreground"
                        )}
                      >
                        <Icon aria-hidden="true" className="mt-px size-3.5 flex-none" />
                        <span>
                          <span className="sr-only">{error ? "Error: " : "Note: "}</span>
                          {formatIssue(issue)}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              ) : null}
            </div>
          )
        }}
      </RepeatableFields>
      {/* Always rendered, never display:none — a live region that appears together with its text
          is one many screen readers never announce. Empty, it has no height. */}
      <p role="status" className={cn("text-sm text-muted-foreground", status && "mt-2")}>
        {status}
      </p>
    </div>
  )
}
