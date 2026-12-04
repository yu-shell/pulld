"use client"

import * as React from "react"

import { cn } from "@/lib/utils"
import { domainToUnicode, lookalikeReason } from "@/registry/ui/url-input"

/**
 * Domains whose spelling mistakes are worth a "did you mean": the mailbox providers most sign-up
 * forms see, and the Japanese carrier domains. Only names of eight characters or more are matched
 * against (see `suggestDomain`), so the short ones here are listed to be recognised, not corrected
 * towards: `mail.com` is one edit away from `gmail.com` and is a real provider.
 */
export const COMMON_DOMAINS: readonly string[] = [
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.jp",
  "yahoo.co.uk",
  "hotmail.com",
  "hotmail.co.uk",
  "hotmail.co.jp",
  "outlook.com",
  "outlook.jp",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "mail.com",
  "gmx.com",
  "gmx.de",
  "proton.me",
  "protonmail.com",
  "yandex.ru",
  "mail.ru",
  "qq.com",
  "163.com",
  "naver.com",
  "docomo.ne.jp",
  "ezweb.ne.jp",
  "au.com",
  "softbank.ne.jp",
  "i.softbank.jp",
]

/**
 * Carrier domains that issued addresses with `..` in them or a `.` right before the `@`.
 *
 * Those break RFC 5322's dot-atom, and a strict check refuses them — but they are real mailboxes.
 * NTT docomo's own support page lists both shapes as addresses it used to allow and that people
 * still hold, and the same era of au (`ezweb.ne.jp`) addresses has them too. A field that calls
 * them invalid locks those people out of the sign-up form, so on these domains the two shapes are
 * a warning rather than an error.
 */
const CARRIER_DOMAINS = new Set(["docomo.ne.jp", "ezweb.ne.jp"])

/** RFC 5322 `atext`: what a local part may hold, outside quotes, besides dots. */
const ATEXT = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]$/

/** `.con`, `.cmo` and their kin: endings no registry has delegated, all one slip from `.com`. */
const COM_SLIPS = /\.(?:con|cmo|ocm|comm|coom|vom|xom|cpm)$/

// --- small readings ------------------------------------------------------------------------------

/**
 * The text cut at its **last** `@` into the part before and the part after, or `null` when there is
 * no `@` at all.
 *
 * The last, because the domain can never hold an `@` and the part before it can. Measured:
 * `'"a@b"@example.com'` is a legal address, and `split("@")` gives three pieces, `indexOf("@")` is
 * 2 and `lastIndexOf("@")` is 5 — only counting from the end finds the domain.
 */
export function splitAddress(text: string): { local: string; domain: string } | null {
  const at = text.lastIndexOf("@")
  if (at < 0) return null
  return { local: text.slice(0, at), domain: text.slice(at + 1) }
}

/** Optimal string alignment distance: insertions, deletions, substitutions and swapped neighbours. */
function editDistance(a: string, b: string): number {
  const rows: number[][] = []
  for (let i = 0; i <= a.length; i++) {
    rows.push([i])
    for (let j = 1; j <= b.length; j++) {
      if (i === 0) {
        rows[0].push(j)
        continue
      }
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let best = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, rows[i - 2][j - 2] + 1)
      }
      rows[i].push(best)
    }
  }
  return rows[a.length][b.length]
}

/**
 * The domain somebody probably meant, or `null` when there is no confident guess.
 *
 * A guess is made only when the domain is not itself one of `known`, is exactly one edit (or one
 * swapped pair of letters) away from a known name of eight characters or more, and is that close to
 * only one of them — `gmial.com`, `gmail.con`, `hotmial.com`, `docomo.ne.jo`. Shorter names are left
 * alone because one edit from `aol.com` or `qq.com` is mostly somebody else's real domain. Failing
 * that, a `.con` / `.cmo` / `.ocm` ending — no registry has those — gets `.com`.
 */
