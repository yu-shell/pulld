"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * The schemes the field takes when it is not told otherwise.
 *
 * **An allowlist, because a blocklist cannot be written.** Measured in Chrome 156 and Node 26 alike,
 * `new URL("java\tscript:alert(1)").protocol` is `"javascript:"`, and so is the same text with a
 * line break or a leading `\u0001` in it: the URL standard drops every tab and newline inside the
 * input and every control character around it before it reads the scheme. A check written as
 * `text.startsWith("javascript:")` passes all three, and so does one that lowercases first. Asking
 * the parsed URL which scheme it ended up with, and accepting only the ones named here, has no
 * spelling to miss.
 */
export const DEFAULT_SCHEMES: readonly string[] = ["https", "http"]

/**
 * Schemes that are never the front of a `host:port`, so a colon after one of them is a scheme.
 *
 * The list exists because **`localhost:3000` and `example.com:8080` are valid URLs, and the wrong
 * ones.** Measured in both runtimes: `new URL("localhost:3000")` does not throw — it is a URL whose
 * scheme is `localhost:` and whose path is `3000`, with an origin of `"null"`, and
 * `example.com:8080/path` is a URL whose scheme is `example.com:`, since letters, digits and dots
 * are all scheme characters. A field that tries `new URL` first and falls back to adding
 * `https://` only when it throws therefore takes both of these as written, and the allowlist then
 * refuses them for the wrong reason. Deciding "is this a scheme" before parsing, from what follows
 * the colon, is the only order that reads them as the host and port somebody typed.
 */
const KNOWN_SCHEMES = new Set([
  "http",
  "https",
  "ws",
  "wss",
  "ftp",
  "file",
  "mailto",
  "tel",
  "sms",
  "data",
  "javascript",
  "vbscript",
  "blob",
  "about",
  "urn",
  "ssh",
  "sftp",
  "git",
  "irc",
  "magnet",
  "webcal",
  "xmpp",
])

/**
 * The URL standard's special schemes that name a server: their URLs always have a host, and they
 * read a backslash as a slash. `file:` is special too, but it names a path on this machine, so it
 * is neither something to put in front of a bare host nor somewhere a backslash moves the host.
 */
const NETWORK_SCHEMES = new Set(["http", "https", "ws", "wss", "ftp"])

// --- punycode -------------------------------------------------------------------------------------

// RFC 3492's parameters for IDNA. These are constants of the encoding, not tunables.
const BASE = 36
const T_MIN = 1
const T_MAX = 26
const SKEW = 38
const DAMP = 700
const INITIAL_BIAS = 72
const INITIAL_N = 128
const MAX_INT = 0x7fffffff

function adapt(delta: number, points: number, first: boolean): number {
  let d = first ? Math.floor(delta / DAMP) : delta >> 1
  d += Math.floor(d / points)
  let k = 0
  while (d > ((BASE - T_MIN) * T_MAX) >> 1) {
    d = Math.floor(d / (BASE - T_MIN))
    k += BASE
  }
  return k + Math.floor(((BASE - T_MIN + 1) * d) / (d + SKEW))
}

function digitOf(code: number): number {
  if (code >= 48 && code <= 57) return code - 22
  if (code >= 65 && code <= 90) return code - 65
  if (code >= 97 && code <= 122) return code - 97
  return BASE
}

/**
 * Decodes the part of a label after `xn--` (RFC 3492 §6.2), or `null` when it is not punycode.
 *
 * Here because the browser only goes one way: `new URL` turns `日本.jp` into `xn--wgv71a.jp` and
 * there is no web API that turns it back. Node's `url.domainToUnicode` does, and is what this was
 * checked against; it does not exist in a browser. The seven RFC 3492 §7.1 samples it was also run
 * on decode exactly.
 *
 * **A label whose only `-` is its first character is refused**, as §6.2 says ("if more than zero
 * code points were consumed then consume one more") and as punycode.js does. Node's own decoder is
 * laxer and decodes `-2ob` to `ݏ`; that is the one place the two disagree, and refusing keeps such
 * a label shown as punycode, which is the safe side for something whose job is display.
 */
