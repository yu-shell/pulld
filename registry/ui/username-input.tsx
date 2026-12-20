"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Names a sign-up form should not hand out, because a route or a role already answers to them.
 *
 * Two kinds: the paths a web app usually serves at the top level (`/settings`, `/api`, `/login`),
 * which a user named `settings` would shadow on a `example.com/<name>` profile URL, and the words a
 * reader takes as the site speaking (`admin`, `support`, `security`, `official`). Extend it rather
 * than replace it — `[...RESERVED_USERNAMES, "pricing", "careers"]` — with the top-level routes your
 * own app has.
 */
export const RESERVED_USERNAMES: readonly string[] = [
  "about",
  "account",
  "accounts",
  "admin",
  "administrator",
  "all",
  "api",
  "app",
  "apps",
  "assets",
  "auth",
  "billing",
  "blog",
  "callback",
  "cdn",
  "contact",
  "dashboard",
  "dev",
  "docs",
  "download",
  "explore",
  "faq",
  "feed",
  "graphql",
  "help",
  "home",
  "index",
  "legal",
  "login",
  "logout",
  "mail",
  "me",
  "mod",
  "moderator",
  "new",
  "news",
  "notifications",
  "null",
  "oauth",
  "official",
  "owner",
  "pricing",
  "privacy",
  "profile",
  "register",
  "root",
  "rss",
  "search",
  "security",
  "settings",
  "signin",
  "signout",
  "signup",
  "sitemap",
  "staff",
  "static",
  "status",
  "support",
  "system",
  "team",
  "terms",
  "undefined",
  "user",
  "users",
  "webhook",
  "webhooks",
  "www",
]

// --- small readings ------------------------------------------------------------------------------

/**
 * A–Z to a–z, and nothing else.
 *
 * Not `toLowerCase()`: a name that reaches this point is ASCII already, but the rule is worth
 * stating where it is applied. Measured: `"İ".toLowerCase()` is two characters long, and
 * `"I".toLocaleLowerCase("tr")` is the dotless `"ı"` — a Unicode or locale lowercase is not
 * one-to-one, so it can merge two people's names or split one person's.
 */
const foldCase = (text: string) => text.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32))

/**
 * The shape a name is compared by when the question is "would a reader take these for the same
 * name", not "are they the same string".
 *
 * Separators are dropped, an uppercase `I` and the digit `1` become `l`, `0` becomes `o`, and `rn`
 * and `vv` become the `m` and `w` they pass for — so `Iogin`, `he1p`, `supp0rt`, `log-in` and
 * `rnod` all read as a reserved word. **The `I` is mapped before the case fold, and only the
 * uppercase one:** folding first turns `Ali` into `ali` and then into `all`, refusing a real name
 * for looking like a route.
 *
 * This is a small hand-picked slice of Unicode's confusables (UTS #39), for ASCII only — the field
 * refuses every other script outright, which is what closes the rest of that table without
 * shipping it. Exported so the server can store it beside the name and refuse a second account
 * whose skeleton matches an existing one.
 */
export function usernameSkeleton(name: string): string {
  return foldCase(name.replace(/[I1]/g, "l"))
    .replace(/0/g, "o")
    .replace(/[_.-]/g, "")
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
}

/** Scripts named in a refusal, in the order they are tried. Latin is handled on its own. */
const SCRIPTS: readonly (readonly [string, RegExp])[] = [
  ["Cyrillic", /\p{Script=Cyrillic}/u],
  ["Greek", /\p{Script=Greek}/u],
  ["Armenian", /\p{Script=Armenian}/u],
  ["Cherokee", /\p{Script=Cherokee}/u],
  ["Hiragana", /\p{Script=Hiragana}/u],
  ["Katakana", /\p{Script=Katakana}/u],
  ["Han", /\p{Script=Han}/u],
  ["Hangul", /\p{Script=Hangul}/u],
  ["Arabic", /\p{Script=Arabic}/u],
  ["Hebrew", /\p{Script=Hebrew}/u],
  ["Thai", /\p{Script=Thai}/u],
  ["Devanagari", /\p{Script=Devanagari}/u],
]

