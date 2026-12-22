"use client"

import * as React from "react"

import { cn } from "@/lib/utils"
import { CodeBlock } from "@/registry/ui/code-block"

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun"

/** Every manager this component can translate into, in the default tab order. */
export const PACKAGE_MANAGERS: readonly PackageManager[] = ["npm", "pnpm", "yarn", "bun"]

const DEFAULT_STORAGE_KEY = "package-manager"

// Fired on `window` whenever a block on this page records a choice, so every other block on the page
// follows at once. The `storage` event cannot do this job: it only reaches *other* documents, and it
// never fires at all when storage is blocked, which would leave the blocks on one page disagreeing.
const CHANGE_EVENT = "install-command:change"

// npm's own command names and the aliases it accepts for them, as listed by `npm <cmd> --help` and in
// npm 11's cmd-list (typos included — `npm isntall` is a real alias). Anything not here is left
// untranslated rather than guessed at. Maps, not object literals: `"constructor" in {}` is true, so
// a lookup table built from `{}` would read `npm constructor` as a command.
const NPM_COMMANDS = new Map<string, "install" | "ci" | "uninstall" | "run" | "exec" | "init">(Object.entries({
  install: "install",
  i: "install",
  add: "install",
  in: "install",
  ins: "install",
  inst: "install",
  insta: "install",
  instal: "install",
  isnt: "install",
  isnta: "install",
  isntal: "install",
  isntall: "install",
  ci: "ci",
  "clean-install": "ci",
  ic: "ci",
  "install-clean": "ci",
  "isntall-clean": "ci",
  uninstall: "uninstall",
  unlink: "uninstall",
  remove: "uninstall",
  rm: "uninstall",
  r: "uninstall",
  un: "uninstall",
  run: "run",
  "run-script": "run",
  rum: "run",
  urn: "run",
  exec: "exec",
  x: "exec",
  init: "init",
  create: "init",
  innit: "init",
} as const))

// `npm test` and `npm start` are scripts npm runs by a name of their own.
const NPM_SCRIPT_COMMANDS = new Map([
  ["test", "test"],
  ["t", "test"],
  ["tst", "test"],
  ["start", "start"],
])

// "save" is `-S` / `--save`, which only says to write package.json at all; "prod" is the dependencies
// group, which npm refuses alongside another group (`--save-dev cannot be provided when using
// --save-prod`), so it counts as a group here too.
type SaveFlag = "save" | "dev" | "exact" | "optional" | "peer" | "prod" | "global"

const LONG_FLAGS = new Map<string, SaveFlag>([
  ["--save-dev", "dev"],
  ["--save-exact", "exact"],
  ["--save-optional", "optional"],
  ["--save-peer", "peer"],
  ["--save-prod", "prod"],
  ["--save", "save"],
  ["--global", "global"],
])

// Lowercase `-d` is deliberately absent: to npm it means `--loglevel info`, so `npm i -d typescript`
// saves to dependencies (measured on npm 11), while to bun `-d` is `--dev`. Reading it as "dev" would
// hand a bun reader a different install from the one the npm tab performs.
const SHORT_FLAGS = new Map<string, SaveFlag>([
  ["D", "dev"],
  ["E", "exact"],
  ["O", "optional"],
  ["P", "prod"],
  ["S", "save"],
  ["g", "global"],
])

// Script names that pnpm and yarn run without `run` because neither has a built-in command of that
// name. Anything else gets `run`, which is never ambiguous: `pnpm deploy` and `yarn info` are
// commands, not your scripts. Bun is not given this shortcut at all — `bun test` starts bun's own
// test runner and `bun build` its bundler even when package.json has those scripts (measured on
// bun 1.4), so for bun every script goes through `bun run`.
const SCRIPT_SHORTHAND = new Set(["dev", "build", "start", "test", "lint", "format", "preview", "typecheck"])

const isFlag = (word: string) => word.startsWith("-") && word !== "-"

/** The save flags one npm argument stands for, or null when it is not one this translates. */
function readSaveFlags(word: string): SaveFlag[] | null {
  if (word.startsWith("--")) {
    const flag = LONG_FLAGS.get(word)
    return flag ? [flag] : null
  }
  // npm expands a run of single-letter flags (`-DE` is `-D -E`) — but only when every letter is one.
  const flags: SaveFlag[] = []
  for (const letter of word.slice(1)) {
    const flag = SHORT_FLAGS.get(letter)
    if (!flag) return null
    flags.push(flag)
  }
  return flags
}

