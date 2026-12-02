// undo-redo has one job — put the state back the way it was — and every case below is written to
// fail against a version that looks right and puts it back somewhere else:
//
//   - a new edit that keeps the redo side, so Redo jumps to a branch the person abandoned;
//   - a no-op set (the same value again) that clears the redo side anyway;
//   - a coalescing run left open by undo, so the next keystroke overwrites the state just undone to;
//   - a run that cancelled itself out (type, delete) left as a step that visibly does nothing, or
//     closed without closing the run, so the next keystroke folds into the step before it;
//   - a window measured from the first edit of a run instead of the previous one;
//   - `key === "z"`, which never sees Shift+Z as "Z", so redo never fires;
//   - a physical-key fallback without the Alt check, so AltGr+Z ("ż" on a Polish keyboard) undoes;
//   - Cmd+Y taken as redo on a Mac, where Chrome uses it for History;
//   - a text-field check that skips every <input>, so Cmd+Z after ticking a checkbox does nothing;
//   - `event.target` instead of the composed origin, so a field inside a shadow root undoes twice;
//   - `disabled` instead of `aria-disabled` on the buttons, which drops focus to the body;
//   - an undo label shown for a step the button cannot take.
//
// What the harness sees is the call and the tree: "it asked for preventDefault", "it announced
// this", "the button carries aria-disabled". Whether a browser then moved focus is a browser's.
import { test } from "node:test"
import assert from "node:assert/strict"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

import { loadComponent, render, walk, byTag } from "./_react-harness.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")

const said = []
const icon = (name) => {
  const Icon = () => null
  Icon.displayName = name
  return Icon
}

const {
  DEFAULT_LIMIT,
  DEFAULT_COALESCE_MS,
  createHistory,
  recordHistory,
  undoHistory,
  redoHistory,
  sealHistory,
  shortcutAction,
  isTextEntry,
  defaultAnnouncement,
  useUndoRedo,
  UndoRedoButtons,
} = loadComponent(join(ROOT, "registry/ui/undo-redo.tsx"), {
  stubs: {
    "lucide-react": { Undo2: icon("Undo2"), Redo2: icon("Redo2") },
    "@/registry/ui/live-announcer": { announce: (text) => said.push(text) },
  },
})

// --- helpers ------------------------------------------------------------------------------------

/** Records `values` in order, one step each unless `group` and `at` say otherwise. */
function build(initial, edits) {
  let h = createHistory(initial)
  for (const edit of edits) {
    const { value, ...options } = typeof edit === "object" && edit !== null && "value" in edit ? edit : { value: edit }
    h = recordHistory(h, value, options)
  }
  return h
}

const values = (entries) => entries.map((entry) => entry.value)

/** Walks back with undo until there is nowhere left, returning every value visited. */
function walkBack(h) {
  const seen = [h.present.value]
  for (let next = undoHistory(h); next !== h; h = next, next = undoHistory(h)) seen.push(next.present.value)
  return seen
}

/** Runs `fn` with `navigator` reporting `platform`, restoring the real one however it ends. */
function withPlatform(platform, fn) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator")
  Object.defineProperty(globalThis, "navigator", {
    value: { platform, userAgent: "" },
    configurable: true,
    writable: true,
  })
  try {
    return fn()
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor)
    else delete globalThis.navigator
  }
}

/** Runs `fn` in a runtime with no `navigator`, which is the server's. */
function withoutNavigator(fn) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator")
  delete globalThis.navigator
  try {
    return fn()
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor)
  }
}

/** Runs `fn` with `performance.now()` reading `clock.t`. */
function withClock(clock, fn) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "performance")
  Object.defineProperty(globalThis, "performance", {
    value: { now: () => clock.t },
    configurable: true,
    writable: true,
  })
  try {
    return fn()
  } finally {
    Object.defineProperty(globalThis, "performance", descriptor)
  }
}

/** A node a press can come from. */
const node = (fields = {}) => ({ tagName: "DIV", isContentEditable: false, ...fields })

/** A keydown as the listener receives it, recording what the listener asked of it. */
function press(fields, { origin = node(), path, prevented = false } = {}) {
  const event = {
    key: "z",
    code: "KeyZ",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    ...fields,
    target: origin,
    defaultPrevented: prevented,
    preventions: 0,
    composedPath: () => path ?? [origin],
    preventDefault() {
      event.preventions += 1
      event.defaultPrevented = true
    },
  }
  return event
}