export function decodePunycode(input: string): string | null {
  const output: number[] = []
  let basic = input.lastIndexOf("-")
  if (basic < 0) basic = 0
  for (let j = 0; j < basic; j++) {
    const code = input.charCodeAt(j)
    if (code >= 0x80) return null
    output.push(code)
  }
  let n = INITIAL_N
  let bias = INITIAL_BIAS
  let i = 0
  for (let index = basic > 0 ? basic + 1 : 0; index < input.length; ) {
    const old = i
    for (let w = 1, k = BASE; ; k += BASE) {
      if (index >= input.length) return null
      const digit = digitOf(input.charCodeAt(index++))
      if (digit >= BASE || digit > Math.floor((MAX_INT - i) / w)) return null
      i += digit * w
      const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias
      if (digit < t) break
      if (w > Math.floor(MAX_INT / (BASE - t))) return null
      w *= BASE - t
    }
    const length = output.length + 1
    bias = adapt(i - old, length, old === 0)
    if (Math.floor(i / length) > MAX_INT - n) return null
    n += Math.floor(i / length)
    i %= length
    if (n > 0x10ffff) return null
    output.splice(i++, 0, n)
  }
  return String.fromCodePoint(...output)
}

/**
 * The host as a person reads it: each `xn--` label decoded, everything else left alone.
 *
 * **Decoding is not enough, because the URL parser takes `xn--` labels nobody could register.**
 * Measured in Chrome 156 and Node 26 alike, `https://xn--mi7ciaupa.com` parses, and that label is
 * the punycode of `ａｐｐｌｅ` in fullwidth letters. A decoder that only decodes would show
 * `ａｐｐｌｅ.com` — apple.com to the eye — for a name no registry can issue, since IDNA maps
 * fullwidth letters to ASCII before encoding and so never produces that label. Over 20,000 random
 * `xn--` labels, 2,751 decoded to something Node's `url.domainToUnicode` refuses to show.
 *
 * So the decoded label is read back through the runtime's own URL parser — which carries the IDNA
 * mapping and validity tables this file does not — and is shown only if it comes back as the same
 * label. A mapped character (fullwidth, uppercase, a compatibility form), a disallowed one, plain
 * ASCII that did not need encoding, or an empty decoding all come back different, and the label
 * stays as punycode, which is what browsers show for these too. After this, 8,142 real
 * international names agree with `url.domainToUnicode` everywhere, and of the 20,000 random labels
 * the 148 still apart are all the leading `-` that `decodePunycode` refuses on purpose.
 */
export function domainToUnicode(hostname: string): string {
  if (hostname.startsWith("[")) return hostname
  return hostname
    .split(".")
    .map((label) => {
      if (!/^xn--/i.test(label)) return label
      const decoded = decodePunycode(label.slice(4))
      if (!decoded) return label
      let back: string
      try {
        back = new URL(`http://${decoded}/`).hostname
      } catch {
        return label
      }
      return back === label.toLowerCase() ? decoded : label
    })
    .join(".")
}

/**
 * Cyrillic letters that are drawn the same as a Latin one in most fonts, lowercase only because a
 * host has been lowercased by the time anything reads it.
 */
const CYRILLIC_LOOKALIKES = new Set("асԁеһіјӏорԛѕԝху")

/**
 * Why a label is built to look like a different one, or `null` when it is not.
 *
 * Two shapes, both of which got past the eye in real phishing: a label that mixes Latin letters with
 * Cyrillic or Greek ones (`аpple`, whose first letter is Cyrillic — measured, it is
 * `xn--pple-43d` underneath), and a label written entirely in the Cyrillic letters that copy Latin
 * ones (`аррӏе`, which is `xn--80ak6aa92e`) under a Latin top-level domain. Japanese, Chinese and
 * Korean labels legitimately mix scripts — kanji with kana, kana with Latin — and are not touched;
 * only the pairs that make lookalikes are.
 */
export function lookalikeReason(label: string, tld: string): string | null {
  const latin = /\p{Script=Latin}/u.test(label)
  const cyrillic = /\p{Script=Cyrillic}/u.test(label)
  const greek = /\p{Script=Greek}/u.test(label)
  if (latin && (cyrillic || greek)) {
    return `mixes Latin letters with ${cyrillic ? "Cyrillic" : "Greek"} ones`
  }
  if (cyrillic && !/\p{Script=Cyrillic}/u.test(tld)) {
    const letters = Array.from(label).filter((c) => /\p{L}/u.test(c))
    if (letters.length > 0 && letters.every((c) => CYRILLIC_LOOKALIKES.has(c))) {
      return "is spelled entirely in Cyrillic letters that copy Latin ones"
    }
  }
  return null
}

// --- reading the box ------------------------------------------------------------------------------

