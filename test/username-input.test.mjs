// A username box looks finished in one line: an input, `/^[a-z0-9_]{3,30}$/i`, and a fetch to see
// whether the name is free. The cases below are written to fail against that and the fixes it
// grows into:
//
//   - a regex with the `i` flag and `toLowerCase()` for uniqueness, where a Unicode lowercase is not
//     one-to-one (`"İ".toLowerCase()` is two characters),
//   - NFKC as the whole defence, which still lets Cyrillic `аdmin` through as a second `admin`,
//   - a reserved list compared as plain strings, which `log-in`, `Login` and `Iogin` walk past —
//     and the over-eager fix, which folds case first and then refuses the real name `Ali` as `all`,
//   - an availability fetch per keystroke whose late answer for an old name overwrites the new one,
//   - an answer cache kept in a plain object, where `"constructor" in {}` is true,
//   - an IME's fullwidth letters, a stray `@`, a zero-width space from a paste or a profile link,
//     refused with no way out — or worse, silently rewritten into a name nobody picked,
//   - and an empty box reported as an invalid one.
import { test } from "node:test"
import assert from "node:assert/strict"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

import { loadComponent, render, walk, byTag, byRole } from "./_react-harness.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")

const { RESERVED_USERNAMES, UsernameInput, readUsername, usernameHint, usernameSkeleton } = loadComponent(
  join(ROOT, "registry/ui/username-input.tsx")
)

const read = (text, rules) => readUsername(text, rules)
const codeOf = (text, rules) => read(text, rules).issue?.code ?? null

// --- the empty box and the plain name ---------------------------------------------------------------

test("an empty box has no issue, and a refused one does", () => {
  for (const text of ["", "  ", "\n"]) {
    const r = read(text)
    assert.equal(r.name, null)
    assert.equal(r.key, null)
    assert.equal(r.issue, null, `${JSON.stringify(text)} is empty, not wrong`)
  }
  assert.equal(codeOf("a"), "too-short")
})

test("a plain name passes trimmed, capitals kept in the name and folded in the key", () => {
  const r = read("  Taro_Yamada ")
  assert.equal(r.issue, null)
  assert.equal(r.name, "Taro_Yamada")
  assert.equal(r.key, "taro_yamada")
  assert.equal(r.suggestion, null)
  assert.equal(read("taro-99").key, "taro-99")
})

// --- case ---------------------------------------------------------------------------------------------

test("the key folds A–Z only, because a Unicode lowercase is not one-to-one", () => {
  // The runtime facts the fold exists for.
  assert.equal("İ".toLowerCase().length, 2)
  assert.equal("I".toLocaleLowerCase("tr"), "ı")
  // Every non-ASCII letter is refused before the key is made, so the key is never longer than the name.
  assert.equal(codeOf("İlker"), "letter")
  assert.equal(read("ILKER").key, "ilker")
})

// --- other alphabets -----------------------------------------------------------------------------------

test("a look-alike from another alphabet is refused by name, which NFKC alone does not do", () => {
  const fake = "\u0430dmin" // Cyrillic а
  // The runtime fact: normalisation and a lowercase leave it a different string from "admin".
  assert.notEqual(fake.normalize("NFKC").toLowerCase(), "admin")
  const r = read(fake)
  assert.equal(r.issue.code, "script")
  assert.match(r.issue.message, /"а" is a Cyrillic letter/)
  assert.match(r.issue.message, /look-alike/)
  assert.equal(r.suggestion, null, "no guess at which Latin letter was meant")
  assert.match(read("\u03bfwner").issue.message, /Greek letter/) // Greek ο
  assert.match(read("\u0585ff").issue.message, /Armenian letter/) // Armenian օ
})

test("scripts with no Latin look-alikes are named, with what the field takes", () => {
  assert.match(read("たろう").issue.message, /"た" is a Hiragana character\. Names here use letters a–z, digits, underscores and hyphens\./)
  assert.match(read("太郎").issue.message, /Han character/)
  assert.match(read("철수").issue.message, /Hangul character/)
  assert.equal(codeOf("😀taro"), "emoji")
  assert.equal(codeOf("👨‍👩‍👧"), "emoji", "the joiners inside an emoji are not reported as invisible characters")
})