/**
 * Something a listener can be added to. `deliver` hands a press to the most recent `keydown`
 * listener only: the harness re-runs effects on every render pass without running the previous
 * cleanup (a pass is not a commit), so older registrations from the same instance pile up here
 * where React would have removed them.
 */
function listenable(extra = {}) {
  const listeners = []
  return {
    ...extra,
    listeners,
    addEventListener: (type, fn, options) => listeners.push({ type, fn, options }),
    removeEventListener: (type, fn) => {
      const at = listeners.findIndex((l) => l.type === type && l.fn === fn)
      if (at !== -1) listeners.splice(at, 1)
    },
    deliver(event) {
      const mine = listeners.filter((l) => l.type === "keydown")
      mine[mine.length - 1]?.fn(event)
      return event
    },
  }
}

function withDocument(doc, fn) {
  const had = "document" in globalThis
  const previous = globalThis.document
  globalThis.document = doc
  try {
    return fn()
  } finally {
    if (had) globalThis.document = previous
    else delete globalThis.document
  }
}

/** Renders the hook and hands back a live view of what it returned. */
function mountHook(initial, options) {
  const box = { current: null }
  const Probe = (props) => {
    box.current = useUndoRedo(props.initial, props.options)
    return null
  }
  const rendered = render(Probe, { initial, options })
  return {
    get h() {
      return box.current
    },
    rerender: () => rendered.rerender(),
    unmount: () => rendered.unmount(),
  }
}

// --- the stack ----------------------------------------------------------------------------------

test("defaults are the ones CodeMirror and ProseMirror ship", () => {
  assert.equal(DEFAULT_LIMIT, 100)
  assert.equal(DEFAULT_COALESCE_MS, 500)
})

test("a fresh history has nothing to undo or redo, and stepping it returns the same object", () => {
  const h = createHistory("a")
  assert.deepEqual(h, { past: [], present: { value: "a" }, future: [], run: null })
  assert.equal(undoHistory(h), h)
  assert.equal(redoHistory(h), h)
})

test("undo and redo walk the steps in both directions, carrying each step's label", () => {
  let h = build(0, [{ value: 1, label: "one" }, { value: 2, label: "two" }, { value: 3, label: "three" }])
  assert.deepEqual(values(h.past), [0, 1, 2])
  h = undoHistory(h)
  assert.deepEqual([h.present.value, h.present.label], [2, "two"])
  assert.deepEqual(values(h.future), [3])
  h = undoHistory(h)
  assert.deepEqual(values(h.future), [3, 2], "the redo stack's last entry is the next redo")
  h = redoHistory(h)
  assert.deepEqual([h.present.value, h.present.label], [2, "two"])
  h = redoHistory(h)
  assert.deepEqual([h.present.value, h.present.label], [3, "three"])
  assert.deepEqual(values(h.past), [0, 1, 2])
  assert.equal(redoHistory(h), h)
})

test("a new edit after an undo throws the redo side away", () => {
  let h = build("a", ["b", "c", "d"])
  h = undoHistory(undoHistory(h))
  assert.deepEqual(values(h.future), ["d", "c"])
  h = recordHistory(h, "x")
  assert.deepEqual(values(h.future), [])
  assert.equal(redoHistory(h), h)
  assert.deepEqual(walkBack(h), ["x", "b", "a"])
})

test("setting what is already there is not an edit — and does not cost the redo side", () => {
  let h = undoHistory(build("a", ["b"]))
  const same = recordHistory(h, "a")
  assert.equal(same, h, "the same object back, so nothing re-renders")
  assert.equal(redoHistory(same).present.value, "b")
})

test("equals decides what counts as the same state", () => {
  const deep = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const h = build({ x: 1 }, [])
  assert.notEqual(recordHistory(h, { x: 1 }), h, "Object.is sees a new object as an edit")
  assert.equal(recordHistory(h, { x: 1 }, { equals: deep }), h)
})

// --- coalescing ---------------------------------------------------------------------------------

test("edits in one group inside the window are one step, measured from the previous edit", () => {
  // 0, 400, 800, 1200: every gap is 400, but the run spans 1200 — a window measured from the first
  // edit would have split it after 500.
  const h = build("", [
    { value: "h", group: "t", now: 0 },
    { value: "he", group: "t", now: 400 },
    { value: "hel", group: "t", now: 800 },
    { value: "hell", group: "t", now: 1200 },
  ])
  assert.deepEqual(values(h.past), [""])
  assert.equal(h.present.value, "hell")
  assert.deepEqual(h.run, { group: "t", at: 1200 })
})

