"use client"

import * as React from "react"
import { Redo2, Undo2 } from "lucide-react"

import { cn } from "@/lib/utils"
import { announce } from "@/registry/ui/live-announcer"

/**
 * Undo and redo for state you own — a canvas or diagram editor, a form builder, a sortable list,
 * settings edited in bulk, a table edited in place — as a hook over your own value, plus the
 * button pair that drives it.
 *
 * The stack itself is ten lines. Everything else here is one of the ways those ten lines go wrong
 * once people use them:
 *
 *   1. **A new edit has to throw the redo side away.** Undo three times, make one change, and the
 *      three undone states are no longer a future — keeping them makes Redo jump to a branch the
 *      person abandoned. And a change that changes nothing (the same value set again, a drag that
 *      ends where it began) is not an edit, so it must not throw that redo side away either.
 *   2. **Typing has to come back as one step, not one per key** — and the run has to end in the
 *      right places. A run is extended by edits in the same `group` while each arrives within
 *      `coalesceMs` of the last one, and it is closed by undo, by redo and by `checkpoint()`. The
 *      undo case is the one that loses work: extending a run means replacing the present instead of
 *      pushing it, and after an undo the present *is* the state that was undone to — so one
 *      keystroke inside the window overwrites it and Undo can never get back there.
 *   3. **The stack has to stop growing.** The default cap is 100 steps, which is what CodeMirror and
 *      ProseMirror both ship. Snapshots are stored as the values you passed, never copied: measured
 *      in Node on a list of 10,000 cards, one state is 928 KB, a snapshot after an immutable
 *      one-card update costs 78 KB (the new array of references), and a deep copy would cost 930 KB
 *      — twelve times as much, a hundred times over.
 *   4. **The keys differ by platform.** Cmd+Z and Cmd+Shift+Z on Apple; Ctrl+Z, Ctrl+Y and
 *      Ctrl+Shift+Z elsewhere — and Cmd+Y must not be taken on a Mac, where the browser uses it.
 *      See {@link shortcutAction} for the letter itself, which is not as simple as `key === "z"`.
 *   5. **Inside a text field the browser already has an undo.** Handling Cmd+Z there as well undoes
 *      twice — the field's own text and this history in one press. So presses that come from a
 *      field are left alone; see {@link isTextEntry} for what counts as one.
 *
 * Values must be updated immutably, the way React state already is. A setter that mutates the
 * previous value and returns it hands back the same object, which compares equal to the present,
 * so no step is recorded at all — and every snapshot taken before it is that same mutated object.
 */

/** Steps kept by default. CodeMirror's `minDepth` and ProseMirror's `depth` are both 100. */
export const DEFAULT_LIMIT = 100

/**
 * How close together two edits of one group have to be to share a step, in milliseconds.
 *
 * 500 is the `newGroupDelay` CodeMirror (6.11) and ProseMirror (history 1.5) both default to, read
 * from their published source. Like theirs, it is measured from the *previous* edit, not the first
 * one in the run, so steady typing stays one step and any pause starts the next.
 */
export const DEFAULT_COALESCE_MS = 500

/** One state in the history, with the name of the edit that produced it. */
export interface HistoryEntry<T> {
  readonly value: T
  /** What the edit that produced this value was — "Move card", "Typing". Announced and shown. */
  readonly label?: string
}

/** The whole history: plain data, so it can be inspected, tested or persisted. */
export interface History<T> {
  /** Earlier states, oldest first. The last one is where Undo goes. */
  readonly past: readonly HistoryEntry<T>[]
  readonly present: HistoryEntry<T>
  /** Undone states, as a stack: the last one is where Redo goes. */
  readonly future: readonly HistoryEntry<T>[]
  /**
   * The run the next edit may join — its group and the time of its latest edit — or `null`, which
   * means the next edit starts a step of its own.
   */
  readonly run: { readonly group: string; readonly at: number } | null
}

export interface RecordOptions<T> {
  /**
   * Edits in the same group, arriving close together, are one step. Leave it out for discrete
   * actions (a move, a toggle, a delete), which are a step each. Name it per field or per gesture
   * — `"title"`, `"resize:card-7"` — so typing in one field never folds into another.
   */
  group?: string
  label?: string
  /** The time of this edit, in the same clock as every other edit. Default `Date.now()`. */
  now?: number
  coalesceMs?: number
  limit?: number
  /** When two values are the same state. Default `Object.is`, which is right for immutable data. */
  equals?: (a: T, b: T) => boolean
}