export function suggestDomain(domain: string, known: readonly string[] = COMMON_DOMAINS): string | null {
  const d = domain.toLowerCase()
  if (known.includes(d)) return null
  const near = known.filter((k) => k.length >= 8 && Math.abs(k.length - d.length) <= 1 && editDistance(d, k) === 1)
  if (near.length === 1) return near[0]
  if (near.length === 0 && COM_SLIPS.test(d)) return d.replace(COM_SLIPS, ".com")
  return null
}

/** Fullwidth ASCII (`ｔａｒｏ＠ｅｘａｍｐｌｅ．ｃｏｍ`) and the ideographic space, as a Japanese IME types them. */
const FULLWIDTH = /[！-～　]/

function toHalfwidth(text: string): string {
  return text
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/　/g, " ")
}

const utf8Length = (text: string) => new TextEncoder().encode(text).length

// --- reading the box ------------------------------------------------------------------------------

export type EmailIssueCode =
  | "missing-at"
  | "fullwidth"
  | "display-name"
  | "mailto"
  | "several"
  | "space"
  | "empty-local"
  | "empty-domain"
  | "local-dots"
  | "local-character"
  | "international-refused"
  | "too-long"
  | "bad-domain"
  | "no-dot"
  | "address-literal"
  | "trailing-dot"
  | "carrier-dots"
  | "quoted"
  | "international"
  | "lookalike"
  | "typo"

export interface EmailIssue {
  code: EmailIssueCode
  /** `error` means nothing is posted. `warning` means the address stands and is flagged. */
  level: "error" | "warning"
  message: string
}

export interface EmailParts {
  /** What is sent and stored: the local part as typed (composed to NFC), `@`, the ASCII domain. */
  address: string
  /** The part before the `@`, case kept: whether `Taro` and `taro` are one mailbox is the receiver's call. */
  local: string
  /** Lowercase, and punycode for an international name — the form DNS and mail servers see. */
  domain: string
  /** The domain as a person reads it. Equal to `domain` unless it has `xn--` labels. */
  displayDomain: string
  /** `local@displayDomain`, for showing back. */
  display: string
}

export interface EmailParse {
  /** The address, or `null` for an empty box or text the field will not stand behind. */
  email: EmailParts | null
  /** What the field posts: `email.address`, or `""`. */
  value: string
  issue: EmailIssue | null
  /** Things true about a readable value that the reader would not see in it. */
  notes: string[]
  /** Text a control can put in the box, when the field will not do it unasked. */
  suggestion: string | null
}

export interface EmailParseOptions {
  /**
   * Whether a local part outside ASCII (`用户@example.com`) is taken, as a warning. On by default,
   * since such addresses exist (RFC 6531); turn it off when the service that sends the mail cannot
   * deliver to them, and they are refused instead.
   */
  international?: boolean
  /** Domains to recognise and correct spelling towards, or `false` for no typo suggestions. */
  knownDomains?: readonly string[] | false
}

const EMPTY: EmailParse = { email: null, value: "", issue: null, notes: [], suggestion: null }

const fail = (code: EmailIssueCode, message: string, suggestion: string | null = null): EmailParse => ({
  ...EMPTY,
  issue: { code, level: "error", message },
  suggestion,
})

/** A repair is offered only when it is itself an address the field would post. */
const repairOf = (text: string, options: EmailParseOptions): string | null => {
  const read = parseEmailText(text, options)
  return read.email ? read.value : null
}