test("an accented Latin letter is refused, with the plain spelling offered when it exists", () => {
  const r = read("José")
  assert.equal(r.issue.code, "letter")
  assert.match(r.issue.message, /"é" is not one of the letters a–z/)
  assert.equal(r.suggestion, "Jose")
  // Decomposed input (e + combining acute) reads the same way.
  assert.equal(read("Jose\u0301").suggestion, "Jose")
  // ß and ø do not decompose, so there is no plain spelling to offer.
  assert.equal(read("straße").suggestion, null)
  assert.equal(read("bjørn").suggestion, null)
})

// --- what a paste or an IME brings in --------------------------------------------------------------------

test("fullwidth letters and compatibility characters are offered back folded, never folded unasked", () => {
  const r = read("ｔａｒｏ")
  assert.equal(r.issue.code, "compatibility")
  assert.match(r.issue.message, /"ｔ" is a fullwidth character, as an IME types it/)
  assert.equal(r.name, null, "the box's text is not taken as the folded name")
  assert.equal(r.suggestion, "taro")
  // The Kelvin sign and the long s fold to ASCII under NFKC (measured).
  assert.equal("\u212a".normalize("NFKC"), "K")
  const kelvin = read("\u212aaro")
  assert.match(kelvin.issue.message, /\(U\+212A\) only looks like "K"/)
  assert.equal(kelvin.suggestion, "Karo")
  assert.equal(read("ſam").suggestion, "sam")
  // When the folded text has its own problem, that problem is the message.
  assert.equal(codeOf("ｔａｒｏ　ｙ"), "space")
  assert.equal(codeOf("ｶﾀ"), "script")
  // A fullwidth @ folds to @, which is offered without.
  const at = read("＠ｔａｒｏ")
  assert.equal(at.issue.code, "at-sign")
  assert.equal(at.suggestion, "taro")
})

test("invisible characters are named by code point and offered removed", () => {
  // The runtime fact: NFKC keeps them, so a normalise-only check passes two names that look alike.
  assert.equal("ta\u200bro".normalize("NFKC"), "ta\u200bro")
  assert.equal("ta\u00adro".normalize("NFKC"), "ta\u00adro")
  for (const [text, point] of [
    ["ta\u200bro", "U+200B"],
    ["ta\u00adro", "U+00AD"],
    ["\u200etaro", "U+200E"],
  ]) {
    const r = read(text)
    assert.equal(r.issue.code, "invisible", JSON.stringify(text))
    assert.match(r.issue.message, new RegExp(point.replace("+", "\\+")))
    assert.equal(r.suggestion, "taro")
  }
})

test("a leading @, an email address and a profile link each get their own message", () => {
  const at = read("@taro")
  assert.equal(at.issue.code, "at-sign")
  assert.equal(at.suggestion, "taro")
  assert.equal(read("@@taro").suggestion, "taro")
  assert.equal(read("@a").suggestion, null, "the repair is offered only when it would pass")
  assert.equal(codeOf("taro@example.com"), "email")
  assert.equal(codeOf("taro.y@example.com"), "email", "not reported as a name with a stray dot")
  const link = read("https://github.com/Taro-Y")
  assert.equal(link.issue.code, "link")
  assert.equal(link.suggestion, "Taro-Y", "capitals in the link are kept")
  assert.equal(read("https://www.youtube.com/@taro").suggestion, "taro")
  assert.equal(read("https://example.com/").suggestion, null)
  assert.equal(codeOf("taro yamada"), "space")
})

// --- the shape -------------------------------------------------------------------------------------------

test("characters outside the rules are named, and the rules are the chosen separators", () => {
  assert.match(read("taro!").issue.message, /"!" cannot be part of a name\. Names here use letters a–z, digits, underscores and hyphens\./)
  assert.equal(codeOf("taro.y"), "character", "dots are off by default")
  assert.equal(codeOf("taro.y", { separators: "._" }), null)
  assert.match(read("taro-y", { separators: "_" }).issue.message, /letters a–z, digits and underscores\./)
  // Characters other than _ - . cannot be made separators.
  assert.equal(codeOf("taro+y", { separators: "+" }), "character")
})

test("a name starts and ends with a letter or digit and never doubles a separator", () => {
  for (const text of ["_taro", "taro_", "-taro", "taro-"]) assert.equal(codeOf(text), "separator-edge", text)
  for (const text of ["ta__ro", "ta-_ro", "ta_-ro"]) {
    const r = read(text)
    assert.equal(r.issue.code, "separator-run", text)
    assert.match(r.issue.message, /two separators in a row/)
  }
  assert.match(read("ta_-ro").issue.message, /"_-"/)
  assert.equal(codeOf("t_a-r_o"), null)
})