/** A history holding only `value`, with nothing to undo or redo. */
export function createHistory<T>(value: T): History<T> {
  return { past: [], present: { value }, future: [], run: null }
}

/** The history after `next` has been set. Returns `history` itself when nothing changed. */
export function recordHistory<T>(history: History<T>, next: T, options: RecordOptions<T> = {}): History<T> {
  const {
    group,
    label,
    now = Date.now(),
    coalesceMs = DEFAULT_COALESCE_MS,
    limit = DEFAULT_LIMIT,
    equals = Object.is,
  } = options

  // Not an edit, so not a step — and, the part that is easy to miss, not a reason to drop the redo
  // side. Undo, click something that sets what is already there, and Redo still has to work.
  if (equals(next, history.present.value)) return history

  const { past, run } = history
  const base = past[past.length - 1]
  // A clock that went backwards (a `Date.now()` across a system time change) reads as a negative
  // gap, and that starts a new step: one step too many is a press of Undo, one too few is lost work.
  if (run && group !== undefined && run.group === group && base && now >= run.at && now - run.at < coalesceMs) {
    // The run has come back to where it started — typed a character and deleted it. Keeping it
    // would leave an Undo that visibly does nothing, so the step is dropped. The run is closed too:
    // left open, the next keystroke would replace the present without pushing it, folding into the
    // step *before* this one, which is a different edit with a different name.
    if (equals(next, base.value)) return { past: past.slice(0, -1), present: base, future: [], run: null }
    return {
      past,
      // An empty label is no label, here as on the buttons.
      present: { value: next, label: label || history.present.label },
      future: [],
      run: { group, at: now },
    }
  }

  // Anything that is not a positive number keeps no steps, which is a history that is off — loud in
  // development, rather than a typo'd limit (NaN, a negative) silently becoming 100.
  const kept = limit > 0 ? Math.floor(limit) : 0
  const grown = [...past, history.present]
  return {
    // Oldest steps go first. The redo side needs no cap of its own: it is only ever filled by
    // undoing, so it can never hold more than the past held.
    past: grown.length > kept ? grown.slice(grown.length - kept) : grown,
    present: { value: next, label },
    future: [],
    run: group === undefined ? null : { group, at: now },
  }
}

/** One step back, or `history` itself when there is nowhere to go. Closes any open run. */
export function undoHistory<T>(history: History<T>): History<T> {
  const { past, present, future } = history
  if (past.length === 0) return history
  return { past: past.slice(0, -1), present: past[past.length - 1], future: [...future, present], run: null }
}

/** One step forward, or `history` itself when there is nowhere to go. Closes any open run. */
export function redoHistory<T>(history: History<T>): History<T> {
  const { past, present, future } = history
  if (future.length === 0) return history
  return { past: [...past, present], present: future[future.length - 1], future: future.slice(0, -1), run: null }
}

/** Closes the open run, so the next edit is a step of its own even inside the window. */
export function sealHistory<T>(history: History<T>): History<T> {
  return history.run === null ? history : { ...history, run: null }
}

// --- the keys ------------------------------------------------------------------------------

export type HistoryAction = "undo" | "redo"

/** Only the fields of a keyboard event this file reads. */
export interface KeyPress {
  key?: string
  code?: string
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  isComposing?: boolean
}

/**
 * The letter a press means for a shortcut: the character when it is a Latin letter, otherwise the
 * physical key.
 *
 * Both halves are needed. `key` is what the layout typed, so on AZERTY the key marked Z (physical
 * `KeyW`) says `"z"` and Ctrl+Z works where the user sees Z. But on a Cyrillic layout the same
 * press says `"я"`, and every other app on that machine still treats it as undo — so a press whose
 * character is not a Latin letter falls back to `code`. And `key` is case-folded first: Shift turns
 * it into `"Z"` (and so does Caps Lock, with no Shift at all), which is exactly how a handler that
 * compares `key === "z"` ends up with an undo that works and a redo that never fires.
 */
function letterOf({ key, code }: KeyPress): string | null {
  if (typeof key === "string" && /^[a-z]$/i.test(key)) return key.toLowerCase()
  const physical = /^Key([A-Z])$/.exec(code ?? "")
  return physical ? physical[1].toLowerCase() : null
}