test("the window is exclusive at its edge: a gap of exactly coalesceMs starts a new step", () => {
  const at = (gap) =>
    build("", [
      { value: "a", group: "t", now: 1000 },
      { value: "ab", group: "t", now: 1000 + gap, coalesceMs: 300 },
    ])
  assert.deepEqual(values(at(299).past), [""])
  assert.deepEqual(values(at(300).past), ["", "a"])
})

test("two edits at the same instant join: a gap of zero is inside the window", () => {
  const h = build("", [
    { value: "a", group: "t", now: 1000 },
    { value: "ab", group: "t", now: 1000 },
  ])
  assert.deepEqual(values(h.past), [""])
})

test("a different group, or no group at all, is a step of its own", () => {
  const two = build("", [
    { value: "a", group: "title", now: 0 },
    { value: "ab", group: "body", now: 1 },
  ])
  assert.deepEqual(values(two.past), ["", "a"])
  const discrete = build(0, [
    { value: 1, now: 0 },
    { value: 2, now: 0 },
  ])
  assert.deepEqual(values(discrete.past), [0, 1])
  assert.equal(discrete.run, null)
})

test("a clock that went backwards starts a new step instead of joining", () => {
  const h = build("", [
    { value: "a", group: "t", now: 1000 },
    { value: "ab", group: "t", now: 999 },
  ])
  assert.deepEqual(values(h.past), ["", "a"])
})

test("after an undo, the next keystroke inside the window does not overwrite the undone-to state", () => {
  let h = build("", [{ value: "abc", group: "t", now: 0, label: "Typing" }])
  h = undoHistory(h)
  assert.equal(h.present.value, "")
  assert.equal(h.run, null, "undo closes the run")
  h = recordHistory(h, "x", { group: "t", now: 100 })
  assert.deepEqual(walkBack(h), ["x", ""], "the empty state is still one undo away")
})

test("after a redo, the next keystroke inside the window does not overwrite the redone state", () => {
  let h = build("", [{ value: "a", group: "t", now: 0 }])
  h = redoHistory(undoHistory(h))
  assert.equal(h.run, null)
  h = recordHistory(h, "ab", { group: "t", now: 50 })
  assert.deepEqual(walkBack(h), ["ab", "a", ""])
})

test("sealHistory closes the run, and leaves a closed history untouched", () => {
  let h = build("", [{ value: "a", group: "t", now: 0 }])
  const sealed = sealHistory(h)
  assert.equal(sealed.run, null)
  assert.equal(sealHistory(sealed), sealed)
  h = recordHistory(sealed, "ab", { group: "t", now: 10 })
  assert.deepEqual(walkBack(h), ["ab", "a", ""])
})

test("a run that comes back to where it started is dropped, and the next edit starts fresh", () => {
  let h = build(0, [{ value: 1, label: "one" }])
  h = recordHistory(h, 2, { group: "g", now: 0, label: "drag" })
  h = recordHistory(h, 1, { group: "g", now: 100 })
  assert.deepEqual(values(h.past), [0], "no step that does nothing")
  assert.deepEqual([h.present.value, h.present.label], [1, "one"], "back on the step it started from")
  assert.equal(h.run, null)
  // Still inside the window and in the same group: left open, this would replace the present (1)
  // without pushing it, folding into "one" — and Undo would go from 5 straight to 0.
  h = recordHistory(h, 5, { group: "g", now: 200 })
  assert.deepEqual(walkBack(h), [5, 1, 0])
})

test("dropping a cancelled run takes off exactly one step, however long the past is", () => {
  let h = build(0, [1, 2, 3, 4])
  h = recordHistory(h, 9, { group: "g", now: 0 })
  h = recordHistory(h, 4, { group: "g", now: 10 })
  assert.deepEqual(values(h.past), [0, 1, 2, 3])
  assert.equal(h.present.value, 4)
})

test("the newest label in a run names the step, and a run without labels keeps the first", () => {
  const h = build("", [
    { value: "a", group: "w", now: 0, label: "Resize to 200px" },
    { value: "ab", group: "w", now: 10, label: "Resize to 240px" },
    { value: "abc", group: "w", now: 20 },
  ])
  assert.equal(h.present.label, "Resize to 240px")
  // An empty label is no label, the same reading the buttons give it.
  assert.equal(recordHistory(h, "abcd", { group: "w", now: 30, label: "" }).present.label, "Resize to 240px")
})

// --- the cap ------------------------------------------------------------------------------------

test("the oldest steps are dropped past the limit", () => {
  const h = build(0, [1, 2, 3, 4, 5].map((value) => ({ value, limit: 3 })))
  assert.deepEqual(values(h.past), [2, 3, 4])
  assert.deepEqual(walkBack(h), [5, 4, 3, 2])
})