/** Why the domain is not one mail can be sent to, or the domain's two spellings. */
function readDomain(
  typed: string
): { ok: true; ascii: string; display: string } | { ok: false; code: EmailIssueCode; message: string } {
  if (typed === "") return { ok: false, code: "empty-domain", message: "There is nothing after the @." }
  if (typed.startsWith("[")) {
    return {
      ok: false,
      code: "address-literal",
      message: "An address with a bracketed IP after the @ is legal on paper, and no mail provider accepts one.",
    }
  }
  if (/\s/.test(typed)) return { ok: false, code: "space", message: "There is a space after the @, which no domain can have." }
  // Characters the URL parser would read as the end of a host or decode on the way through.
  const odd = /[/?#:\\@%[\]<>,;"()]/.exec(typed)
  if (odd) return { ok: false, code: "bad-domain", message: `A domain cannot contain "${odd[0]}".` }
  let ascii: string
  try {
    // The runtime's own URL parser carries the IDNA tables: it turns `日本.jp` into `xn--wgv71a.jp`
    // and lowercases, and it refuses what IDNA refuses.
    ascii = new URL(`http://${typed}/`).hostname
  } catch {
    return { ok: false, code: "bad-domain", message: `"${typed}" is not a domain.` }
  }
  // Measured: `new URL("http://123/").hostname` is `0.0.0.123` — a bare number is an IPv4 address
  // to the parser, and `1.2.3.4` stays one. Neither is a mail domain.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ascii)) {
    return { ok: false, code: "address-literal", message: `"${typed}" is a numeric address, not a domain.` }
  }
  if (ascii.endsWith(".")) {
    return { ok: false, code: "trailing-dot", message: "The address ends in a dot — most likely the end of the sentence it was copied from." }
  }
  const labels = ascii.split(".")
  if (labels.some((l) => l === "")) {
    return { ok: false, code: "bad-domain", message: `"${typed}" has two dots in a row, and no domain has an empty part.` }
  }
  // Letters, digits and inner hyphens: the host names mail is routed to (RFC 5321). The URL parser
  // is laxer and passes `b_c.com` and `-b.com`; Chrome's own `type="email"` refuses both (measured).
  const bad = labels.find((l) => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(l))
  if (bad !== undefined) {
    const shown = domainToUnicode(bad)
    return {
      ok: false,
      code: "bad-domain",
      message: /^-|-$/.test(bad)
        ? `"${shown}" starts or ends with a hyphen, which no domain part can.`
        : `"${shown}" has a character no mail domain can contain.`,
    }
  }
  const long = labels.find((l) => l.length > 63)
  if (long !== undefined) {
    return { ok: false, code: "bad-domain", message: `One part of the domain is ${long.length} characters long; DNS allows 63.` }
  }
  if (labels.length === 1) {
    return {
      ok: false,
      code: "no-dot",
      message: `"${typed}" has no dot. Every domain mail can be sent to across the internet has one, like example.com.`,
    }
  }
  return { ok: true, ascii, display: domainToUnicode(ascii) }
}

/**
 * Reads the box as one email address, and says what it had to assume.
 *
 * **It only refuses what is plainly broken, because the rest cannot be known from the text.** No
 * pattern decides whether a mailbox exists — RFC 5322's grammar has comments and quoted strings in
 * it, and the only proof of delivery is a delivered message — so the field refuses the shapes no
 * server can route (no `@`, nothing after it, a space, a domain with no dot) and lets everything
 * else through, flagging the legal-but-risky ones as warnings: a quoted local part, one outside
 * ASCII, docomo's `..` addresses, a lookalike domain, a likely typo of a big provider.
 *
 * **Case is kept on the left and dropped on the right.** RFC 5321 leaves the local part's case to
 * the receiving server and makes the domain's meaningless, so the domain is lowercased and the
 * local part is posted as typed. Nothing is "normalised" away either: `foo+news@` and `f.o.o@` are
 * posted as they are, because whether they reach `foo@` is a rule of one provider, not of email.
 *
 * **Empty and unreadable are kept apart**: an empty box has no issue, so a field nobody has typed in
 * yet is not red.
 */