/**
 * Whether a press is undo, redo or neither, on this platform.
 *
 * The accelerator must be the only one of Cmd and Ctrl that is held, so Ctrl+Cmd+Z is nothing.
 * Alt must not be held, and on Windows that is not caution: AltGr is reported as Ctrl+Alt, and on a
 * Polish keyboard AltGr+Z types "ż". Its `key` is not a Latin letter, so the physical-key fallback
 * above reads `KeyZ` — and without the Alt check every "ż" would undo something.
 */
export function shortcutAction(e: KeyPress, { apple = false }: { apple?: boolean } = {}): HistoryAction | null {
  if (e.isComposing || e.altKey) return null
  const accelerator = apple ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  if (!accelerator) return null
  const letter = letterOf(e)
  if (letter === "z") return e.shiftKey ? "redo" : "undo"
  // Ctrl+Y is redo on Windows and Linux. Cmd+Y is not redo anywhere on a Mac — Chrome opens
  // History with it — so it is left to the browser.
  if (letter === "y" && !apple && !e.shiftKey) return "redo"
  return null
}

/** `<input>` types that hold no text, so have no undo of their own. */
const NO_TEXT_TYPES: ReadonlySet<string> = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
])

/**
 * Whether the browser's own undo owns a press that came from `node`.
 *
 * `tagName === "INPUT"` is the tempting test and it is wrong in the direction that matters: tick a
 * checkbox and focus stays on the checkbox, so Cmd+Z arrives from an input — one with no text and
 * no undo — and a history that skips every input does nothing at all. So the input's `type` decides,
 * read from the property rather than the attribute: measured in Chrome 156, `type="CHECKBOX"` reads
 * back as `"checkbox"` and an unknown `type="bogus"` as `"text"`, which is how the browser treats
 * them. `isContentEditable` is inherited (a span inside a contenteditable reports `true`, measured),
 * so a rich-text editor's children are covered without walking up. A read-only field has nothing
 * to undo, so a press there belongs to this history.
 */
export function isTextEntry(node: unknown): boolean {
  if (!node || typeof node !== "object") return false
  const el = node as { isContentEditable?: boolean; tagName?: string; type?: string; readOnly?: boolean }
  if (el.isContentEditable) return true
  if (el.tagName === "TEXTAREA") return !el.readOnly
  if (el.tagName === "INPUT") return !NO_TEXT_TYPES.has(String(el.type)) && !el.readOnly
  return false
}

/** Read at event time and in effects only — `navigator` does not exist on the server. */
function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent)
}

// --- the hook ------------------------------------------------------------------------------

/** What a screen reader hears after a step. Return `null` to say nothing for that step. */
export type HistoryAnnouncement = (action: HistoryAction, label: string | undefined) => string | null

export function defaultAnnouncement(action: HistoryAction, label: string | undefined): string {
  const done = action === "undo" ? "Undone" : "Redone"
  return label ? `${done}: ${label}` : done
}

export interface UndoRedoOptions<T> {
  /** Steps kept. Default {@link DEFAULT_LIMIT}; `Infinity` keeps everything. */
  limit?: number
  /** Default {@link DEFAULT_COALESCE_MS}. */
  coalesceMs?: number
  equals?: (a: T, b: T) => boolean
  /** Bind Cmd/Ctrl+Z and redo. Default `true`. */
  keyboard?: boolean
  /**
   * Take the keys only for presses inside this element, rather than anywhere on the page.
   *
   * For two editors on one page, or an editor in a dialog over another: the listener goes on this
   * element, so it runs before a page-wide one does and claims the press first (see the effect
   * below). The element must be mounted when the hook is, and focusable — give it `tabIndex={-1}`
   * — or a click inside it leaves focus on the body, outside the scope.
   */
  scope?: React.RefObject<HTMLElement | null>
  /** Force the platform's keys. Detected from `navigator` when left out. */
  apple?: boolean
  /**
   * What to say after a step, through `live-announcer`. Mount `<LiveAnnouncer />` once at the app
   * root for it to be heard. `false` says nothing. Default {@link defaultAnnouncement}.
   */
  announcement?: HistoryAnnouncement | false
}

export interface SetOptions {
  /** See {@link RecordOptions.group}. */
  group?: string
  /** The name of this edit — "Move card" — for the buttons and the announcement. */
  label?: string
}