/** Splits one shell line into words and the operators between them, keeping quoted text whole. */
function tokenize(line: string): string[] | null {
  const words: string[] = []
  let i = 0
  while (i < line.length) {
    const ch = line[i]
    if (ch === " " || ch === "\t") {
      i++
      continue
    }
    const op = line.startsWith("&&", i) ? "&&" : line.startsWith("||", i) ? "||" : ch === ";" || ch === "|" ? ch : null
    if (op) {
      words.push(op)
      i += op.length
      continue
    }
    let word = ""
    while (i < line.length) {
      const c = line[i]
      if (c === " " || c === "\t" || c === ";" || c === "|" || line.startsWith("&&", i)) break
      if (c === "'" || c === '"') {
        let end = i + 1
        while (end < line.length && line[end] !== c) end += c === '"' && line[end] === "\\" ? 2 : 1
        if (end >= line.length) return null
        word += line.slice(i, end + 1)
        i = end + 1
        continue
      }
      if (c === "\\") {
        // The escaped character stays in the word (a trailing backslash is a line continuation, kept as is).
        word += line.slice(i, i + 2)
        i += 2
        continue
      }
      word += c
      i++
    }
    words.push(word)
  }
  return words
}

const OPERATORS = new Set(["&&", "||", ";", "|"])

function runScript(to: Exclude<PackageManager, "npm">, script: string, args: string[]): string[] {
  if (to === "bun" || !SCRIPT_SHORTHAND.has(script)) return [to, "run", script, ...args]
  return [to, script, ...args]
}

/**
 * Arguments for a script npm runs: words up to a `--` would be npm's own options (npm keeps
 * `--foo` for itself unless it comes after `--`, measured on npm 11), so a flag there is refused;
 * everything after the `--` belongs to the script. The other managers hand everything after the
 * script name to the script, so the `--` itself is dropped.
 */
function scriptArgs(words: string[]): string[] | null {
  const separator = words.indexOf("--")
  const before = separator === -1 ? words : words.slice(0, separator)
  if (before.some(isFlag)) return null
  return separator === -1 ? before : [...before, ...words.slice(separator + 1)]
}

function dlx(to: Exclude<PackageManager, "npm">, words: string[]): string[] | null {
  let rest = words
  while (rest[0] === "-y" || rest[0] === "--yes") rest = rest.slice(1)
  if (rest[0] === "--") rest = rest.slice(1)
  if (rest.length === 0 || isFlag(rest[0])) return null
  if (to === "bun") return ["bunx", ...rest]
  return [to, "dlx", ...rest]
}

/** One `npm …` / `npx …` command (without leading assignments) for another manager, or null. */
function translateWords(head: string, words: string[], to: Exclude<PackageManager, "npm">): string[] | null {
  if (head === "npx") return dlx(to, words)

  const [name = "", ...rest] = words
  const script = NPM_SCRIPT_COMMANDS.get(name)
  if (script) {
    const args = scriptArgs(rest)
    return args && runScript(to, script, args)
  }

  switch (NPM_COMMANDS.get(name)) {
    case "install": {
      const packages: string[] = []
      const flags = new Set<SaveFlag>()
      for (const word of rest) {
        if (!isFlag(word)) {
          packages.push(word)
          continue
        }
        const read = readSaveFlags(word)
        if (!read) return null
        for (const flag of read) flags.add(flag)
      }
      if (packages.length === 0) return flags.size === 0 ? [to, "install"] : null
      const groups = (["dev", "optional", "peer", "prod"] as const).filter((flag) => flags.has(flag))
      if (groups.length > 1) return null
      if (flags.has("global") && (to === "yarn" || groups.some((group) => group !== "prod"))) return null
      const out: string[] = [to, "add"]
      if (flags.has("global")) out.push("-g")
      if (flags.has("dev")) out.push(to === "bun" ? "-d" : "-D")
      if (flags.has("optional")) out.push(to === "bun" ? "--optional" : "-O")
      if (flags.has("peer")) out.push(to === "pnpm" ? "--save-peer" : to === "yarn" ? "-P" : "--peer")
      if (flags.has("exact")) out.push("-E")
      return [...out, ...packages]
    }
    case "ci":
      if (rest.length > 0) return null
      return to === "yarn" ? ["yarn", "install", "--immutable"] : [to, "install", "--frozen-lockfile"]
    case "uninstall": {
      const packages = rest.filter((word) => !isFlag(word))
      const flags = rest.filter(isFlag).map(readSaveFlags)
      if (packages.length === 0 || flags.some((read) => read === null)) return null
      const global = flags.some((read) => read?.includes("global"))
      if (global && to === "yarn") return null
      return [to, "remove", ...(global ? ["-g"] : []), ...packages]
    }
    case "run": {
      const [script, ...more] = rest
      if (!script || isFlag(script)) return null
      const args = scriptArgs(more)
      return args && runScript(to, script, args)
    }
    case "exec":
      return dlx(to, rest)
    case "init": {
      const [starter, ...more] = rest
      if (!starter || isFlag(starter)) return null
      const args = scriptArgs(more)
      return args && [to, "create", starter, ...args]
    }
    default:
      return null
  }
}