test("the limit counts steps exactly: at the limit nothing is dropped", () => {
  const h = build(0, [1, 2, 3].map((value) => ({ value, limit: 3 })))
  assert.deepEqual(values(h.past), [0, 1, 2])
})

test("limit 0 keeps no history, and so does anything that is not a positive number", () => {
  for (const limit of [0, -1, Number.NaN, 0.5]) {
    const h = build(0, [{ value: 1, limit }, { value: 2, limit }])
    assert.deepEqual(values(h.past), [], `limit ${limit}`)
    assert.equal(h.present.value, 2)
  }
})

test("a fractional limit rounds down, and Infinity keeps everything", () => {
  assert.equal(build(0, [1, 2, 3, 4].map((value) => ({ value, limit: 2.9 }))).past.length, 2)
  assert.equal(build(0, [1, 2, 3, 4].map((value) => ({ value, limit: Infinity }))).past.length, 4)
})

test("the default limit is applied when none is given", () => {
  let h = createHistory(0)
  for (let i = 1; i <= DEFAULT_LIMIT + 5; i++) h = recordHistory(h, i)
  assert.equal(h.past.length, DEFAULT_LIMIT)
  assert.equal(h.past[0].value, 5)
})

// --- the keys -----------------------------------------------------------------------------------

const k = (fields) => ({ key: "z", code: "KeyZ", ...fields })

test("Apple: Cmd+Z undoes and Cmd+Shift+Z redoes, whatever case the key reports", () => {
  const apple = { apple: true }
  assert.equal(shortcutAction(k({ metaKey: true }), apple), "undo")
  assert.equal(shortcutAction(k({ metaKey: true, shiftKey: true, key: "Z" }), apple), "redo")
  assert.equal(shortcutAction(k({ metaKey: true, shiftKey: true, key: "z" }), apple), "redo")
  // Caps Lock: an upper-case key with no Shift held is still undo.
  assert.equal(shortcutAction(k({ metaKey: true, key: "Z" }), apple), "undo")
})

test("Apple: Ctrl+Z is not undo, Cmd+Y is not redo, and Cmd with Ctrl is nothing", () => {
  const apple = { apple: true }
  assert.equal(shortcutAction(k({ ctrlKey: true }), apple), null)
  assert.equal(shortcutAction(k({ metaKey: true, key: "y", code: "KeyY" }), apple), null)
  assert.equal(shortcutAction(k({ metaKey: true, ctrlKey: true }), apple), null)
})

test("elsewhere: Ctrl+Z undoes, Ctrl+Y and Ctrl+Shift+Z redo, and Cmd is not the accelerator", () => {
  assert.equal(shortcutAction(k({ ctrlKey: true })), "undo")
  assert.equal(shortcutAction(k({ ctrlKey: true, key: "y", code: "KeyY" })), "redo")
  assert.equal(shortcutAction(k({ ctrlKey: true, shiftKey: true, key: "Z" })), "redo")
  assert.equal(shortcutAction(k({ ctrlKey: true, shiftKey: true, key: "Y", code: "KeyY" })), null)
  assert.equal(shortcutAction(k({ metaKey: true })), null)
  assert.equal(shortcutAction(k({ ctrlKey: true, metaKey: true })), null)
  assert.equal(shortcutAction(k({})), null, "a bare z is typing, not a shortcut")
})

test("the layout's letter wins, and the physical key stands in only for a non-Latin letter", () => {
  // AZERTY: the key marked Z sits where QWERTY has W.
  assert.equal(shortcutAction({ ctrlKey: true, key: "z", code: "KeyW" }), "undo")
  assert.equal(shortcutAction({ ctrlKey: true, key: "w", code: "KeyZ" }), null)
  // Cyrillic: the press says "я", and undo is still expected.
  assert.equal(shortcutAction({ ctrlKey: true, key: "я", code: "KeyZ" }), "undo")
  assert.equal(shortcutAction({ ctrlKey: true, key: "н", code: "KeyY" }), "redo")
  // Nothing usable either way.
  assert.equal(shortcutAction({ ctrlKey: true, key: "Unidentified", code: "" }), null)
  assert.equal(shortcutAction({ ctrlKey: true, key: "1", code: "Digit1" }), null)
  assert.equal(shortcutAction({ ctrlKey: true }), null)
})