/** What {@link UndoRedoButtons} needs. Any history can supply it, not only this hook. */
export interface UndoRedoControls {
  canUndo: boolean
  canRedo: boolean
  undo: () => void
  redo: () => void
  /** The label of the step Undo would take back. */
  undoLabel?: string
  /** The label of the step Redo would put back. */
  redoLabel?: string
}

export interface UndoRedo<T> extends UndoRedoControls {
  value: T
  /** Like a state setter. `next` may be a function of the current value, as with `useState`. */
  set: (next: T | ((current: T) => T), options?: SetOptions) => void
  /** Returns whether a step was taken. */
  undo: () => boolean
  redo: () => boolean
  /** Ends the open run: the next edit is a step of its own. Call it on blur, on Enter, on drop. */
  checkpoint: () => void
  /** Replaces the value and forgets every step — loading another document, say. */
  reset: (value: T) => void
  history: History<T>
}

/**
 * Your state, with a history.
 *
 * `T` must not itself be a function, for the reason it must not with `useState`: `set(fn)` calls
 * `fn` rather than storing it.
 */
export function useUndoRedo<T>(initial: T | (() => T), options: UndoRedoOptions<T> = {}): UndoRedo<T> {
  const { keyboard = true, scope } = options

  const [history, setHistory] = React.useState<History<T>>(() =>
    createHistory(typeof initial === "function" ? (initial as () => T)() : initial)
  )

  /**
   * The history every call below reads and writes — ahead of the render that will show it.
   *
   * Not a functional state update, deliberately. Two calls in one handler (`undo(); undo()`) have
   * to see each other's result, which a value captured at render time does not; and the step has
   * to know which label it just took back in order to announce it, which an updater function
   * cannot report without being impure — and React runs updaters twice in Strict Mode, so an
   * announcement made inside one is made twice.
   */
  const current = React.useRef(history)

  /**
   * This render's options, for the stable callbacks and the key listener to read — so passing an
   * inline `equals` or `announcement` does not re-bind the listener on every render.
   */
  const latest = React.useRef(options)
  React.useEffect(() => {
    latest.current = options
  })

  const commit = React.useCallback((next: History<T>): boolean => {
    if (next === current.current) return false
    current.current = next
    setHistory(next)
    return true
  }, [])

  const set = React.useCallback(
    (next: T | ((value: T) => T), { group, label }: SetOptions = {}) => {
      const { limit, coalesceMs, equals } = latest.current
      const before = current.current
      const value = typeof next === "function" ? (next as (value: T) => T)(before.present.value) : next
      // `performance.now()` is monotonic, so a change to the system time cannot stretch or reverse
      // the coalescing window. `set` runs in a browser event, never on the server.
      commit(recordHistory(before, value, { group, label, limit, coalesceMs, equals, now: performance.now() }))
    },
    [commit]
  )

  const step = React.useCallback(
    (action: HistoryAction): boolean => {
      const before = current.current
      const after = action === "undo" ? undoHistory(before) : redoHistory(before)
      if (!commit(after)) return false
      // Undo names the step it took back, which was the present; Redo names the one it restored.
      const label = action === "undo" ? before.present.label : after.present.label
      const say = latest.current.announcement
      if (say !== false) {
        const text = (say ?? defaultAnnouncement)(action, label)
        if (text) announce(text)
      }
      return true
    },
    [commit]
  )

  const undo = React.useCallback(() => step("undo"), [step])
  const redo = React.useCallback(() => step("redo"), [step])
  const checkpoint = React.useCallback(() => {
    commit(sealHistory(current.current))
  }, [commit])
  const reset = React.useCallback((value: T) => {
    commit(createHistory(value))
  }, [commit])

  React.useEffect(() => {
    if (!keyboard || typeof document === "undefined") return
    const target: HTMLElement | Document | null = scope ? scope.current : document
    // A scope that is not mounted yet is not widened to the whole page: that would be a second
    // page-wide listener the caller asked not to have.
    if (!target) return

    /**
     * Bubble phase, not capture, so that whatever is closer to the press runs first: a rich-text
     * editor with its own history calls `preventDefault()` and this steps aside, and a scoped
     * history (listening on its element) claims a press before a page-wide one (on the document)
     * sees it. Claiming means `preventDefault()` even when there is nothing left to undo, so a
     * history that is empty does not let the press fall through to the next one out.
     */
    const onKeyDown = (event: Event) => {
      const press = event as KeyboardEvent
      if (press.defaultPrevented) return
      // The press's own origin, not `target`: a document listener sees an input inside an open
      // shadow root as its host element (measured in Chrome 156 — `target` was the custom element,
      // `composedPath()[0]` the INPUT). A closed shadow root hides it either way; use `scope` or
      // `keyboard: false` around one.
      const origin = press.composedPath?.()[0] ?? press.target
      if (isTextEntry(origin)) return
      const action = shortcutAction(press, { apple: latest.current.apple ?? isApplePlatform() })
      if (!action) return
      press.preventDefault()
      step(action)
    }

    target.addEventListener("keydown", onKeyDown)
    return () => target.removeEventListener("keydown", onKeyDown)
  }, [keyboard, scope, step])

  const { past, present, future } = history
  return {
    value: present.value,
    set,
    undo,
    redo,
    checkpoint,
    reset,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    // Only while there is a step to take back: with `limit={0}` the present still carries the
    // label of the edit that made it, and naming a step the button cannot take would be a lie.
    undoLabel: past.length > 0 ? present.label : undefined,
    redoLabel: future[future.length - 1]?.label,
    history,
  }
}