export function parseEmailText(text: string, options: EmailParseOptions = {}): EmailParse {
  const { international = true } = options
  const known = options.knownDomains === false ? null : (options.knownDomains ?? COMMON_DOMAINS)

  const trimmed = text.trim()
  if (trimmed === "") return EMPTY

  // --- the shapes a paste brings in, each offered back as the bare address ---
  if (FULLWIDTH.test(trimmed)) {
    const half = toHalfwidth(trimmed)
    return fail(
      "fullwidth",
      trimmed.includes("＠")
        ? "That ＠ is the fullwidth one an IME types, which no mail server reads as an @."
        : "There are fullwidth characters here, as an IME types them, which no mail server reads as the letters they look like.",
      repairOf(half, options)
    )
  }
  const mailto = /^mailto:([^?#]*)/i.exec(trimmed)
  if (mailto) {
    let bare = mailto[1]
    try {
      bare = decodeURIComponent(bare)
    } catch {
      // A broken escape leaves the text as it was; the repair below then fails on its own terms.
    }
    return fail("mailto", "This is a mailto: link. The field takes the address inside it.", repairOf(bare, options))
  }
  const angle = /^(.*)<([^<>]*)>$/s.exec(trimmed)
  if (angle) {
    return fail(
      "display-name",
      angle[1].trim()
        ? `This is a name with an address, as a mail app copies it. The field takes only the address.`
        : "The angle brackets around the address are not part of it.",
      repairOf(angle[2], options)
    )
  }
  const pieces = trimmed.split(/[\s,;]+/).filter((p) => p.includes("@"))
  if (pieces.length > 1 && !trimmed.startsWith('"')) {
    return fail("several", `That is ${pieces.length} addresses. This field takes one.`)
  }

  const split = splitAddress(trimmed)
  if (!split) {
    return fail("missing-at", "An email address has an @ in it, between the name and the domain.")
  }

  // --- the domain ---
  const domain = readDomain(split.domain)
  if (!domain.ok) {
    if (domain.code === "trailing-dot") {
      return fail(domain.code, domain.message, repairOf(trimmed.replace(/\.+$/, ""), options))
    }
    return fail(domain.code, domain.message)
  }

  // --- the local part ---
  const local = split.local.normalize("NFC")
  if (local === "") return fail("empty-local", "There is nothing before the @.")
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(local)) return fail("local-character", "There is a control character before the @.")

  let warning: EmailIssue | null = null
  const quoted = local.startsWith('"')
  if (quoted) {
    if (!/^"(?:[^"\\]|\\.)*"$/s.test(local)) {
      return fail("local-character", "The quotes before the @ do not close where the @ starts.")
    }
    warning = {
      code: "quoted",
      level: "warning",
      message:
        "An address in quotes is legal, and many sign-up systems and sending services still refuse it. Make sure yours delivers to it.",
    }
  } else {
    if (/\s/.test(local)) {
      // No repair is offered: `taro yamada` may be `taroyamada`, `taro.yamada` or `taro_yamada`,
      // and only the person who owns the mailbox knows which.
      return fail("space", "There is a space before the @. Outside quotes, no address can have one.")
    }
    const strange = Array.from(local).find((c) => c !== "." && c.charCodeAt(0) < 0x80 && !ATEXT.test(c))
    if (strange !== undefined) {
      return fail("local-character", `"${strange}" cannot appear before the @ unless the whole name is in quotes.`)
    }
    const doubled = local.includes("..")
    const dotAt = local.endsWith(".")
    const leading = local.startsWith(".")
    if (leading || doubled || dotAt) {
      if (!leading && CARRIER_DOMAINS.has(domain.ascii)) {
        warning = {
          code: "carrier-dots",
          level: "warning",
          message:
            `${doubled ? "Two dots in a row" : "A dot right before the @"} breaks the address standard, and ${domain.ascii} issued addresses like this for years; they are real mailboxes. Some mail apps and sending services refuse to send to them.`,
        }
      } else {
        const where = leading ? "start with a dot" : doubled ? "have two dots in a row" : "end with a dot right before the @"
        return fail("local-dots", `The part before the @ cannot ${where}.`)
      }
    }
  }

  if (/[^\x00-\x7f]/.test(local)) {
    if (!international) {
      return fail("international-refused", "This field takes addresses written in ASCII letters before the @.")
    }
    if (!warning) {
      warning = {
        code: "international",
        level: "warning",
        message:
          "Letters outside ASCII before the @ are legal (RFC 6531), and a sending service that does not support them bounces the mail.",
      }
    }
  }

  // RFC 5321 §4.5.3.1: 64 octets for the local part, and a path of 256 including its two angle
  // brackets — so 254 for the address. Octets, not characters: `用户` is 2 characters and 6 bytes.
  const address = `${local}@${domain.ascii}`
  if (utf8Length(local) > 64) {
    return fail("too-long", `The part before the @ is ${utf8Length(local)} bytes long; mail allows 64.`)
  }
  if (utf8Length(address) > 254) {
    return fail("too-long", `The address is ${utf8Length(address)} bytes long; mail allows 254.`)
  }

  // --- warnings about the domain ---
  let suggestion: string | null = null
  const labels = domain.display.split(".")
  const tld = labels[labels.length - 1]
  if (!warning) {
    for (const label of labels) {
      const reason = lookalikeReason(label, tld)
      if (reason) {
        warning = {
          code: "lookalike",
          level: "warning",
          message: `"${label}" ${reason}, which is how lookalike domains are built. Underneath it is ${domain.ascii}.`,
        }
        break
      }
    }
  }
  if (!warning && known) {
    const guess = suggestDomain(domain.ascii, known)
    if (guess) {
      warning = { code: "typo", level: "warning", message: `Did you mean ${local}@${guess}?` }
      suggestion = `${local}@${guess}`
    }
  }

  const notes: string[] = []
  if (domain.display !== domain.ascii) {
    notes.push(`Sent as ${address}, the form mail servers see; the domain reads as ${domain.display}.`)
  }

  return {
    email: {
      address,
      local,
      domain: domain.ascii,
      displayDomain: domain.display,
      display: `${local}@${domain.display}`,
    },
    value: address,
    issue: warning,
    notes,
    suggestion,
  }
}