test("AltGr+Z (Ctrl+Alt, typing ż on a Polish keyboard) is not undo", () => {
  assert.equal(shortcutAction({ ctrlKey: true, altKey: true, key: "ż", code: "KeyZ" }), null)
  assert.equal(shortcutAction(k({ ctrlKey: true, altKey: true })), null)
  assert.equal(shortcutAction(k({ metaKey: true, altKey: true }), { apple: true }), null)
})

test("a press inside an IME composition is not a shortcut", () => {
  assert.equal(shortcutAction(k({ ctrlKey: true, isComposing: true })), null)
})

// --- text fields --------------------------------------------------------------------------------

test("text fields own their undo; checkboxes, buttons and read-only fields do not", () => {
  for (const type of ["text", "search", "email", "url", "password", "number", "tel", "date"]) {
    assert.equal(isTextEntry(node({ tagName: "INPUT", type })), true, type)
  }
  for (const type of ["checkbox", "radio", "range", "button", "submit", "reset", "color", "file", "image", "hidden"]) {
    assert.equal(isTextEntry(node({ tagName: "INPUT", type })), false, type)
  }
  assert.equal(isTextEntry(node({ tagName: "TEXTAREA" })), true)
  assert.equal(isTextEntry(node({ tagName: "TEXTAREA", readOnly: true })), false)
  assert.equal(isTextEntry(node({ tagName: "INPUT", type: "text", readOnly: true })), false)
  assert.equal(isTextEntry(node({ tagName: "SPAN", isContentEditable: true })), true)
  assert.equal(isTextEntry(node({ tagName: "SELECT" })), false)
  assert.equal(isTextEntry(node({ tagName: "BUTTON" })), false)
  assert.equal(isTextEntry(null), false)
  assert.equal(isTextEntry(undefined), false)
  assert.equal(isTextEntry("INPUT"), false)
})

// --- the hook -----------------------------------------------------------------------------------

test("the hook sets, undoes and redoes, and reports what each button would do", () => {
  const view = mountHook(0, { keyboard: false })
  assert.equal(view.h.value, 0)
  assert.equal(view.h.canUndo, false)
  view.h.set(1, { label: "Add card" })
  view.rerender()
  view.h.set((n) => n + 1, { label: "Move card" })
  view.rerender()
  assert.equal(view.h.value, 2)
  assert.deepEqual([view.h.canUndo, view.h.canRedo, view.h.undoLabel], [true, false, "Move card"])
  assert.equal(view.h.undo(), true)
  view.rerender()
  assert.deepEqual([view.h.value, view.h.undoLabel, view.h.redoLabel], [1, "Add card", "Move card"])
  assert.equal(view.h.redo(), true)
  view.rerender()
  assert.equal(view.h.value, 2)
  assert.equal(view.h.redo(), false, "nothing to redo")
  assert.deepEqual(values(view.h.history.past), [0, 1])
})

test("one step is enough to be undoable, and one undone step is enough to be redoable", () => {
  const view = mountHook(0, { keyboard: false })
  view.h.set(1)
  view.rerender()
  assert.deepEqual([view.h.canUndo, view.h.canRedo], [true, false])
  view.h.undo()
  view.rerender()
  assert.deepEqual([view.h.canUndo, view.h.canRedo], [false, true])
})

test("the hook accepts a lazy initial value", () => {
  let calls = 0
  const view = mountHook(() => (calls += 1, "built"), { keyboard: false })
  view.rerender()
  assert.equal(view.h.value, "built")
  assert.equal(calls, 1)
})

test("two calls in one handler see each other, without waiting for a render", () => {
  const view = mountHook("a", { keyboard: false })
  view.h.set("b")
  view.h.set((s) => s + "c")
  assert.equal(view.h.undo(), true)
  assert.equal(view.h.undo(), true)
  assert.equal(view.h.undo(), false)
  view.rerender()
  assert.equal(view.h.value, "a")
  assert.deepEqual(values(view.h.history.future), ["bc", "b"])
})

test("each step is announced once, named after the edit; nothing is said when nothing happened", () => {
  said.length = 0
  const view = mountHook(0, { keyboard: false })
  view.h.undo()
  view.h.set(1, { label: "Move card" })
  view.h.set(2)
  view.h.undo()
  view.h.undo()
  view.h.redo()
  assert.deepEqual(said, ["Undone", "Undone: Move card", "Redone: Move card"])
})