function translateLine(line: string, to: Exclude<PackageManager, "npm">): string | null {
  const body = line.trimStart()
  const indent = line.slice(0, line.length - body.length)
  if (body === "" || body.startsWith("#")) return line
  const words = tokenize(body)
  if (!words) return /\bnp[mx]\b/.test(body) ? null : line

  let touched = false
  let rebuilt = ""
  let segment: string[] = []
  const flush = (): boolean => {
    // `NODE_ENV=production npm run build` — leading assignments stay where they are.
    let start = 0
    while (start < segment.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(segment[start])) start++
    const head = segment[start]
    let out = segment
    if (head === "npm" || head === "npx") {
      const translated = translateWords(head, segment.slice(start + 1), to)
      if (!translated) return false
      touched = true
      out = [...segment.slice(0, start), ...translated]
    }
    if (out.length > 0) rebuilt += (rebuilt === "" ? "" : " ") + out.join(" ")
    segment = []
    return true
  }
  for (const word of words) {
    if (!OPERATORS.has(word)) {
      segment.push(word)
      continue
    }
    if (!flush()) return null
    rebuilt += word === ";" ? ";" : ` ${word}`
  }
  if (!flush()) return null
  return touched ? indent + rebuilt : line
}

/**
 * An npm command rewritten for another package manager, or null when it cannot be translated
 * faithfully — a flag with no equivalent, a global install for Yarn 2+, a command npm itself would
 * read differently. Lines and `&&`-joined parts that are not npm (`cd my-app`) are kept as they are,
 * and so is everything for `npm`.
 */
export function translateCommand(command: string, to: PackageManager): string | null {
  if (to === "npm") return command
  const lines = command.split("\n").map((line) => translateLine(line, to))
  return lines.some((line) => line === null) ? null : lines.join("\n")
}

const isPackageManager = (value: unknown): value is PackageManager =>
  typeof value === "string" && (PACKAGE_MANAGERS as readonly string[]).includes(value)

/** The saved choice, or null when there is none — or storage is blocked, which must not crash a docs page. */
function readStoredManager(key: string): PackageManager | null {
  try {
    const stored = window.localStorage.getItem(key)
    return isPackageManager(stored) ? stored : null
  } catch {
    return null
  }
}

// The saved choice must be in place before the browser paints a client-side navigation, or every
// page change on a docs site flashes npm and then swaps. The server has no layout effects, so it
// gets the ordinary one (which it skips) rather than React's warning.
const useIsomorphicLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect

interface InstallCommandProps extends Omit<React.ComponentPropsWithoutRef<"div">, "children"> {
  /**
   * The command as you would write it for npm — `npm install zod`, `npm i -D typescript`,
   * `npx shadcn@latest add button`, `npm create vite@latest my-app -- --template react`,
   * `npm run dev`. Each other manager gets a translation; one that cannot be translated faithfully
   * is left out of this block rather than shown wrong.
   */
  command?: string
  /**
   * Exact text for some managers, used instead of the translation — the way to offer a manager whose
   * translation was refused, or to say `pnpm exec` where the npm command means a local binary.
   */
  commands?: Partial<Record<PackageManager, string>>
  /** Which managers to offer, in tab order. Defaults to npm, pnpm, yarn, bun. */
  managers?: readonly PackageManager[]
  /** What a reader who has never chosen sees. Defaults to the first offered manager. */
  defaultManager?: PackageManager
  /**
   * The localStorage key that remembers the reader's choice. Every block with the same key — on
   * this page and in other open tabs — moves together.
   */
  storageKey?: string
  /** Called when the reader picks a manager in this block. */
  onManagerChange?: (manager: PackageManager) => void
  /** Accessible name of the tab list. */
  label?: string
}