/** The alphabets with letters drawn like Latin ones (`а`, `ο`, `օ`, `Ꭺ`). */
const LOOKALIKE_SCRIPTS = new Set(["Cyrillic", "Greek", "Armenian", "Cherokee"])

/** Fullwidth ASCII and the ideographic space, as a Japanese or Chinese IME types them. */
const FULLWIDTH = /[！-～　]/

const codePoint = (c: string) => `U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`

const SEPARATOR_WORDS: Record<string, string> = { _: "underscores", "-": "hyphens", ".": "dots" }

/** Only `_`, `-` and `.` can be separators, each once, in that order. */
function separatorsOf(option: string | undefined): string {
  const given = option ?? "_-"
  return ["_", "-", "."].filter((c) => given.includes(c)).join("")
}

function listOf(words: string[]): string {
  if (words.length <= 1) return words.join("")
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`
}

/** What the name may be made of, in words: "letters a–z, digits, underscores and hyphens". */
function charactersInWords(separators: string): string {
  return listOf(["letters a–z", "digits", ...Array.from(separators, (c) => SEPARATOR_WORDS[c])])
}

// --- reading the box ------------------------------------------------------------------------------

export type UsernameIssueCode =
  | "link"
  | "emoji"
  | "invisible"
  | "compatibility"
  | "at-sign"
  | "space"
  | "email"
  | "character"
  | "letter"
  | "script"
  | "separator-edge"
  | "separator-run"
  | "too-short"
  | "too-long"
  | "digits-only"
  | "reserved"

export interface UsernameIssue {
  code: UsernameIssueCode
  message: string
}

export interface UsernameRules {
  /** Which of `_`, `-` and `.` may sit between letters and digits. Default `"_-"`. */
  separators?: string
  /** Fewest characters a name may have. Default 3. */
  minLength?: number
  /** Most characters a name may have. Default 30. */
  maxLength?: number
  /** Names nobody may take, compared by key and by `usernameSkeleton`. Default `RESERVED_USERNAMES`. */
  reserved?: readonly string[]
}

export interface UsernameRead {
  /** The name as typed, trimmed, capitals kept — what is shown back. `null` while there is none. */
  name: string | null
  /** The name with A–Z folded: what is compared, stored unique and used in a URL. */
  key: string | null
  issue: UsernameIssue | null
  /** A name the field would take, offered for a button — never put in the box unasked. */
  suggestion: string | null
}

const EMPTY: UsernameRead = { name: null, key: null, issue: null, suggestion: null }

const fail = (code: UsernameIssueCode, message: string, suggestion: string | null = null): UsernameRead => ({
  ...EMPTY,
  issue: { code, message },
  suggestion,
})

/** The last path segment of a pasted profile link, or `null` when the text is not a link. */
function linkTail(text: string): string | null {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return null
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  const segments = url.pathname.split("/").filter(Boolean)
  const last = segments[segments.length - 1]
  if (last === undefined) return ""
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

/**
 * Reads the box as one username, and says what is wrong with it when something is.
 *
 * **It never rewrites what was typed.** A name is chosen, and a field that quietly turns `José` into
 * `jose` or `Taro.Y` into `taro-y` hands the person a name they did not pick. Every repair it can
 * make — fullwidth letters from an IME, a stray `@`, an invisible character carried in by a paste,
 * an accent, a pasted profile link — comes back as `suggestion`, and only when the repaired name
 * would itself be taken.
 *
 * **ASCII only, on purpose.** The letters a–z, digits and the chosen separators: NFKC folds the
 * compatibility characters into them (`ｔａｒｏ`, the Kelvin sign `K`, the long `ſ`) and they are
 * offered back, and every other script is refused by name — `"а" is a Cyrillic letter` — which is
 * what stops `аdmin` passing for `admin` without shipping Unicode's confusables table. Measured:
 * `"аdmin".normalize("NFKC")` lowercased is still not `"admin"`; normalisation alone lets it in.
 *
 * **Capitals are kept and do not count.** `name` keeps them for display; `key` folds A–Z only, and is
 * what makes `Taro` and `taro` one name. Reserved words are matched on the key and on
 * `usernameSkeleton`, so `Login`, `log-in` and `Iogin` are all refused.
 *
 * **Empty and wrong are kept apart**: an empty box has no issue, so a field nobody has typed in yet
 * is not red.
 */
export function readUsername(text: string, rules: UsernameRules = {}): UsernameRead {
  const separators = separatorsOf(rules.separators)
  const min = rules.minLength ?? 3
  const max = rules.maxLength ?? 30
  const reserved = rules.reserved ?? RESERVED_USERNAMES

  const trimmed = text.trim()
  if (trimmed === "") return EMPTY

  // A repair is offered only when the field would take it, and as the name it would take. A
  // candidate equal to the text is no repair — `ß` and `ø` survive the accent strip unchanged —
  // and reading it again would recurse forever.
  const repairOf = (candidate: string): string | null => {
    if (candidate.trim() === trimmed) return null
    const read = readUsername(candidate, rules)
    return read.name ?? read.suggestion
  }

  // --- the shapes a paste brings in ---
  const tail = linkTail(trimmed)
  if (tail !== null) {
    return fail("link", "This is a link. A name is the last part of a profile link, without the address before it.", repairOf(tail))
  }
  const emoji = /\p{Extended_Pictographic}/u.exec(trimmed)
  if (emoji) return fail("emoji", "Emoji cannot be part of a name.")
  // Format and control characters: a zero-width space or joiner, a soft hyphen, a direction mark.
  // NFKC keeps every one of them (measured for U+200B and U+00AD), and they make two names that
  // look the same different strings.
  const invisible = /[\p{Cc}\p{Cf}]/u.exec(trimmed)
  if (invisible) {
    return fail(
      "invisible",
      `There is an invisible character (${codePoint(invisible[0])}) in the name, usually carried in by a paste.`,
      repairOf(trimmed.replace(/[\p{Cc}\p{Cf}]/gu, ""))
    )
  }
  const folded = trimmed.normalize("NFKC")
  if (folded !== trimmed) {
    const read = readUsername(folded, rules)
    // When the folded name has a problem of its own, that problem is the one worth saying.
    if (!read.name) return read
    const odd = Array.from(trimmed).find((c) => c.normalize("NFKC") !== c) ?? ""
    return fail(
      "compatibility",
      FULLWIDTH.test(odd)
        ? `"${odd}" is a fullwidth character, as an IME types it, and only looks like "${odd.normalize("NFKC")}".`
        : `"${odd}" (${codePoint(odd)}) only looks like "${odd.normalize("NFKC")}"; it is a different character.`,
      read.name
    )
  }
  if (trimmed.startsWith("@")) {
    return fail("at-sign", "The @ is how a name is written in a mention; it is not part of the name.", repairOf(trimmed.slice(1)))
  }
  if (/\s/.test(trimmed)) return fail("space", "A name cannot have a space in it.")
  // Before the character-by-character pass, so `taro.y@example.com` is called an email address
  // rather than a name with a stray dot in it.
  if (trimmed.includes("@")) return fail("email", "A name cannot contain @. This looks like an email address.")

  // --- one character at a time ---
  const allowed = (c: string) => /^[A-Za-z0-9]$/.test(c) || separators.includes(c)
  const strange = Array.from(trimmed).find((c) => !allowed(c))
  if (strange !== undefined) {
    const takes = `Names here use ${charactersInWords(separators)}.`
    if (strange.charCodeAt(0) < 0x80) return fail("character", `"${strange}" cannot be part of a name. ${takes}`)
    if (/\p{Script=Latin}/u.test(strange)) {
      return fail(
        "letter",
        `"${strange}" is not one of the letters a–z. ${takes}`,
        repairOf(trimmed.normalize("NFD").replace(/\p{M}/gu, ""))
      )
    }
    const script = SCRIPTS.find(([, pattern]) => pattern.test(strange))?.[0]
    if (script && LOOKALIKE_SCRIPTS.has(script)) {
      return fail(
        "script",
        `"${strange}" is a ${script} letter. Names here are spelled with the Latin letters a–z only, so no name can borrow a look-alike from another alphabet.`
      )
    }
    if (script) return fail("script", `"${strange}" is a ${script} character. ${takes}`)
    return fail("character", `"${strange}" (${codePoint(strange)}) cannot be part of a name. ${takes}`)
  }

  // --- the shape ---
  if (separators.includes(trimmed[0]) || separators.includes(trimmed[trimmed.length - 1])) {
    return fail("separator-edge", "A name starts and ends with a letter or a digit.")
  }
  const run = Array.from(trimmed).findIndex((c, i) => i > 0 && separators.includes(c) && separators.includes(trimmed[i - 1]))
  if (run > 0) {
    return fail("separator-run", `"${trimmed.slice(run - 1, run + 1)}" puts two separators in a row; a name has a letter or digit between them.`)
  }
  if (trimmed.length < min) return fail("too-short", `A name has at least ${min} characters; this has ${trimmed.length}.`)
  if (trimmed.length > max) return fail("too-long", `A name has at most ${max} characters; this has ${trimmed.length}.`)
  if (/^[0-9]+$/.test(trimmed)) {
    return fail("digits-only", "A name needs a letter in it: digits alone read as an account number in a link.")
  }

  const key = foldCase(trimmed)
  const skeleton = usernameSkeleton(trimmed)
  const hit = reserved.find((word) => foldCase(word) === key || usernameSkeleton(word) === skeleton)
  if (hit !== undefined) {
    return fail(
      "reserved",
      foldCase(hit) === key ? `"${trimmed}" is reserved.` : `"${trimmed}" reads as "${foldCase(hit)}", which is reserved.`
    )
  }

  return { name: trimmed, key, issue: null, suggestion: null }
}

/** The rules in one sentence, for the line under an empty box. */
export function usernameHint(rules: UsernameRules = {}): string {
  const separators = separatorsOf(rules.separators)
  const min = rules.minLength ?? 3
  const max = rules.maxLength ?? 30
  return `${min}–${max} characters: ${charactersInWords(separators)}, starting and ending with a letter or digit.`
}

// --- the field ------------------------------------------------------------------------------------

/**
 * Where the availability check stands for the name in the box. `unchecked` when no check was given;
 * `unknown` when the check failed (network, server), which is not the same as taken.
 */
export type UsernameAvailability = "unchecked" | "checking" | "available" | "taken" | "unknown"

export interface UsernameValue {
  name: string
  key: string
  availability: UsernameAvailability
}

export interface UsernameInputProps
  extends Omit<
      React.InputHTMLAttributes<HTMLInputElement>,
      "value" | "defaultValue" | "onChange" | "type" | "prefix" | "minLength" | "maxLength"
    >,
    UsernameRules {
  value?: string
  defaultValue?: string
  /**
   * Called with the name and where its check stands, or `null` while the box holds no name the
   * field takes. Use `availability` to hold the submit button while a check is `checking` or the
   * name is `taken`.
   */
  onValueChange?: (value: UsernameValue | null) => void
  /**
   * Asks your server whether a name is free; resolve `true` for free, `false` for taken, and throw
   * or reject when you cannot tell. Called with the `key`, after the typing pauses, once per key.
   * The signal aborts when the field unmounts. The server must still refuse a taken name on submit:
   * between this answer and the form being sent, someone else can take it.
   */
  checkAvailability?: (key: string, signal: AbortSignal) => Promise<boolean>
  /** Milliseconds of quiet before a name is checked. Default 400. */
  checkDelay?: number
  label?: string
  /** Shown inside the box before the name, such as `@` or `example.com/`. */
  prefix?: React.ReactNode
  /** Posts the name, capitals kept — and posts nothing while there is no name, or it is taken. */
  name?: string
}

/**
 * One box for the name a person picks for themselves — a username, a handle, a workspace or team
 * name in a URL — that says why a name is refused and whether it is free.
 *
 * What it is for: sign-up, the `@` name on a profile, a workspace or organisation URL, renaming an
 * account, a handle in a game or a stream, an invite link's name.
 *
 * What it does that a text input with a regex does not: it refuses look-alikes from other alphabets
 * by name rather than letting `аdmin` (Cyrillic `а`) through, offers back what a paste or an IME
 * brought in instead of refusing it with no way out, keeps capitals for display while comparing
 * without them, refuses reserved words and their look-alikes (`log-in`, `Iogin`), and checks
 * whether the name is free without a late answer for an old keystroke overwriting the current one.
 *
 * Within pulld, `slug-input` derives a URL segment from a title and rewrites what is typed into it;
 * this takes a name a person chose and never rewrites it. `name-input` takes a person's real name.
 */
export function UsernameInput({
  value,
  defaultValue = "",
  onValueChange,
  checkAvailability,
  checkDelay = 400,
  separators,
  minLength,
  maxLength,
  reserved,
  label = "Username",
  prefix,
  name,
  className,
  disabled,
  onBlur,
  onCompositionStart,
  onCompositionEnd,
  "aria-describedby": describedByProp,
  ...rest
}: UsernameInputProps) {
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

  // While an IME holds a composition, the box shows the half-formed text and nothing reads it: the
  // verdict and the check stay on the last text that was finished, so a Japanese or Korean user is
  // not told about each keystroke the engine has not committed yet.
  const [composing, setComposing] = React.useState(false)
  const settled = React.useRef(text)
  if (!composing) settled.current = text

  const read = readUsername(composing ? settled.current : text, { separators, minLength, maxLength, reserved })
  const key = read.key

  // --- availability ---
  // Answers are kept per key, not per request. An answer that comes back late is filed under the
  // name it was asked about, and shown only while that is the name in the box — so it can never
  // overwrite the verdict on a newer name, and going back to an earlier name reuses its answer. A
  // Map, not an object: `"constructor" in {}` is true, and `constructor` is a valid name.
  const [answers, setAnswers] = React.useState<ReadonlyMap<string, boolean>>(() => new Map())
  const [failed, setFailed] = React.useState<string | null>(null)
  const checkRef = React.useRef(checkAvailability)
  checkRef.current = checkAvailability
  const pending = React.useRef<{ key: string; id: number } | null>(null)
  const inFlight = React.useRef<Set<string>>(new Set())
  const life = React.useRef<AbortController | null>(null)

  React.useEffect(() => {
    const controller = new AbortController()
    life.current = controller
    return () => controller.abort()
  }, [])

  const canCheck = checkAvailability !== undefined
  React.useEffect(() => {
    // A wait for a name that is no longer in the box is dropped.
    if (pending.current && pending.current.key !== key) {
      window.clearTimeout(pending.current.id)
      pending.current = null
    }
    if (!canCheck || key === null) return
    if (answers.has(key) || failed === key || inFlight.current.has(key) || pending.current) return
    const asked = key
    const id = window.setTimeout(() => {
      pending.current = null
      const check = checkRef.current
      const signal = life.current?.signal
      if (!check || !signal || signal.aborted) return
      inFlight.current.add(asked)
      Promise.resolve()
        .then(() => check(asked, signal))
        .then(
          (free) => {
            inFlight.current.delete(asked)
            if (signal.aborted) return
            setAnswers((prev) => new Map(prev).set(asked, free === true))
          },
          () => {
            inFlight.current.delete(asked)
            if (signal.aborted) return
            setFailed(asked)
          }
        )
    }, checkDelay)
    pending.current = { key: asked, id }
    return () => {
      if (pending.current?.id === id) {
        window.clearTimeout(id)
        pending.current = null
      }
    }
  }, [canCheck, key, answers, failed, checkDelay])

  const availability: UsernameAvailability =
    !canCheck || key === null
      ? "unchecked"
      : answers.has(key)
        ? answers.get(key)
          ? "available"
          : "taken"
        : failed === key
          ? "unknown"
          : "checking"

  const result: UsernameValue | null =
    read.name !== null && key !== null ? { name: read.name, key, availability } : null

  // The parent hears about a name and where its check stands, not a keystroke.
  const lastEmitted = React.useRef<string>("\u0000")
  const emitKey = result ? `${result.name}\u0000${result.availability}` : "\u0001"
  React.useEffect(() => {
    if (emitKey === lastEmitted.current) return
    lastEmitted.current = emitKey
    onValueChange?.(result)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emitKey])

  const taken = availability === "taken"
  const bad = read.issue !== null || taken
  const statusId = `${reactId}-status`
  const noteId = `${reactId}-note`
  const prefixId = `${reactId}-prefix`
  const hasPrefix = prefix !== undefined && prefix !== null && prefix !== ""

  const status = read.issue
    ? read.issue.message
    : result
      ? {
          unchecked: `"${result.name}" fits the rules for a name.`,
          checking: `Checking whether "${result.name}" is free…`,
          available: `"${result.name}" is available.`,
          taken: `"${result.name}" is taken.`,
          unknown: `Could not check whether "${result.name}" is free.`,
        }[result.availability]
      : usernameHint({ separators, minLength, maxLength })

  const apply = (next: string) => {
    lastPushed.current = next
    setText(next)
  }

  const buttonClass = cn(
    "h-9 min-w-0 max-w-full shrink truncate rounded-md border border-input px-3 text-xs transition-colors",
    "hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
    "disabled:cursor-not-allowed disabled:opacity-50"
  )

  return (
    <div role="group" aria-label={label} className={cn("flex w-full flex-col gap-2", className)}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-[12rem] flex-1 flex-col gap-1">
          <label htmlFor={reactId} className="text-xs font-medium text-muted-foreground">
            {label}
          </label>
          <div
            className={cn(
              "flex h-9 w-full items-center rounded-md border border-input bg-transparent text-sm shadow-sm transition-colors",
              "focus-within:ring-1 focus-within:ring-ring",
              disabled && "cursor-not-allowed opacity-50",
              bad && "border-destructive focus-within:ring-destructive"
            )}
          >
            {hasPrefix ? (
              <span id={prefixId} className="select-none whitespace-nowrap pl-3 text-muted-foreground">
                {prefix}
              </span>
            ) : null}
            <input
              id={reactId}
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={disabled}
              value={text}
              aria-invalid={bad || undefined}
              aria-describedby={[describedByProp, hasPrefix ? prefixId : null, statusId, noteId].filter(Boolean).join(" ")}
              onChange={(e) => setText(e.target.value)}
              onCompositionStart={(e) => {
                setComposing(true)
                onCompositionStart?.(e)
              }}
              onCompositionEnd={(e) => {
                setComposing(false)
                onCompositionEnd?.(e)
              }}
              onBlur={(e) => {
                // Not every engine fires compositionend before blur; leaving the box ends it anyway.
                setComposing(false)
                onBlur?.(e)
              }}
              className={cn(
                "h-full w-full min-w-0 flex-1 rounded-md bg-transparent px-3 py-1 outline-none",
                "placeholder:text-muted-foreground disabled:cursor-not-allowed",
                hasPrefix && "pl-1"
              )}
              {...rest}
            />
          </div>
        </div>
        {read.suggestion ? (
          <button
            type="button"
            onClick={() => apply(read.suggestion as string)}
            disabled={disabled}
            title={read.suggestion}
            className={cn(buttonClass, "font-mono")}
          >
            {read.suggestion}
            <span className="sr-only"> — put this in the box instead</span>
          </button>
        ) : null}
        {availability === "unknown" ? (
          <button type="button" onClick={() => setFailed(null)} disabled={disabled} className={buttonClass}>
            Check again
          </button>
        ) : null}
      </div>

      {/* One polite status line for the group: two live regions race each other and a screen
          reader ends up announcing neither. */}
      <p
        id={statusId}
        role="status"
        aria-live="polite"
        className={cn("break-words text-xs", bad ? "text-destructive" : "text-muted-foreground")}
      >
        {status}
      </p>
      {result && result.name !== result.key ? (
        <p id={noteId} className="text-xs text-muted-foreground">
          Capitals are kept for display: &quot;{result.name}&quot; and &quot;{result.key}&quot; are the same name here.
        </p>
      ) : (
        <p id={noteId} className="sr-only" />
      )}

      {name ? (
        <input type="hidden" name={name} value={result && !taken ? result.name : ""} disabled={!result || taken} />
      ) : null}
    </div>
  )
}