test("the announcement can be replaced, silenced per step, or turned off", () => {
  said.length = 0
  const custom = mountHook(0, {
    keyboard: false,
    announcement: (action, label) => (label ? `${action}: ${label}` : null),
  })
  custom.h.set(1, { label: "移動" })
  custom.h.set(2)
  custom.h.undo()
  custom.h.undo()
  custom.h.redo()
  assert.deepEqual(said, ["undo: 移動", "redo: 移動"], "the action arrives by its own name")

  said.length = 0
  const off = mountHook(0, { keyboard: false, announcement: false })
  off.h.set(1, { label: "x" })
  off.h.undo()
  assert.deepEqual(said, [])
})

test("defaultAnnouncement names the step when it has a name", () => {
  assert.equal(defaultAnnouncement("undo", "Typing"), "Undone: Typing")
  assert.equal(defaultAnnouncement("redo", undefined), "Redone")
})

test("checkpoint ends a run; reset forgets everything", () => {
  const clock = { t: 0 }
  withClock(clock, () => {
    const view = mountHook("", { keyboard: false })
    view.h.set("a", { group: "t" })
    clock.t = 10
    view.h.set("ab", { group: "t" })
    view.rerender()
    assert.deepEqual(values(view.h.history.past), [""], "one run so far")
    view.h.checkpoint()
    clock.t = 20
    view.h.set("abc", { group: "t" })
    view.rerender()
    assert.deepEqual(values(view.h.history.past), ["", "ab"])
    view.h.reset("fresh")
    view.rerender()
    assert.deepEqual(view.h.history, { past: [], present: { value: "fresh" }, future: [], run: null })
  })
})

test("the hook reads coalesceMs, limit and equals from its options", () => {
  const clock = { t: 0 }
  withClock(clock, () => {
    const view = mountHook("", { keyboard: false, coalesceMs: 50, limit: 1, equals: (a, b) => a.trim() === b.trim() })
    view.h.set("a", { group: "t" })
    clock.t = 60
    view.h.set("ab", { group: "t" })
    view.rerender()
    assert.deepEqual(values(view.h.history.past), ["a"], "a new step after 50ms, and only one kept")
    view.h.set("ab  ")
    view.rerender()
    assert.equal(view.h.value, "ab", "equal under the caller's equals")
  })
})

test("with nothing left to take back, no undo label is offered even though the present has one", () => {
  const view = mountHook(0, { keyboard: false, limit: 0 })
  view.h.set(1, { label: "Move card" })
  view.rerender()
  assert.equal(view.h.history.present.label, "Move card")
  assert.equal(view.h.canUndo, false)
  assert.equal(view.h.undoLabel, undefined)
})

// --- the keys, wired ----------------------------------------------------------------------------

test("a matching press anywhere on the page undoes, in the bubble phase, and claims the press", () => {
  const doc = listenable()
  withPlatform("Win32", () =>
    withDocument(doc, () => {
      const view = mountHook(0, {})
      view.h.set(1)
      view.rerender()
      const keydowns = doc.listeners.filter((l) => l.type === "keydown")
      assert.ok(keydowns.length > 0)
      assert.ok(keydowns.every((l) => !l.options), "bubble phase: no capture flag")
      const event = doc.deliver(press({ ctrlKey: true }))
      assert.equal(event.preventions, 1)
      view.rerender()
      assert.equal(view.h.value, 0)
      view.unmount()
    })
  )
})

test("the platform is read at press time: Cmd+Z on a Mac, not Ctrl+Z", () => {
  const doc = listenable()
  withPlatform("MacIntel", () =>
    withDocument(doc, () => {
      const view = mountHook(0, {})
      view.h.set(1)
      view.h.set(2)
      view.rerender()
      assert.equal(doc.deliver(press({ ctrlKey: true })).preventions, 0)
      doc.deliver(press({ metaKey: true }))
      view.rerender()
      assert.equal(view.h.value, 1)
      doc.deliver(press({ metaKey: true, shiftKey: true, key: "Z" }))
      view.rerender()
      assert.equal(view.h.value, 2)
    })
  )
})

test("the apple option overrides detection", () => {
  const doc = listenable()
  withPlatform("MacIntel", () =>
    withDocument(doc, () => {
      const view = mountHook(0, { apple: false })
      view.h.set(1)
      view.rerender()
      doc.deliver(press({ ctrlKey: true }))
      view.rerender()
      assert.equal(view.h.value, 0)
    })
  )
})

test("a press from a text field is left to the browser: not prevented, nothing undone", () => {
  const doc = listenable()
  withPlatform("Win32", () =>
    withDocument(doc, () => {
      const view = mountHook(0, {})
      view.h.set(1)
      view.rerender()
      const event = doc.deliver(press({ ctrlKey: true }, { origin: node({ tagName: "INPUT", type: "text" }) }))
      assert.equal(event.preventions, 0)
      view.rerender()
      assert.equal(view.h.value, 1)
    })
  )
})

