// Pinned against the wrong versions this button had, each of which looks fine on the author's
// machine:
//
//   - attaching the toggle to `onClick` *before* spreading the caller's props, so a caller who
//     passes an `onClick` of their own (analytics, a toast) silently replaces the toggle — the same
//     failure copy-button had, and the description promises onClick passes through;
//   - flipping its own state instead of the document, so after something else on the page changes
//     the theme a click re-applies the theme already showing and nothing happens;
//   - reading any stored string as "not dark", so next-themes' "system" under the same key forces
//     light on visitors whose OS is dark;
//   - letting localStorage throw (blocked storage, sandboxed iframes) take the page down.
import { test } from "node:test"
import assert from "node:assert/strict"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

import { loadComponent, render } from "./_react-harness.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const Icon = () => null
const { ThemeToggle } = loadComponent(join(ROOT, "registry", "ui", "theme-toggle.tsx"), {
  stubs: { "lucide-react": { Sun: Icon, Moon: Icon } },
})

/** A document whose `dark` class, storage and OS preference a test chooses and then reads back. */
function browser({ stored = null, osDark = false, dark = false, storageThrows = false } = {}) {
  const saved = { window: globalThis.window, document: globalThis.document }
  const classes = new Set(dark ? ["dark"] : [])
  const store = new Map(stored === null ? [] : [["theme", stored]])
  const storage = {
    getItem: (k) => {
      if (storageThrows) throw new Error("SecurityError")
      return store.has(k) ? store.get(k) : null
    },
    setItem: (k, v) => {
      if (storageThrows) throw new Error("SecurityError")
      store.set(k, v)
    },
  }
  globalThis.window = {
    localStorage: storage,
    matchMedia: () => ({ matches: osDark }),
  }
  globalThis.document = {
    documentElement: {
      classList: {
        contains: (c) => classes.has(c),
        toggle: (c, force) => {
          const on = force ?? !classes.has(c)
          if (on) classes.add(c)
          else classes.delete(c)
          return on
        },
      },
    },
  }
  return {
    isDark: () => classes.has("dark"),
    setDark: (on) => (on ? classes.add("dark") : classes.delete("dark")),
    stored: () => store.get("theme") ?? null,
    restore: () => {
      globalThis.window = saved.window
      globalThis.document = saved.document
    },
  }
}

// The harness re-runs every effect on every pass (it does not track dependency arrays), so a
// re-render after the click would also re-run the mount effect and re-read storage. Tests that need
// to see only what the click did read the document before calling `rerender`.
function click(instance, { rerender = true } = {}) {
  const event = {
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true
    },
  }
  instance.tree.props.onClick(event)
  if (rerender) instance.rerender()
  return event
}

test("the caller's own onClick runs beside the toggle instead of replacing it", () => {
  const b = browser()
  try {
    const seen = []
    const r = render(ThemeToggle, { onClick: (e) => seen.push(e) })
    click(r)
    assert.equal(seen.length, 1, "the caller's handler did not run")
    assert.equal(b.isDark(), true, "the caller's onClick replaced the toggle")
    assert.equal(b.stored(), "dark")
    assert.equal(r.tree.props["aria-pressed"], true)
    r.unmount()
  } finally {
    b.restore()
  }
})

test("a caller who prevents the default takes the toggle over", () => {
  const b = browser()
  try {
    const r = render(ThemeToggle, { onClick: (e) => e.preventDefault() })
    click(r)
    assert.equal(b.isDark(), false, "preventDefault did not stop the toggle")
    assert.equal(b.stored(), null)
    r.unmount()
  } finally {
    b.restore()
  }
})

test("a click flips what the document shows, even after something else changed the theme", () => {
  const b = browser()
  try {
    const r = render(ThemeToggle, {})
    assert.equal(b.isDark(), false)
    // Another control on the page switches to dark behind this button's back.
    b.setDark(true)
    click(r)
    assert.equal(b.isDark(), false, "the click re-applied the theme already showing")
    assert.equal(b.stored(), "light")
    assert.equal(r.tree.props["aria-pressed"], false)
    r.unmount()
  } finally {
    b.restore()
  }
})

test("a saved choice wins over the OS, and the OS decides when nothing is saved", () => {
  for (const [stored, osDark, expected] of [
    ["dark", false, true],
    ["light", true, false],
    [null, true, true],
    [null, false, false],
  ]) {
    const b = browser({ stored, osDark })
    try {
      const r = render(ThemeToggle, {})
      assert.equal(b.isDark(), expected, `stored=${stored} osDark=${osDark}`)
      assert.equal(r.tree.props["aria-pressed"], expected)
      r.unmount()
    } finally {
      b.restore()
    }
  }
})

test("a value this button never writes (next-themes' \"system\") falls back to the OS", () => {
  const b = browser({ stored: "system", osDark: true })
  try {
    const r = render(ThemeToggle, {})
    assert.equal(b.isDark(), true, "\"system\" was read as light on a dark OS")
    r.unmount()
  } finally {
    b.restore()
  }
})

test("storage that throws neither crashes the mount nor stops the toggle", () => {
  const b = browser({ storageThrows: true, osDark: true })
  try {
    const r = render(ThemeToggle, {})
    assert.equal(b.isDark(), true, "the OS preference was not applied")
    // No re-render: with nothing stored, a re-run of the mount effect would re-apply the OS
    // preference and hide what the click did.
    click(r, { rerender: false })
    assert.equal(b.isDark(), false, "a failed write stopped the theme changing")
    r.unmount()
  } finally {
    b.restore()
  }
})

test("it stays a real button: type=button, an accessible name, icons hidden", () => {
  const b = browser()
  try {
    const r = render(ThemeToggle, {})
    assert.equal(r.tree.type, "button")
    assert.equal(r.tree.props.type, "button")
    assert.equal(r.tree.props["aria-label"], "Toggle theme")
    const icons = [].concat(r.tree.props.children).filter(Boolean)
    assert.equal(icons.length, 2)
    for (const icon of icons) assert.equal(icon.props["aria-hidden"], "true")
    r.unmount()
  } finally {
    b.restore()
  }
})