test("length is checked against the rules, and digits alone are refused", () => {
  assert.equal(codeOf("ab"), "too-short")
  assert.match(read("ab").issue.message, /at least 3 characters; this has 2/)
  assert.equal(codeOf("abc"), null)
  assert.equal(codeOf("a".repeat(30)), null)
  assert.match(read("a".repeat(31)).issue.message, /at most 30 characters; this has 31/)
  assert.equal(codeOf("ab", { minLength: 2 }), null)
  assert.equal(codeOf("abcdef", { maxLength: 5 }), "too-long")
  assert.equal(codeOf("12345"), "digits-only")
  assert.equal(codeOf("1234a"), null)
})

// --- reserved words --------------------------------------------------------------------------------------

test("reserved words are refused in any case, with separators, and through look-alike digits", () => {
  for (const text of ["admin", "Admin", "SETTINGS", "api", "log-in", "log_in", "Iogin", "he1p", "supp0rt", "rnod"]) {
    assert.equal(codeOf(text), "reserved", text)
  }
  assert.match(read("Admin").issue.message, /^"Admin" is reserved\.$/)
  assert.match(read("Iogin").issue.message, /"Iogin" reads as "login", which is reserved/)
})

test("the look-alike map runs before the case fold, so a real name is not refused as a route", () => {
  // Folding first would make "Ali" into "ali", then "all" — a reserved word.
  assert.equal(usernameSkeleton("Ali"), "ali")
  assert.equal(codeOf("Ali"), null)
  assert.equal(codeOf("ali"), null)
  // An uppercase I is the one that passes for an l, so it is the one that maps.
  assert.equal(usernameSkeleton("AlI"), "all")
  assert.equal(codeOf("AlI"), "reserved")
  assert.equal(usernameSkeleton("a_d-m1n"), "admln")
  assert.equal(usernameSkeleton("rnvv0"), "mwo")
})

test("the reserved list can be replaced or extended, and is compared through the same skeleton", () => {
  assert.ok(RESERVED_USERNAMES.includes("admin"))
  assert.equal(codeOf("pricing2"), null)
  assert.equal(codeOf("careers", { reserved: [...RESERVED_USERNAMES, "careers"] }), "reserved")
  assert.equal(codeOf("care-ers", { reserved: ["careers"] }), "reserved", "separators are dropped before comparing, as in log-in")
  assert.equal(codeOf("CAREERS", { reserved: ["careers"] }), "reserved")
  assert.equal(codeOf("admin", { reserved: [] }), null)
})

test("the hint says the rules in words", () => {
  assert.equal(usernameHint(), "3–30 characters: letters a–z, digits, underscores and hyphens, starting and ending with a letter or digit.")
  assert.match(usernameHint({ separators: ".", minLength: 2, maxLength: 15 }), /^2–15 characters: letters a–z, digits and dots,/)
})

// --- the field ---------------------------------------------------------------------------------------------

const textOf = (node) => {
  const out = []
  const visit = (n) => {
    if (n === null || n === undefined || n === false) return
    if (typeof n === "string" || typeof n === "number") return void out.push(String(n))
    if (Array.isArray(n)) return void n.forEach(visit)
    if (n.props?.children !== undefined) visit(n.props.children)
  }
  visit(node)
  return out.join("")
}

function fieldOf(props) {
  const r = render(UsernameInput, props)
  return view(r)
}

function view(r) {
  const nodes = walk(r.tree)
  return {
    r,
    nodes,
    box: byTag(nodes, "input").find((i) => i.props.type === "text"),
    hidden: byTag(nodes, "input").filter((i) => i.props.type === "hidden"),
    buttons: byTag(nodes, "button"),
    status: byRole(nodes, "status")[0],
    group: byRole(nodes, "group")[0],
    note: nodes.find((n) => n.props?.id === "harness-id-note"),
  }
}

test("the field is a labelled text box that asks for username autofill and no autocorrect", () => {
  const f = fieldOf({ defaultValue: "taro" })
  assert.equal(f.group.props["aria-label"], "Username")
  assert.equal(f.box.props.type, "text")
  assert.equal(f.box.props.autoComplete, "username")
  assert.equal(f.box.props.autoCapitalize, "none")
  assert.equal(f.box.props.autoCorrect, "off")
  assert.equal(f.box.props.spellCheck, false)
  assert.equal(f.box.props.maxLength, undefined, "a native maxLength would cut a paste short without a word")
  assert.equal(byTag(f.nodes, "label")[0].props.htmlFor, f.box.props.id)
  assert.equal(f.status.props["aria-live"], "polite")
  assert.equal(textOf(f.status), '"taro" fits the rules for a name.')
  assert.equal(f.box.props["aria-describedby"], "harness-id-status harness-id-note")
  assert.match(textOf(fieldOf({}).status), /^3–30 characters/)
  assert.equal(fieldOf({ autoComplete: "nickname" }).box.props.autoComplete, "nickname", "the caller's props win")
})