test("a press from a ticked checkbox does undo", () => {
  const doc = listenable()
  withPlatform("Win32", () =>
    withDocument(doc, () => {
      const view = mountHook(false, {})
      view.h.set(true, { label: "Show grid" })
      view.rerender()
      doc.deliver(press({ ctrlKey: true }, { origin: node({ tagName: "INPUT", type: "checkbox" }) }))
      view.rerender()
      assert.equal(view.h.value, false)
    })
  )
})

test("the composed origin decides, so a field inside a shadow root is still a field", () => {
  const doc = listenable()
  withPlatform("Win32", () =>
    withDocument(doc, () => {
      const view = mountHook(0, {})
      view.h.set(1)
      view.rerender()
      const host = node({ tagName: "X-FIELD" })
      const inner = node({ tagName: "INPUT", type: "text" })
      const event = doc.deliver(press({ ctrlKey: true }, { origin: host, path: [inner, host] }))
      assert.equal(event.preventions, 0)
      view.rerender()
      assert.equal(view.h.value, 1)
    })
  )
})

test("a press someone closer already handled is left alone", () => {
  const doc = listenable()
  withPlatform("Win32", () =>
    withDocument(doc, () => {
      const view = mountHook(0, {})
      view.h.set(1)
      view.rerender()
      doc.deliver(press({ ctrlKey: true }, { prevented: true }))
      view.rerender()
      assert.equal(view.h.value, 1)
    })
  )
})

test("a matching press is claimed even when there is nothing to undo; anything else is not", () => {
  const doc = listenable()
  withPlatform("Win32", () =>
    withDocument(doc, () => {
      mountHook(0, {})
      assert.equal(doc.deliver(press({ ctrlKey: true })).preventions, 1)
      assert.equal(doc.deliver(press({ ctrlKey: true, key: "s", code: "KeyS" })).preventions, 0)
    })
  )
})

test("a scope takes the listener off the document and onto its element", () => {
  const doc = listenable()
  const element = listenable({ tagName: "DIV" })
  withPlatform("Win32", () =>
    withDocument(doc, () => {
      const view = mountHook(0, { scope: { current: element } })
      view.h.set(1)
      view.rerender()
      assert.equal(doc.listeners.length, 0)
      element.deliver(press({ ctrlKey: true }))
      view.rerender()
      assert.equal(view.h.value, 0)
    })
  )
})

test("a scope that is not mounted listens nowhere, rather than on the whole page", () => {
  const doc = listenable()
  withDocument(doc, () => {
    mountHook(0, { scope: { current: null } })
    assert.equal(doc.listeners.length, 0)
  })
})

test("keyboard: false binds nothing, and unmounting removes what was bound", () => {
  const doc = listenable()
  withDocument(doc, () => {
    mountHook(0, { keyboard: false })
    assert.equal(doc.listeners.length, 0)
    const view = mountHook(0, {})
    assert.ok(doc.listeners.length > 0)
    view.unmount()
    assert.equal(doc.listeners.length, 0)
  })
})

test("rendering without a document binds nothing and does not throw", () => {
  const had = "document" in globalThis
  const previous = globalThis.document
  delete globalThis.document
  try {
    const view = mountHook(0, {})
    assert.equal(view.h.value, 0)
  } finally {
    if (had) globalThis.document = previous
  }
})

// --- the buttons --------------------------------------------------------------------------------

function controls(overrides = {}) {
  const calls = []
  return {
    calls,
    canUndo: true,
    canRedo: false,
    undoLabel: "Move card",
    redoLabel: undefined,
    undo: () => calls.push("undo"),
    redo: () => calls.push("redo"),
    ...overrides,
  }
}

const buttonsOf = (tree) => byTag(walk(tree), "button")

test("the buttons form a named group and are named after the step they would take", () => {
  const history = controls({ canRedo: true, redoLabel: "Rename" })
  const { tree } = render(UndoRedoButtons, { history, apple: false })
  assert.equal(tree.props.role, "group")
  assert.equal(tree.props["aria-label"], "History")
  const [undo, redo] = buttonsOf(tree)
  assert.equal(undo.props["aria-label"], "Undo Move card")
  assert.equal(redo.props["aria-label"], "Redo Rename")
  assert.equal(undo.props.title, undo.props["aria-label"], "title repeats the name, so it is not read twice")
  assert.equal(undo.props.type, "button")
})