/**
 * Whether two strings are the same address, as the field would post them.
 *
 * The domain is compared without case (it has none) and in its punycode form, so `日本.jp` and
 * `XN--WGV71A.JP` agree. The local part is compared **exactly** unless `ignoreLocalCase` is set,
 * because RFC 5321 lets the receiving server tell `Taro` from `taro`. Set it for a uniqueness check
 * on sign-up, where two accounts a person cannot tell apart are the bigger risk; it folds A–Z only,
 * since a Unicode `toLowerCase` is not one-to-one (`"İ".toLowerCase()` is two characters).
 *
 * `+tags` and Gmail's ignored dots are never removed: `a+b@` and `a@` are different addresses to
 * almost every server but one, and merging them merges two people's accounts.
 */
export function sameAddress(
  a: string,
  b: string,
  options: EmailParseOptions & { ignoreLocalCase?: boolean } = {}
): boolean {
  const x = parseEmailText(a, options).email
  const y = parseEmailText(b, options).email
  if (!x || !y || x.domain !== y.domain) return false
  if (!options.ignoreLocalCase) return x.local === y.local
  const fold = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase())
  return fold(x.local) === fold(y.local)
}

// --- the field ------------------------------------------------------------------------------------

export interface EmailValue extends EmailParts {
  /** Whether the address stands with a warning — a quoted or international one, a likely typo. */
  warning: EmailIssueCode | null
}

export interface EmailInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "type"> {
  value?: string
  defaultValue?: string
  /** Called with an address the field stands behind, or `null` while it does not. */
  onValueChange?: (value: EmailValue | null) => void
  international?: boolean
  knownDomains?: readonly string[] | false
  label?: string
  /** Posts the address — and posts nothing while the box holds none. */
  name?: string
}