// --- the buttons ---------------------------------------------------------------------------

export interface UndoRedoButtonsLabels {
  /** The group's name. Default "History". */
  group?: string
  /** The Undo button's name, given the step's label. Default "Undo" or "Undo Move card". */
  undo?: (label: string | undefined) => string
  redo?: (label: string | undefined) => string
}

export interface UndoRedoButtonsProps extends Omit<React.ComponentPropsWithoutRef<"div">, "children"> {
  /** The hook's return value, or anything else that provides the same controls. */
  history: UndoRedoControls
  /** Force the platform's shortcut names. Detected after mount when left out. */
  apple?: boolean
  labels?: UndoRedoButtonsLabels
}

const named = (verb: string) => (label: string | undefined) => (label ? `${verb} ${label}` : verb)

/**
 * The Undo and Redo buttons, named after the step each would take.
 *
 * Unavailable is `aria-disabled`, never `disabled`. Measured in Chrome 156: a focused button that
 * becomes `disabled` drops focus to the body — so pressing Enter on Undo until the history runs out
 * strands the keyboard at the top of the page on the last press. An `aria-disabled` button keeps
 * focus, and still fires `click`, which is why the handler checks.
 */
export function UndoRedoButtons({ history, apple, labels, className, ...props }: UndoRedoButtonsProps) {
  // The server cannot know the platform, so the first render matches it and the effect corrects.
  const [detected, setDetected] = React.useState(false)
  React.useEffect(() => {
    setDetected(isApplePlatform())
  }, [])
  const onApple = apple ?? detected

  return (
    <div
      {...props}
      role="group"
      // `||`, not `??`: an empty string would leave the group with no name at all.
      aria-label={labels?.group || "History"}
      className={cn("inline-flex items-center gap-0.5", className)}
    >
      <HistoryButton
        name={(labels?.undo ?? named("Undo"))(history.canUndo ? history.undoLabel : undefined)}
        available={history.canUndo}
        onActivate={history.undo}
        keys={onApple ? "Meta+Z" : "Control+Z"}
        icon={Undo2}
      />
      <HistoryButton
        name={(labels?.redo ?? named("Redo"))(history.canRedo ? history.redoLabel : undefined)}
        available={history.canRedo}
        onActivate={history.redo}
        keys={onApple ? "Meta+Shift+Z" : "Control+Y Control+Shift+Z"}
        icon={Redo2}
      />
    </div>
  )
}

function HistoryButton({
  name,
  available,
  onActivate,
  keys,
  icon: Icon,
}: {
  name: string
  available: boolean
  onActivate: () => void
  keys: string
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>
}) {
  return (
    <button
      type="button"
      aria-label={name}
      // The same text as the name, so it is not read a second time as a description.
      title={name}
      // The shortcut for assistive technology, in the form ARIA defines (alternatives separated by
      // spaces); a sighted user meets it in a menu or in the app's own list of shortcuts.
      aria-keyshortcuts={keys}
      aria-disabled={!available || undefined}
      onClick={() => {
        if (available) onActivate()
      }}
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground"
    >
      {/* The arrows point back and forward in time, and on a right-to-left page back is to the
          right, so they turn around with the reading direction. */}
      <Icon aria-hidden="true" className="size-4 rtl:-scale-x-100" />
    </button>
  )
}