test("an unavailable button is aria-disabled, never disabled, and its click does nothing", () => {
  const history = controls()
  const { tree } = render(UndoRedoButtons, { history, apple: false })
  const [undo, redo] = buttonsOf(tree)
  assert.equal(undo.props["aria-disabled"], undefined)
  assert.equal(redo.props["aria-disabled"], true)
  assert.equal(redo.props.disabled, undefined)
  assert.equal(undo.props.disabled, undefined)
  redo.props.onClick()
  undo.props.onClick()
  assert.deepEqual(history.calls, ["undo"])
})

test("a label is not shown for a step the button cannot take", () => {
  const history = controls({ canUndo: false, undoLabel: "Stale", canRedo: false, redoLabel: "Stale" })
  const [undo, redo] = buttonsOf(render(UndoRedoButtons, { history, apple: false }).tree)
  assert.equal(undo.props["aria-label"], "Undo")
  assert.equal(redo.props["aria-label"], "Redo")
})

test("the shortcuts are declared per platform, in ARIA's own form", () => {
  const apple = buttonsOf(render(UndoRedoButtons, { history: controls(), apple: true }).tree)
  assert.deepEqual(
    apple.map((b) => b.props["aria-keyshortcuts"]),
    ["Meta+Z", "Meta+Shift+Z"]
  )
  const other = buttonsOf(render(UndoRedoButtons, { history: controls(), apple: false }).tree)
  assert.deepEqual(
    other.map((b) => b.props["aria-keyshortcuts"]),
    ["Control+Z", "Control+Y Control+Shift+Z"]
  )
})

test("the platform is detected after mount when not forced", () => {
  const mac = withPlatform("MacIntel", () => buttonsOf(render(UndoRedoButtons, { history: controls() }).tree))
  assert.equal(mac[0].props["aria-keyshortcuts"], "Meta+Z")
  const linux = withPlatform("Linux x86_64", () => buttonsOf(render(UndoRedoButtons, { history: controls() }).tree))
  assert.equal(linux[0].props["aria-keyshortcuts"], "Control+Z")
  const iPad = withPlatform("iPad", () => buttonsOf(render(UndoRedoButtons, { history: controls() }).tree))
  assert.equal(iPad[0].props["aria-keyshortcuts"], "Meta+Z")
})

test("with no navigator at all, the keys are Ctrl's — the same answer the server gives", () => {
  withoutNavigator(() => {
    const [undo] = buttonsOf(render(UndoRedoButtons, { history: controls() }).tree)
    assert.equal(undo.props["aria-keyshortcuts"], "Control+Z")
    const doc = listenable()
    withDocument(doc, () => {
      const view = mountHook(0, {})
      view.h.set(1)
      view.rerender()
      doc.deliver(press({ ctrlKey: true }))
      view.rerender()
      assert.equal(view.h.value, 0)
    })
  })
})

test("labels can be replaced for another language", () => {
  const { tree } = render(UndoRedoButtons, {
    history: controls({ canRedo: true, redoLabel: "移動" }),
    apple: false,
    labels: {
      group: "履歴",
      undo: (label) => (label ? `「${label}」を取り消す` : "取り消す"),
      redo: (label) => (label ? `「${label}」をやり直す` : "やり直す"),
    },
  })
  assert.equal(tree.props["aria-label"], "履歴")
  const [undo, redo] = buttonsOf(tree)
  assert.equal(undo.props["aria-label"], "「Move card」を取り消す")
  assert.equal(redo.props["aria-label"], "「移動」をやり直す")
})

test("the icons are hidden from assistive technology and turn around on a right-to-left page", () => {
  const nodes = walk(render(UndoRedoButtons, { history: controls(), apple: false }).tree)
  const icons = nodes.filter((n) => typeof n.type === "function" && /^(Undo2|Redo2)$/.test(n.type.displayName))
  assert.equal(icons.length, 2)
  for (const i of icons) {
    assert.equal(i.props["aria-hidden"], "true")
    assert.match(i.props.className, /rtl:-scale-x-100/)
  }
})

test("an empty group label falls back to the default rather than leaving the group unnamed", () => {
  const { tree } = render(UndoRedoButtons, { history: controls(), apple: false, labels: { group: "" } })
  assert.equal(tree.props["aria-label"], "History")
})

test("caller props reach the group, and the class names merge", () => {
  const { tree } = render(UndoRedoButtons, { history: controls(), apple: false, className: "ml-2", id: "h" })
  assert.equal(tree.props.id, "h")
  assert.match(tree.props.className, /inline-flex/)
  assert.match(tree.props.className, /ml-2/)
})