test("a prefix sits in the box and describes it, beside the caller's own description", () => {
  const f = fieldOf({ prefix: "example.com/", "aria-describedby": "help" })
  const prefix = f.nodes.find((n) => n.props?.id === "harness-id-prefix")
  assert.equal(textOf(prefix), "example.com/")
  assert.equal(f.box.props["aria-describedby"], "help harness-id-prefix harness-id-status harness-id-note")
  assert.match(f.box.props.className, /pl-1/)
  assert.equal(fieldOf({ prefix: "" }).nodes.some((n) => n.props?.id === "harness-id-prefix"), false)
})

test("a refused name marks the box and an empty one does not", () => {
  const bad = fieldOf({ defaultValue: "admin" })
  assert.equal(bad.box.props["aria-invalid"], true)
  assert.match(textOf(bad.status), /"admin" is reserved/)
  assert.match(bad.status.props.className, /text-destructive/)
  assert.equal(fieldOf({ defaultValue: "" }).box.props["aria-invalid"], undefined, "an empty box is not red")
  assert.equal(fieldOf({ defaultValue: "taro" }).box.props["aria-invalid"], undefined)
})

test("repairs are offered on a button and applied only when pressed", () => {
  const f = fieldOf({ defaultValue: "@taro" })
  assert.equal(f.box.props.value, "@taro", "the box keeps what was typed")
  assert.equal(f.buttons.length, 1)
  assert.equal(f.buttons[0].props.type, "button", "it cannot submit the form it sits in")
  assert.equal(textOf(f.buttons[0]), "taro — put this in the box instead")
  f.buttons[0].props.onClick()
  f.r.rerender()
  const after = view(f.r)
  assert.equal(after.box.props.value, "taro")
  assert.equal(after.buttons.length, 0)
  assert.equal(fieldOf({ defaultValue: "@taro", disabled: true }).buttons[0].props.disabled, true)
})

test("the note says capitals do not count, only when the name has some", () => {
  assert.match(textOf(fieldOf({ defaultValue: "Taro" }).note), /"Taro" and "taro" are the same name here/)
  const plain = fieldOf({ defaultValue: "taro" }).note
  assert.equal(textOf(plain), "")
  assert.equal(plain.props.className, "sr-only", "the describedby target always exists")
})

test("onValueChange hears a name, not a keystroke, and null when there is none", () => {
  const seen = []
  const f = fieldOf({ defaultValue: "Taro", onValueChange: (v) => seen.push(v) })
  assert.deepEqual(seen, [{ name: "Taro", key: "taro", availability: "unchecked" }])
  f.box.props.onChange({ target: { value: " Taro " } })
  f.r.rerender()
  assert.equal(seen.length, 1, "trimmed, it is the same name")
  view(f.r).box.props.onChange({ target: { value: "taro" } })
  f.r.rerender()
  assert.equal(seen.length, 2, "a change of capitals is a change of the shown name")
  view(f.r).box.props.onChange({ target: { value: "ta" } })
  f.r.rerender()
  assert.equal(seen[2], null)
})

test("a controlled value replaces the box only when it is a different string", () => {
  const r = render(UsernameInput, { value: "taro" })
  assert.equal(view(r).box.props.value, "taro")
  r.update({ value: "hanako" })
  assert.equal(view(r).box.props.value, "hanako")
  r.update({ value: "hanako" })
  assert.equal(view(r).box.props.value, "hanako")
  r.unmount()
})