export function InstallCommand({
  command,
  commands,
  managers = PACKAGE_MANAGERS,
  defaultManager,
  storageKey = DEFAULT_STORAGE_KEY,
  onManagerChange,
  label = "Package manager",
  className,
  ...props
}: InstallCommandProps) {
  const id = React.useId()
  // Nothing is read during the first render, on the server or the client, so the HTML and the
  // hydrated tree agree; storage is read from the render after mount on.
  const [mounted, setMounted] = React.useState(false)
  // A choice that arrived after mount — a click here, another block, another tab — filed under the
  // key it was made for, so changing `storageKey` goes back to reading storage for the new one.
  const [choice, setChoice] = React.useState<{ key: string; manager: PackageManager | null } | null>(null)
  const tabs = React.useRef<Partial<Record<PackageManager, HTMLButtonElement | null>>>({})

  useIsomorphicLayoutEffect(() => {
    setMounted(true)
    const onStorage = (event: StorageEvent) => {
      // A null key is `localStorage.clear()` in another tab.
      if (event.key === storageKey || event.key === null) {
        setChoice({ key: storageKey, manager: readStoredManager(storageKey) })
      }
    }
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; manager: PackageManager }>).detail
      if (detail?.key === storageKey && isPackageManager(detail.manager)) {
        setChoice({ key: storageKey, manager: detail.manager })
      }
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener(CHANGE_EVENT, onChange)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(CHANGE_EVENT, onChange)
    }
  }, [storageKey])

  const stored =
    choice?.key === storageKey ? choice.manager : mounted ? readStoredManager(storageKey) : null

  const offered: { manager: PackageManager; text: string }[] = []
  for (const manager of managers) {
    if (offered.some((entry) => entry.manager === manager)) continue
    // An empty override (a blank CMS field, say) is no override: an empty command is never the answer.
    const override = commands?.[manager]
    const text = override?.trim() ? override : command === undefined ? null : translateCommand(command, manager)
    if (text !== null) offered.push({ manager, text })
  }

  // A saved choice this block cannot show (yarn, for a global install) falls back without being
  // overwritten: the reader still uses yarn, and the next block that can show it should.
  const has = (manager: PackageManager | null | undefined) => offered.some((entry) => entry.manager === manager)
  const active = has(stored) ? stored : has(defaultManager) ? defaultManager : offered[0]?.manager

  if (!active) return null
  const current = offered.find((entry) => entry.manager === active)!

  function choose(next: PackageManager, moveFocus: boolean) {
    setChoice({ key: storageKey, manager: next })
    try {
      window.localStorage.setItem(storageKey, next)
    } catch {
      // Not remembered across visits, but the blocks on this page still follow the event below.
    }
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { key: storageKey, manager: next } }))
    if (next !== active) onManagerChange?.(next)
    if (moveFocus) tabs.current[next]?.focus()
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const index = offered.findIndex((entry) => entry.manager === active)
    const count = offered.length
    // Arrows follow the reading direction: in a right-to-left layout the next tab is to the left.
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl"
    let next: number
    switch (event.key) {
      case "ArrowRight":
        next = index + (rtl ? -1 : 1)
        break
      case "ArrowLeft":
        next = index + (rtl ? 1 : -1)
        break
      case "Home":
        next = 0
        break
      case "End":
        next = count - 1
        break
      default:
        return
    }
    event.preventDefault()
    choose(offered[(next + count) % count].manager, true)
  }

  const panelId = `${id}-panel`
  const tabId = (manager: PackageManager) => `${id}-tab-${manager}`

  return (
    <div className={cn("overflow-hidden rounded-lg border bg-muted/50", className)} {...props}>
      <div
        role="tablist"
        aria-label={label}
        onKeyDown={handleKeyDown}
        className="flex items-end gap-1 border-b px-2"
      >
        {offered.map(({ manager }) => {
          const selected = manager === active
          return (
            <button
              key={manager}
              ref={(node) => {
                tabs.current[manager] = node
              }}
              type="button"
              role="tab"
              id={tabId(manager)}
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              onClick={() => choose(manager, false)}
              className={cn(
                "-mb-px border-b-2 px-2.5 pb-1.5 pt-2 font-mono text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                selected
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              {manager}
            </button>
          )
        })}
      </div>
      <div role="tabpanel" id={panelId} aria-labelledby={tabId(active)}>
        <CodeBlock code={current.text} className="rounded-none border-0 bg-transparent" />
      </div>
    </div>
  )
}