export type UrlIssueCode =
  | "not-a-url"
  | "scheme-required"
  | "scheme-not-accepted"
  | "credentials"
  | "bad-host"
  | "leading-zero"
  | "not-an-origin"
  | "lookalike"
  | "backslash"
  | "host-rewritten"
  | "trailing-dot"

export interface UrlIssue {
  code: UrlIssueCode
  /** `error` means nothing is posted. `warning` means the value stands and is flagged. */
  level: "error" | "warning"
  message: string
}

export interface UrlParts {
  /** The whole URL as the standard serialises it. */
  href: string
  /** Scheme, host and port: `"null"` for a URL that has none, such as `mailto:`. */
  origin: string
  /** Lowercase, without the colon. */
  scheme: string
  /** The host as DNS and every server see it — punycode for an international name. */
  hostname: string
  /** The same host as a person reads it. Equal to `hostname` unless it has `xn--` labels. */
  displayHostname: string
  /** Whether the box carried no scheme and `defaultScheme` was put in front of it. */
  schemeAssumed: boolean
}

export interface UrlParse {
  /** The URL, or `null` for an empty box or text the field will not stand behind. */
  url: UrlParts | null
  /** What the field posts: `href`, or `origin` when it takes origins. `""` when nothing. */
  value: string
  issue: UrlIssue | null
  /** Things true about a readable value that the reader would not see in it. */
  notes: string[]
  /** Unambiguous text a control can put in the box, when the field will not do it unasked. */
  suggestion: string | null
}

export interface UrlParseOptions {
  /** The schemes to accept, lowercase and without the colon. Defaults to `DEFAULT_SCHEMES`. */
  schemes?: readonly string[]
  /**
   * The scheme put in front of text that has none, such as `example.com`. Unset, it is `https`
   * when that is accepted. `null` refuses such text instead, and so does a scheme not in `schemes`.
   */
  defaultScheme?: string | null
  /** `"url"` takes any URL; `"origin"` takes scheme, host and port only, as CORS and CSP use them. */
  kind?: "url" | "origin"
  /** Whether `user:password@` is allowed in front of the host. Off by default. */
  allowCredentials?: boolean
}

const EMPTY: UrlParse = { url: null, value: "", issue: null, notes: [], suggestion: null }

const fail = (code: UrlIssueCode, message: string, suggestion: string | null = null): UrlParse => ({
  ...EMPTY,
  issue: { code, level: "error", message },
  suggestion,
})

/** "https and http", for messages. */
function listSchemes(schemes: readonly string[]): string {
  if (schemes.length <= 1) return schemes.join("")
  return `${schemes.slice(0, -1).join(", ")} and ${schemes[schemes.length - 1]}`
}

/**
 * Host and port as they were typed: what lies between `scheme://` and the first `/`, `?`, `#` or
 * `\`, with any `user@` in front taken off.
 */