test("while an IME composes, the verdict stays on the last finished text", () => {
  const f = fieldOf({ defaultValue: "taro" })
  f.box.props.onCompositionStart({})
  f.r.rerender()
  view(f.r).box.props.onChange({ target: { value: "taroた" } })
  f.r.rerender()
  let v = view(f.r)
  assert.equal(v.box.props.value, "taroた", "the box shows what the engine wrote")
  assert.equal(textOf(v.status), '"taro" fits the rules for a name.')
  assert.equal(v.box.props["aria-invalid"], undefined)
  v.box.props.onCompositionEnd({})
  f.r.rerender()
  v = view(f.r)
  assert.match(textOf(v.status), /Hiragana/)
  // Blurring mid-composition ends it too: not every engine fires compositionend first.
  const g = fieldOf({ defaultValue: "taro", onBlur: () => g.blurred++ })
  g.blurred = 0
  g.box.props.onCompositionStart({})
  g.r.rerender()
  view(g.r).box.props.onChange({ target: { value: "taro!" } })
  g.r.rerender()
  view(g.r).box.props.onBlur({})
  g.r.rerender()
  assert.match(textOf(view(g.r).status), /"!" cannot be part of a name/)
  assert.equal(g.blurred, 1, "the caller's onBlur still runs")
})

// --- availability ------------------------------------------------------------------------------------

function clock() {
  const saved = globalThis.window
  const timers = []
  const cleared = []
  let next = 1
  globalThis.window = {
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms, id: next })
      return next++
    },
    clearTimeout: (id) => cleared.push(id),
  }
  return {
    timers,
    cleared,
    live: () => timers.filter((t) => !cleared.includes(t.id) && !t.fired),
    fire(t) {
      t.fired = true
      t.fn()
    },
    restore: () => {
      globalThis.window = saved
    },
  }
}