/**
 * One box for an email address somebody types or pastes, which refuses only what is plainly broken.
 *
 * What it is for: sign-up and account email changes, inviting a teammate or a collaborator, a
 * billing or notification address, a support or contact form, a newsletter subscription.
 *
 * What it does that `<input type="email">` does not: it takes the legal addresses that type refuses
 * — measured in Chrome 156, a quoted local part, one in Chinese, and a Japanese domain set as the
 * value are all type mismatches that block the form — and refuses `a@b`, which that type accepts;
 * it turns a pasted `Name <a@b.com>` or `mailto:` link and IME-typed fullwidth text into an offer of
 * the bare address; it asks "did you mean gmail.com"; and it posts the address with the domain in
 * the form mail servers see.
 *
 * Within pulld, `phone-input` takes the other way of reaching a person, `mention-input` points at a
 * person already in the system, and `url-input` takes a web address; this takes a mailbox from
 * outside.
 */
export function EmailInput({
  value,
  defaultValue = "",
  onValueChange,
  international = true,
  knownDomains,
  label = "Email",
  name,
  className,
  disabled,
  placeholder = "name@example.com",
  ...rest
}: EmailInputProps) {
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

  const parsed = parseEmailText(text, { international, knownDomains })
  const result: EmailValue | null = parsed.email
    ? { ...parsed.email, warning: parsed.issue ? parsed.issue.code : null }
    : null

  // The parent hears about an address, not a keystroke: `Taro@Example.com` and `Taro@example.com`
  // post the same text, and the second is not a change.
  const lastEmitted = React.useRef<string>("\u0000")
  React.useEffect(() => {
    const key = result ? `${result.address}\u0000${result.warning ?? ""}` : "\u0001"
    if (key === lastEmitted.current) return
    lastEmitted.current = key
    onValueChange?.(result)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result?.address, result?.warning])

  const bad = parsed.issue?.level === "error"
  const statusId = `${reactId}-status`
  const noteId = `${reactId}-note`
  const normalised = result && result.address !== text.trim() && !parsed.suggestion ? result.address : null

  const apply = (next: string) => {
    lastPushed.current = next
    setText(next)
  }

  const offer = (next: string, hint: string) => (
    <button
      type="button"
      onClick={() => apply(next)}
      disabled={disabled}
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
    <div role="group" aria-label={label} className={cn("flex w-full flex-col gap-2", className)}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-[12rem] flex-1 flex-col gap-1">
          <label htmlFor={reactId} className="text-xs font-medium text-muted-foreground">
            {label}
          </label>
          <input
            id={reactId}
            // **`type="text"`, with the email keyboard and autofill asked for separately.** Measured
            // in Chrome 156, `type="email"` blocks the form on `"a b"@example.com`, `用户@例子.广告`
            // and a `日本.jp` domain set as the value — all legal — while it passes `a@b`, and it makes
            // `setSelectionRange` throw. `inputMode` and `autoComplete` give the `@` keyboard and the
            // saved addresses without any of that.
            type="text"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            disabled={disabled}
            value={text}
            aria-invalid={bad || undefined}
            aria-describedby={`${statusId} ${noteId}`}
            placeholder={placeholder}
            onChange={(e) => setText(e.target.value)}
            className={cn(
              "h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors",
              "placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              "disabled:cursor-not-allowed disabled:opacity-50",
              bad && "border-destructive focus-visible:ring-destructive"
            )}
            {...rest}
          />
        </div>
        {parsed.suggestion ? offer(parsed.suggestion, "put this in the box instead") : null}
        {normalised ? offer(normalised, "the form this field posts") : null}
      </div>

      {/* One polite status line for the group: two live regions race each other and a screen
          reader ends up announcing neither. */}
      <p
        id={statusId}
        role="status"
        aria-live="polite"
        className={cn("break-all text-xs", bad ? "text-destructive" : "text-muted-foreground")}
      >
        {parsed.issue ? parsed.issue.message : result ? result.display : "An email address, such as name@example.com."}
      </p>
      {parsed.notes.length > 0 ? (
        <p id={noteId} className="break-all text-xs text-muted-foreground">
          {parsed.notes.join(" ")}
        </p>
      ) : (
        <p id={noteId} className="sr-only" />
      )}

      {name ? <input type="hidden" name={name} value={result ? result.address : ""} disabled={!result} /> : null}
    </div>
  )
}