function typedAuthorityOf(prepared: string): string {
  const lead = /^[a-z][a-z0-9+.-]*:[\\/]*/i.exec(prepared)
  let rest = lead ? prepared.slice(lead[0].length) : prepared
  const end = rest.search(/[/?#\\]/)
  if (end >= 0) rest = rest.slice(0, end)
  const at = rest.lastIndexOf("@")
  return at >= 0 ? rest.slice(at + 1) : rest
}

/** The host as it was typed, before the parser rewrote it. */
function typedHostOf(prepared: string): string {
  const authority = typedAuthorityOf(prepared)
  if (authority.startsWith("[")) return authority.slice(0, authority.indexOf("]") + 1)
  const colon = authority.lastIndexOf(":")
  return colon >= 0 ? authority.slice(0, colon) : authority
}

/** `localhost`, a name under `.localhost`, an IP address, or an explicit port 80. */
function isLocalOrLiteral(url: URL): boolean {
  const host = url.hostname
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.startsWith("[") ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
    url.port === "80"
  )
}

/**
 * The scheme put in front of text that has none. Left unset, it is `https` when that is accepted
 * and otherwise the first accepted scheme that has hosts; set, it must be one of `schemes`.
 */
function fallbackScheme(wanted: string | null | undefined, schemes: readonly string[]): string | null {
  if (wanted === null) return null
  if (wanted !== undefined) return schemes.includes(wanted.toLowerCase()) ? wanted.toLowerCase() : null
  if (schemes.includes("https")) return "https"
  return schemes.find((s) => NETWORK_SCHEMES.has(s)) ?? null
}

/**
 * The decimal reading of a dotted-number host with a leading zero in it, or `null` when the host is
 * not one. One to four parts, because the short forms (`010.1`) are IPv4 to a browser too.
 */
function decimalReading(host: string): string | null {
  const parts = host.split(".")
  if (parts.length > 4 || !parts.every((p) => /^\d+$/.test(p))) return null
  if (!parts.some((p) => /^0\d/.test(p))) return null
  return parts.map((p) => String(Number(p))).join(".")
}

/**
 * The same text with its host replaced by the decimal reading, read back through `parseUrlText` so
 * the repair gets the scheme and canonical form a typed one would — or `null` when the decimal
 * reading is no address either (`0300.0.0.1` is `300.0.0.1`).
 */
function withDecimalHost(
  cleaned: string,
  typed: string,
  decimal: string,
  options: UrlParseOptions
): UrlParse | null {
  const read = parseUrlText(cleaned.replace(typed, decimal), options)
  return read.url ? read : null
}

/**
 * Reads the box as a URL, and says what it had to assume.
 *
 * **The order is the substance.** The control characters the standard drops are dropped first, so
 * the scheme is read from the same text the browser reads it from. Whether there is a scheme at all
 * is decided next, before `new URL` sees anything, for the reason `KNOWN_SCHEMES` gives. Only then
 * is the text parsed, and every later check — the allowlist, the credentials, the host — asks the
 * parsed URL rather than the text, because the text is one of many spellings of it.
 *
 * **Empty and unreadable are kept apart**, as everywhere in this registry: a blank webhook field is
 * "no webhook", not an error, and a field that cannot tell the two apart nags somebody who has not
 * typed yet.
 */
export function parseUrlText(text: string, options: UrlParseOptions = {}): UrlParse {
  const { kind = "url", allowCredentials = false } = options
  const schemes = (options.schemes ?? DEFAULT_SCHEMES).map((s) => s.toLowerCase())
  const fallback = fallbackScheme(options.defaultScheme, schemes)

  // `trim` takes the Unicode spaces a paste brings along (a no-break space at the end makes
  // `new URL` throw, measured); the two replaces are the standard's own first steps.
  const trimmed = text.trim()
  const cleaned = trimmed.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, "").replace(/[\t\n\r]/g, "")
  if (cleaned === "") return EMPTY

  const notes: string[] = []
  if (/[\t\n\r]/.test(trimmed)) {
    notes.push("Tabs and line breaks inside a URL are dropped by every browser, so they have been.")
  }

  // --- is there a scheme? ---
  const head = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(cleaned)
  const named = head ? head[1].toLowerCase() : null
  const hostAndPort =
    head !== null &&
    !KNOWN_SCHEMES.has(named as string) &&
    !schemes.includes(named as string) &&
    /^\d*(?:[/?#\\]|$)/.test(cleaned.slice(head[0].length))
  const schemeless = cleaned.startsWith("//") || head === null || hostAndPort

  let prepared = cleaned
  if (schemeless) {
    // `http//example.com`, with the colon missing, parses — as the host `http` with a path of
    // `//example.com`. It is a typo of one character with a confident wrong reading.
    const missing = /^(https?|wss?|ftp)\/\//i.exec(cleaned)
    if (missing) {
      const fixed = `${missing[1]}:${cleaned.slice(missing[1].length)}`
      return fail("not-a-url", `The colon after "${missing[1]}" is missing.`, fixed)
    }
    const body = cleaned.startsWith("//") ? cleaned : `//${cleaned}`
    if (!fallback) {
      return fail(
        "scheme-required",
        `Start it with ${schemes[0]}:// — this field does not guess the scheme.`,
        `${schemes[0]}:${body}`
      )
    }
    prepared = `${fallback}:${body}`
  }

  let parsed: URL
  try {
    parsed = new URL(prepared)
    // **`https` is the right guess for a name on the internet and the wrong one for a machine on
    // this desk.** `localhost:3000` is a dev server, `192.168.0.1` is a router's admin page, and
    // `:80` is http's own port; almost no certificate is issued for any of them, so the https
    // reading of each fails to connect. Chrome's HTTPS upgrade leaves the same hosts alone.
    if (schemeless && fallback === "https" && schemes.includes("http") && isLocalOrLiteral(parsed)) {
      prepared = `http:${prepared.slice("https:".length)}`
      parsed = new URL(prepared)
    }
  } catch {
    if (/^[a-z][a-z0-9+.-]*:\/*$/i.test(prepared)) {
      return fail("not-a-url", "There is a scheme here but no host after it.")
    }
    // Measured in both runtimes, `http://09.0.0.1` is not a URL at all: the leading zero makes the
    // part octal and 9 is not an octal digit. `0400.0.0.1` fails the same way for a different
    // reason — octal 400 is 256. Saying only "not a URL" hides the one character at fault.
    const typed = typedHostOf(prepared)
    const decimal = decimalReading(typed)
    if (decimal !== null) {
      const why = /(?:^|\.)0\d*[89]/.test(typed)
        ? "and 8 and 9 are not octal digits"
        : "and read that way one part is over 255"
      return fail(
        "leading-zero",
        `A leading zero makes a number octal, ${why}, so browsers refuse "${typed}" outright.` +
          ` Write the address without it.`,
        withDecimalHost(cleaned, typed, decimal, options)?.value ?? null
      )
    }
    const port = /:(\d+)$/.exec(typedAuthorityOf(prepared))
    if (port && Number(port[1]) > 65535) {
      return fail("not-a-url", `Ports run from 0 to 65535, and this one is ${port[1]}.`)
    }
    if (/\s/.test(cleaned)) {
      return fail("not-a-url", "There is a space in the host, which no address can have.")
    }
    return fail("not-a-url", `"${cleaned}" is not a URL.`)
  }

  const scheme = parsed.protocol.slice(0, -1)
  const assumed = schemeless

  // --- the allowlist, asked of the parsed URL ---
  if (!schemes.includes(scheme)) {
    const takes = `This field takes ${listSchemes(schemes)} URLs`
    if (scheme === "javascript" || scheme === "vbscript") {
      const hidden = !cleaned.toLowerCase().startsWith(`${scheme}:`) || cleaned !== trimmed
      return fail(
        "scheme-not-accepted",
        `${hidden ? "Once the characters browsers drop are dropped, this is" : "This is"} a` +
          ` ${scheme}: URL, which runs script in whatever page follows it rather than pointing` +
          ` anywhere. ${takes}.`
      )
    }
    if (scheme === "data") {
      return fail(
        "scheme-not-accepted",
        `A data: URL carries its own content instead of pointing anywhere. ${takes}.`
      )
    }
    // `a.com:abc` lands here: a dot cannot start a scheme anybody uses, so the reading worth naming
    // is the host whose port is not a number.
    if (scheme.includes(".")) {
      return fail(
        "scheme-not-accepted",
        `This reads as a URL whose scheme is "${scheme}:". If ${scheme} is the host, what follows` +
          ` the colon has to be a port number.`
      )
    }
    return fail("scheme-not-accepted", `${takes}, and this is a ${scheme}: URL.`)
  }

  const hostname = parsed.hostname
  const displayHostname = domainToUnicode(hostname)
  const host = displayHostname + (parsed.port ? `:${parsed.port}` : "")

  // --- user:password@ ---
  // An origin has no place for a login, so `allowCredentials` does not reach origins.
  if ((parsed.username || parsed.password) && (!allowCredentials || kind === "origin")) {
    const user = decodeURIComponent(parsed.username)
    const bare = parsed.pathname === "/" && !parsed.search && !parsed.hash && !parsed.password
    if (assumed && bare && user) {
      return fail("credentials", `"${cleaned}" is an email address, not a web address.`)
    }
    const stripped = new URL(parsed.href)
    stripped.username = ""
    stripped.password = ""
    const suggestion = kind === "origin" ? stripped.origin : stripped.href
    // **The host is the part after the last @.** Measured: `new URL("http://evil.com@good.com")`
    // goes to good.com with `evil.com` as the user name. A name in front that looks like a host is
    // the whole trick, so the message names which one is the host rather than calling it a login.
    if (user.includes(".")) {
      return fail(
        "credentials",
        `This goes to ${host}. "${user}" in front of the @ is a user name, not where it goes.`,
        suggestion
      )
    }
    return fail(
      "credentials",
      `This URL carries a ${parsed.password ? "user name and password" : "user name"} for` +
        ` ${host}, which would be stored and logged wherever the URL is.`,
      suggestion
    )
  }

  // --- the host ---
  const typedHost = typedHostOf(prepared)
  const ipv4 = /^\d+\.\d+\.\d+\.\d+$/.test(hostname)
  const ipv6 = hostname.startsWith("[")
  let warning: UrlIssue | null = null
  let warningSuggestion: string | null = null

  if (hostname !== "" && !ipv4 && !ipv6) {
    const bareName = hostname.endsWith(".") ? hostname.slice(0, -1) : hostname
    const labels = bareName.split(".")
    if (labels.some((l) => l === "")) {
      return fail("bad-host", `"${displayHostname}" has two dots in a row, and no name has an empty part.`)
    }
    // **Not pedantry: the two runtimes do not agree on how to write these.** Measured, `*.example.com`
    // comes back from `new URL` as `%2A.example.com` in Chrome 156 and as `*.example.com` in Node
    // 26, so the canonical text the field shows is not the one the server computes. Any character
    // a domain name cannot have is where that happens, and no DNS name has one.
    const odd = labels.find((l) => !/^[a-z0-9_-]+$/.test(l))
    if (odd !== undefined) {
      const shown = (() => {
        try {
          return decodeURIComponent(odd)
        } catch {
          return odd
        }
      })()
      if (shown.includes("*")) {
        return fail(
          "bad-host",
          `"${shown}" is a pattern, not a host. This field takes one address, and a * is not a character any host name has.`
        )
      }
      return fail("bad-host", `"${shown}" has a character no domain name can contain.`)
    }
    const long = labels.find((l) => l.length > 63)
    if (long !== undefined) {
      return fail("bad-host", `One part of the host is ${long.length} characters long; DNS allows 63.`)
    }
    if (bareName.length > 253) {
      return fail("bad-host", `The host is ${bareName.length} characters long; DNS allows 253.`)
    }
    // A word typed with no scheme and no port is a word: `https://foo/` is a valid URL, and nobody
    // who typed `foo` meant it. Writing the scheme out (or a port) says it is a machine on the
    // network, which is the one reading that makes a single-label host deliberate.
    if (assumed && labels.length === 1 && bareName !== "localhost" && !parsed.port) {
      return fail(
        "not-a-url",
        `"${bareName}" on its own is not a public host name — one looks like example.com. If it is a` +
          ` machine on your network, write the scheme out.`,
        kind === "origin" ? parsed.origin : parsed.href
      )
    }

    const tld = domainToUnicode(labels[labels.length - 1])
    for (const label of domainToUnicode(bareName).split(".")) {
      const reason = lookalikeReason(label, tld)
      if (reason && !warning) {
        warning = {
          code: "lookalike",
          level: "warning",
          message:
            `"${label}" ${reason}, which is how lookalike domains are built. Underneath it is` +
            ` ${hostname}, and it is not the domain it resembles.`,
        }
      }
    }
    if (displayHostname !== hostname) {
      notes.push(`Sent as ${hostname}, the form DNS and servers see; it reads as ${displayHostname}.`)
    }
    const typed = typedHost.toLowerCase()
    if (typed !== hostname && typed.normalize("NFC") !== displayHostname) {
      notes.push(`The host "${typedHost}" is read as ${displayHostname}.`)
    }
    if (hostname.endsWith(".") && !warning) {
      const plain = new URL(parsed.href)
      plain.hostname = bareName
      warning = {
        code: "trailing-dot",
        level: "warning",
        message:
          `The dot at the end reaches the same server, but browsers treat ${parsed.origin} and` +
          ` ${plain.origin} as different origins, so cookies and CORS rules written for one miss the other.`,
      }
      warningSuggestion = kind === "origin" ? plain.origin : plain.href
    }
  }

  if (ipv6 && typedHost.toLowerCase() !== hostname) {
    notes.push(`The host "${typedHost}" is read as ${hostname}.`)
  }

  if (ipv4 && typedHost !== hostname) {
    // **A leading zero makes a part octal, and then the two readings are different hosts.** Measured
    // in both runtimes: `http://010.0.0.1` goes to 8.0.0.1, and so does the short form `010.1`.
    // Somebody who typed it meant 10.0.0.1, and a tool that strips the zero goes there instead, so
    // this is refused rather than flagged.
    const decimal = decimalReading(typedHost)
    if (decimal !== null) {
      const meant = withDecimalHost(cleaned, typedHost, decimal, options)
      return fail(
        "leading-zero",
        `A leading zero makes a number octal, so every browser takes "${typedHost}" to ${hostname}` +
          `${meant ? `, not ${meant.url?.hostname}` : ""}. Write the address you mean without it.`,
        meant ? meant.value : null
      )
    }
    if (!warning) {
      warning = {
        code: "host-rewritten",
        level: "warning",
        message: `Browsers read the host "${typedHost}" as ${hostname}. Other tools may not, so write it out.`,
      }
    }
  }

  // **A backslash is a slash to a browser and not to everybody else.** Measured in both runtimes,
  // `https://good.com\@evil.com` goes to good.com with a path of `/@evil.com`. A parser that does not
  // share that rule reads the @ as the end of a user name and goes to evil.com, which is how a check
  // done in one language and a request made in another end up disagreeing about the host.
  if (NETWORK_SCHEMES.has(scheme) && cleaned.includes("\\") && !warning) {
    warning = {
      code: "backslash",
      level: "warning",
      message:
        `Browsers read a backslash here as a slash, so this goes to ${host}. Other URL parsers do` +
        ` not, and some of them read a different host out of the same text.`,
    }
  }

  // --- origins ---
  let value = parsed.href
  if (kind === "origin") {
    if (parsed.origin === "null") {
      return fail("not-an-origin", `A ${scheme}: URL has no origin, so it cannot be one.`)
    }
    const rest = parsed.href.slice(parsed.origin.length)
    if (rest !== "/") {
      // The parser puts a `/` in front of a bare `?` or `#`; the reader did not type it.
      const extra = parsed.pathname === "/" ? rest.slice(1) : rest
      return fail(
        "not-an-origin",
        `An origin is the scheme, host and port only, so "${extra}" cannot be part of it.`,
        parsed.origin
      )
    }
    if (cleaned.endsWith("/")) {
      notes.push(
        `An Origin header never ends in a slash, so "${cleaned}" written into an allowlist would match no request.`
      )
    }
    value = parsed.origin
  }

  if (assumed) notes.unshift(`No scheme was given, so ${scheme}:// is assumed.`)

  const url: UrlParts = {
    href: parsed.href,
    origin: parsed.origin,
    scheme,
    hostname,
    displayHostname,
    schemeAssumed: assumed,
  }
  return {
    url,
    value,
    issue: warning,
    notes,
    suggestion: warning ? (warningSuggestion ?? null) : null,
  }
}

/**
 * Whether two strings are the same URL, as the field would post them.
 *
 * **The strings are not the identity, and the rewrites go in every direction.** Measured:
 * `new URL("http://a.com").href` is `"http://a.com/"` — a slash appears — while `http://a.com:80/x`
 * loses its port and `HTTP://A.COM/B` lowercases the scheme and host but keeps the path's capital.
 * An allowlist deduplicated on the text it was typed in misses every one of those. Comparing what the
 * field posts catches all of them, and keeps apart what is genuinely different: `/x` and `/x/` are
 * two resources, and neither is rewritten into the other.
 */
export function sameUrl(a: string, b: string, options: UrlParseOptions = {}): boolean {
  const x = parseUrlText(a, options)
  const y = parseUrlText(b, options)
  return x.url !== null && y.url !== null && x.value === y.value
}

// --- the field ------------------------------------------------------------------------------------

export interface UrlValue extends UrlParts {
  /** What the field posts: `href`, or `origin` when it takes origins. */
  value: string
}

export interface UrlInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "value" | "defaultValue" | "onChange" | "type"
  > {
  value?: string
  defaultValue?: string
  /** Called with a URL the field stands behind, or `null` while it does not. */
  onValueChange?: (value: UrlValue | null) => void
  schemes?: readonly string[]
  defaultScheme?: string | null
  kind?: "url" | "origin"
  allowCredentials?: boolean
  label?: string
  /** Posts the canonical URL (or origin) — and posts nothing while the box holds none. */
  name?: string
}

/**
 * One box for a URL somebody types or pastes, which the field reads the way a browser will.
 *
 * What it is for: a webhook endpoint, an OAuth redirect URI, a feed to subscribe to, an image or
 * avatar address, a link in a profile or a CMS, a site to monitor or crawl, and — with
 * `kind="origin"` — the allowed origins of a CORS or CSP configuration.
 *
 * What it does that `<input type="url">` does not: it takes `example.com`, which is what people type
 * and which `type="url"` refuses; it refuses `localhost:3000` and `javascript:alert(1)`, which
 * `type="url"` accepts (both measured in Chrome 156); it says which part of `evil.com@good.com` is
 * the host; it shows the punycode a name is really sent as; and it posts the canonical text, so the
 * duplicate check on the other end is comparing like with like.
 *
 * Within pulld, `slug-input` builds one segment of a URL path, `copy-field` shows a URL to copy,
 * `share-button` sends the page somebody is on, and `ip-input` reads a bare address; this takes a
 * whole URL from outside.
 */
export function UrlInput({
  value,
  defaultValue = "",
  onValueChange,
  schemes = DEFAULT_SCHEMES,
  defaultScheme,
  kind = "url",
  allowCredentials = false,
  label,
  name,
  className,
  disabled,
  placeholder,
  ...rest
}: UrlInputProps) {
  const isControlled = value !== undefined
  const reactId = React.useId()
  const [text, setText] = React.useState(isControlled ? (value as string) : defaultValue)
  const shownLabel = label ?? (kind === "origin" ? "Origin" : "URL")

  // An outside value is written into the box only when it is a different string from the one on
  // screen, so a parent echoing the same text back cannot interrupt typing.
  const lastPushed = React.useRef<string>(isControlled ? (value as string) : defaultValue)
  React.useEffect(() => {
    if (!isControlled) return
    if (value === lastPushed.current) return
    lastPushed.current = value as string
    setText(value as string)
  }, [isControlled, value])

  const parsed = parseUrlText(text, { schemes, defaultScheme, kind, allowCredentials })
  const result: UrlValue | null = parsed.url ? { ...parsed.url, value: parsed.value } : null

  // The parent hears about a URL, not about a keystroke: the posted text is the identity, so
  // `example.com` and `https://example.com/` are one value and the second is not a change.
  const lastEmitted = React.useRef<string>("\u0000")
  React.useEffect(() => {
    const key = result ? result.value : "\u0001"
    if (key === lastEmitted.current) return
    lastEmitted.current = key
    onValueChange?.(result)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result?.value])

  const bad = parsed.issue?.level === "error"
  const statusId = `${reactId}-status`
  const noteId = `${reactId}-note`
  const normalised = result && result.value !== text.trim() ? result.value : null
  // The two never coincide: an error has no canonical form, and the one warning with a repair
  // (the trailing dot) repairs it to something other than the text it posts.
  const suggestion = parsed.suggestion

  const apply = (next: string) => {
    lastPushed.current = next
    setText(next)
  }

  const rewrite = (next: string, hint: string) => (
    <button
      type="button"
      onClick={() => apply(next)}
      disabled={disabled}
      // A long URL is cut short on screen, so the whole of it is a hover away.
      title={next}
      className={cn(
        "h-9 min-w-0 max-w-full shrink truncate rounded-md border border-input px-3 font-mono text-xs transition-colors",
        "hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        "disabled:cursor-not-allowed disabled:opacity-50"
      )}
    >
      {next}
      <span className="sr-only"> — {hint}</span>
    </button>
  )

  return (
    <div role="group" aria-label={shownLabel} className={cn("flex w-full flex-col gap-2", className)}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-[12rem] flex-1 flex-col gap-1">
          <label htmlFor={reactId} className="text-xs font-medium text-muted-foreground">
            {shownLabel}
            <span className="sr-only">
              {kind === "origin"
                ? `, an origin: the scheme, host and port, with no path`
                : `, a web address`}
            </span>
          </label>
          <input
            id={reactId}
            // **`type="text"`, with the URL keyboard asked for separately.** Measured in Chrome 156,
            // `type="url"` marks `example.com` as a type mismatch — the browser then blocks the
            // whole form with its own bubble — while it passes `localhost:3000` and
            // `javascript:alert(1)`. It is wrong in both directions this field exists for.
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            disabled={disabled}
            value={text}
            aria-invalid={bad || undefined}
            aria-describedby={`${statusId} ${noteId}`}
            placeholder={
              placeholder ?? (kind === "origin" ? "https://app.example.com" : "https://example.com")
            }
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
        {suggestion ? rewrite(suggestion, "put this in the box instead") : null}
        {normalised ? rewrite(normalised, "the form this field posts") : null}
      </div>

      {/* One polite status line for the group: two live regions race each other and a screen
          reader ends up announcing neither. */}
      <p
        id={statusId}
        role="status"
        aria-live="polite"
        className={cn("break-all text-xs", bad ? "text-destructive" : "text-muted-foreground")}
      >
        {parsed.issue
          ? parsed.issue.message
          : result
            ? result.value
            : kind === "origin"
              ? "An origin, such as https://app.example.com."
              : "A web address, such as https://example.com/hooks."}
      </p>
      {parsed.notes.length > 0 ? (
        <p id={noteId} className="break-all text-xs text-muted-foreground">
          {parsed.notes.join(" ")}
        </p>
      ) : (
        <p id={noteId} className="sr-only" />
      )}

      {name ? (
        <input type="hidden" name={name} value={result ? result.value : ""} disabled={!result} />
      ) : null}
    </div>
  )
}