/** A check whose answers the test hands out, in whatever order it likes. */
function server() {
  const asked = []
  const check = (key, signal) =>
    new Promise((resolve, reject) => {
      asked.push({ key, signal, resolve, reject })
    })
  return { asked, check }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

test("the check waits for a pause, asks with the key, and shows the answer", async () => {
  const c = clock()
  const s = server()
  try {
    const seen = []
    const f = fieldOf({ defaultValue: "Taro", checkAvailability: s.check, onValueChange: (v) => seen.push(v) })
    assert.equal(c.live().length, 1, "one wait, however many render passes there were")
    assert.equal(c.live()[0].ms, 400)
    assert.match(textOf(view(f.r).status), /Checking whether "Taro" is free/)
    assert.equal(s.asked.length, 0, "nothing is asked before the pause ends")
    c.fire(c.live()[0])
    await flush()
    assert.equal(s.asked.length, 1)
    assert.equal(s.asked[0].key, "taro", "the server is asked about the key")
    assert.equal(s.asked[0].signal.aborted, false)
    s.asked[0].resolve(true)
    await flush()
    f.r.rerender()
    assert.equal(textOf(view(f.r).status), '"Taro" is available.')
    assert.deepEqual(
      seen.map((v) => v?.availability),
      ["checking", "available"]
    )
    f.r.unmount()
    assert.equal(s.asked[0].signal.aborted, true, "unmounting aborts")
  } finally {
    c.restore()
  }
})

test("a late answer for an old name never overwrites the verdict on the new one", async () => {
  const c = clock()
  const s = server()
  try {
    const f = fieldOf({ defaultValue: "taro", checkAvailability: s.check })
    c.fire(c.live()[0])
    await flush()
    view(f.r).box.props.onChange({ target: { value: "taroo" } })
    f.r.rerender()
    assert.equal(c.live().length, 1)
    c.fire(c.live()[0])
    await flush()
    assert.deepEqual(s.asked.map((a) => a.key), ["taro", "taroo"])
    s.asked[1].resolve(false) // taroo: taken
    await flush()
    f.r.rerender()
    s.asked[0].resolve(true) // taro: free, arriving last
    await flush()
    f.r.rerender()
    let v = view(f.r)
    assert.equal(textOf(v.status), '"taroo" is taken.')
    assert.equal(v.box.props["aria-invalid"], true, "taken marks the box")
    // Going back to the earlier name uses its answer, without asking again.
    v.box.props.onChange({ target: { value: "taro" } })
    f.r.rerender()
    v = view(f.r)
    assert.equal(textOf(v.status), '"taro" is available.')
    assert.equal(c.live().length, 0)
    assert.equal(s.asked.length, 2)
    f.r.unmount()
  } finally {
    c.restore()
  }
})

test("typing on cancels the wait, and a refused name is never sent to the server", async () => {
  const c = clock()
  const s = server()
  try {
    const f = fieldOf({ defaultValue: "taro", checkAvailability: s.check })
    const first = c.live()[0]
    view(f.r).box.props.onChange({ target: { value: "tar" } })
    f.r.rerender()
    assert.ok(c.cleared.includes(first.id), "the wait for the old name is dropped")
    view(f.r).box.props.onChange({ target: { value: "admin" } })
    f.r.rerender()
    assert.equal(c.live().length, 0, "a reserved name is not checked")
    assert.match(textOf(view(f.r).status), /reserved/)
    f.r.unmount()
    assert.equal(s.asked.length, 0)
  } finally {
    c.restore()
  }
})

test("answers are kept in a Map, so a name like constructor is still checked", async () => {
  // The runtime fact: a plain object already "has" this key.
  assert.equal("constructor" in {}, true)
  const c = clock()
  const s = server()
  try {
    const f = fieldOf({ defaultValue: "constructor", checkAvailability: s.check })
    assert.match(textOf(view(f.r).status), /Checking/)
    assert.equal(c.live().length, 1)
    c.fire(c.live()[0])
    await flush()
    s.asked[0].resolve(false)
    await flush()
    f.r.rerender()
    assert.equal(textOf(view(f.r).status), '"constructor" is taken.')
    f.r.unmount()
  } finally {
    c.restore()
  }
})

test("a failed check is unknown, not taken, and can be asked again", async () => {
  const c = clock()
  const s = server()
  try {
    const seen = []
    const f = fieldOf({ defaultValue: "taro", checkAvailability: s.check, onValueChange: (v) => seen.push(v) })
    c.fire(c.live()[0])
    await flush()
    s.asked[0].reject(new Error("offline"))
    await flush()
    f.r.rerender()
    let v = view(f.r)
    assert.equal(textOf(v.status), 'Could not check whether "taro" is free.')
    assert.equal(v.box.props["aria-invalid"], undefined, "not knowing is not an error")
    assert.equal(seen.at(-1).availability, "unknown")
    assert.equal(c.live().length, 0, "a failure is not retried on its own")
    const again = v.buttons.find((b) => textOf(b) === "Check again")
    assert.equal(again.props.type, "button")
    again.props.onClick()
    f.r.rerender()
    assert.equal(c.live().length, 1)
    c.fire(c.live()[0])
    await flush()
    assert.equal(s.asked.length, 2)
    s.asked[1].resolve(true)
    await flush()
    f.r.rerender()
    assert.equal(textOf(view(f.r).status), '"taro" is available.')
    f.r.unmount()
  } finally {
    c.restore()
  }
})

test("a check that throws synchronously is a failure, not a crash", async () => {
  const c = clock()
  try {
    const f = fieldOf({
      defaultValue: "taro",
      checkAvailability: () => {
        throw new Error("no network")
      },
    })
    c.fire(c.live()[0])
    await flush()
    f.r.rerender()
    assert.match(textOf(view(f.r).status), /Could not check/)
    f.r.unmount()
  } finally {
    c.restore()
  }
})

test("the hidden input posts the name, and nothing while there is none or it is taken", async () => {
  const ok = fieldOf({ defaultValue: "Taro", name: "username" })
  assert.equal(ok.hidden.length, 1)
  assert.equal(ok.hidden[0].props.name, "username")
  assert.equal(ok.hidden[0].props.value, "Taro", "capitals kept; the server folds them as the field does")
  assert.equal(ok.hidden[0].props.disabled, false)
  const refused = fieldOf({ defaultValue: "admin", name: "username" })
  assert.equal(refused.hidden[0].props.value, "")
  assert.equal(refused.hidden[0].props.disabled, true, "a disabled input is not posted at all")
  assert.equal(fieldOf({ defaultValue: "taro" }).hidden.length, 0)

  const c = clock()
  const s = server()
  try {
    const f = fieldOf({ defaultValue: "taro", name: "username", checkAvailability: s.check })
    assert.equal(view(f.r).hidden[0].props.disabled, false, "a name still being checked posts; the server decides")
    c.fire(c.live()[0])
    await flush()
    s.asked[0].resolve(false)
    await flush()
    f.r.rerender()
    assert.equal(view(f.r).hidden[0].props.disabled, true)
    f.r.unmount()
  } finally {
    c.restore()
  }
})

test("rules given to the field reach the reading and the hint", () => {
  assert.equal(fieldOf({ defaultValue: "taro.y", separators: "." }).box.props["aria-invalid"], undefined)
  assert.equal(fieldOf({ defaultValue: "ab", minLength: 2 }).box.props["aria-invalid"], undefined)
  assert.equal(fieldOf({ defaultValue: "admin", reserved: [] }).box.props["aria-invalid"], undefined)
  assert.match(textOf(fieldOf({ maxLength: 15 }).status), /^3–15 characters/)
})
