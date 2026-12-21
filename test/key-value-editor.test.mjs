// Two text boxes in a repeatable row look like a key/value editor. The cases below are written to
// fail against that and against the fixes it usually grows into:
//
//   - one notion of "duplicate", when a repeated header is joined ("1, 2"), a repeated variable keeps
//     the last, and a repeated object key silently loses the first,
//   - header names and values checked by a regex someone remembered, rather than by what `Headers`
//     actually throws on — a line break, a space in a name, a character above U+00FF,
//   - a `.env` reader written from the documentation, which disagrees with dotenv exactly on the
//     broken files people paste (a quote that never closes swallows the lines after it),
//   - a `.env` writer that quotes "when there is a space", which loses a value with `#` in it,
//   - an answer cache or a duplicate index kept in a plain object, where `"constructor" in {}`,
//   - a copy loop of `obj[key] = value`, which drops a key called `__proto__`,
//   - secrets shown in clear on a screen share, and a paste of a whole file landing in one box.
//
// The `.env` expectations below were produced by dotenv 16.3.1 and frozen here (dotenv is not a
// dependency of this repository); see the comment on DOTENV_LINE in the component.
import { test } from "node:test"
import assert from "node:assert/strict"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

import { loadComponent, render, walk } from "./_react-harness.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")

/**
 * Stands in for pulld's repeatable-fields: renders the caller's row for each value and routes a
 * row's `update` back through `onChange`, which is all of its contract this component relies on.
 * Its own behaviour (focus, keys, add/remove) is tested in repeatable-fields.test.mjs.
 */
function RepeatableFields(props) {
  return props.value.map((row, index) =>
    props.children({
      row,
      index,
      total: props.value.length,
      rowId: `row${index}`,
      update: (next) =>
        props.onChange(
          props.value.map((r, i) => (i === index ? next : r)),
          { type: "update", index }
        ),
      remove: () => {},
      canRemove: true,
    })
  )
}
const icon = (name) =>
  function Icon(props) {
    return { type: "svg", props: { "data-icon": name, ...props } }
  }

const {
  KeyValueEditor,
  checkPairs,
  describeKeyValueIssue,
  filledPairs,
  isBlankPair,
  isSensitivePair,
  parsePairs,
  shouldSplitPaste,
  toEnvFile,
  toRecord,
} = loadComponent(join(ROOT, "registry/ui/key-value-editor.tsx"), {
  stubs: {
    "@/registry/ui/repeatable-fields": { RepeatableFields },
    "lucide-react": {
      CircleAlert: icon("alert"),
      Info: icon("info"),
      Eye: icon("eye"),
      EyeOff: icon("eye-off"),
    },
  },
})

const kv = (key, value) => ({ key, value })
const codes = (pairs, mode) => checkPairs(pairs, mode).map((i) => `${i.index}:${i.field}:${i.code}`)
const hasError = (pairs, mode) => checkPairs(pairs, mode).some((i) => i.severity === "error")

// --- the three destinations really do disagree --------------------------------------------------------

test("the runtime facts the modes exist for", () => {
  assert.equal(new Headers([["X-A", "1"], ["x-a", "2"]]).get("x-a"), "1, 2")
  assert.deepEqual(Object.fromEntries([["B", "1"], ["B", "3"]]), { B: "3" })
  const assigned = {}
  assigned["__proto__"] = "x"
  assert.deepEqual(Object.keys(assigned), [], "the assignment loop loses __proto__")
  assert.equal(new Headers([["X", " pad "]]).get("X"), "pad", "Headers strips the edges")
})

test("a repeated name is joined for headers, lost for env and records", () => {
  const rows = [kv("Accept", "a"), kv("accept", "b")]
  assert.deepEqual(codes(rows, "headers"), ["1:key:combined"])
  assert.equal(checkPairs(rows, "headers")[0].severity, "warning")
  assert.equal(checkPairs(rows, "headers")[0].other, 0)
  // Case-different names are different variables and different keys…
  assert.deepEqual(codes(rows, "record"), [])
  // …but the same variable on Windows.
  assert.deepEqual(codes(rows, "env"), ["1:key:case-twin"])
  assert.equal(checkPairs(rows, "env")[0].severity, "warning", "both are kept on Linux and macOS")
  const same = [kv("A", "1"), kv("B", "2"), kv("A", "3")]
  assert.deepEqual(codes(same, "env"), ["2:key:duplicate"])
  assert.deepEqual(codes(same, "record"), ["2:key:duplicate"])
  assert.equal(checkPairs(same, "record")[0].other, 0)
  assert.match(describeKeyValueIssue(checkPairs(same, "env")[0]), /row 1/)
})

test("a row named constructor is not a repeat of nothing", () => {
  for (const mode of ["headers", "env", "record"]) {
    assert.deepEqual(codes([kv("constructor", "x"), kv("toString", "y")], mode), [], mode)
  }
})

// --- headers: the errors are exactly what Headers throws on -------------------------------------------

test("a header row is an error exactly when new Headers refuses it", () => {
  const rows = [
    ["Content-Type", "application/json"],
    ["X-Custom", "ünï"], // Latin-1 is a ByteString
    ["X-Custom", "日本"],
    ["X-Custom", "€"], // U+20AC, above Latin-1
    ["X Custom", "1"],
    ["X:Custom", "1"],
    ["Ä", "1"],
    ["X-A", "a\nb"],
    ["X-A", "a\rb"],
    ["X-A", "a\0b"],
    ["X-A", "tab\tinside"],
    ["X-A", " edges "],
    ["X-A", ""],
    ["!#$%&'*+-.^_`|~", "token chars"],
    ["", "no name"],
  ]
  for (const [key, value] of rows) {
    let throws = false
    try {
      new Headers([[key, value]])
    } catch {
      throws = true
    }
    assert.equal(hasError([kv(key, value)], "headers"), throws, JSON.stringify([key, value]))
  }
})

test("header issues name the character and the field", () => {
  assert.deepEqual(codes([kv("X Custom", "1")], "headers"), ["0:key:key-space"])
  const [bad] = checkPairs([kv("X:Custom", "1")], "headers")
  assert.equal(bad.code, "key-character")
  assert.equal(bad.char, ":")
  const [wide] = checkPairs([kv("X", "naïve 日本")], "headers")
  assert.equal(wide.code, "value-not-latin1")
  assert.equal(wide.char, "日")
  assert.deepEqual(codes([kv("X", " pad")], "headers"), ["0:value:value-trimmed"])
  assert.equal(checkPairs([kv("X", " pad")], "headers")[0].severity, "warning")
})

// --- env and record names -----------------------------------------------------------------------------

test("env names: shells, Docker and the rest", () => {
  assert.deepEqual(codes([kv("DATABASE_URL", "x"), kv("lower_ok", "y")], "env"), [])
  assert.deepEqual(codes([kv("1PASSWORD", "x")], "env"), ["0:key:key-leading-digit"])
  assert.deepEqual(codes([kv("my.var-name", "x")], "env"), ["0:key:key-not-portable"])
  assert.equal(checkPairs([kv("my.var", "x")], "env")[0].severity, "warning")
  const [accent] = checkPairs([kv("CAFÉ", "x")], "env")
  assert.equal(accent.code, "key-character")
  assert.equal(accent.char, "É")
  assert.deepEqual(codes([kv("MY VAR", "x")], "env"), ["0:key:key-space"])
})

test("record keys are only warned about, because every string is a legal key", () => {
  assert.deepEqual(codes([kv("any key, really!", "x")], "record"), [])
  assert.deepEqual(codes([kv(" padded", "x")], "record"), ["0:key:key-space"])
  assert.equal(checkPairs([kv(" padded", "x")], "record")[0].severity, "warning")
  assert.deepEqual(codes([kv("__proto__", "x")], "record"), ["0:key:proto-key"])
})

test("a blank row is never an error, a value without a name always is", () => {
  for (const mode of ["headers", "env", "record"]) {
    assert.deepEqual(codes([kv("", ""), kv("  ", ""), kv("A", "1")], mode), [], mode)
    assert.deepEqual(codes([kv("", "orphan")], mode), ["0:key:missing-key"], mode)
  }
  assert.equal(isBlankPair(kv(" ", "")), true)
  assert.equal(isBlankPair(kv("", " ")), false, "a space is a value")
  assert.deepEqual(filledPairs([kv("", ""), kv("A", "1"), kv(" ", "")]), [kv("A", "1")])
})

// --- reading a .env the way dotenv does ---------------------------------------------------------------

const env = (text) => parsePairs(text, "env")

test(".env: comments, export, colons, quotes — as dotenv 16 reads them", () => {
  const text = [
    "# comment",
    "export TOKEN=abc",
    "PLAIN=hello world # trailing",
    "HASH=abc#def",
    "SQ='single # kept'",
    'DQ="line1\\nline2"',
    "SQN='line1\\nline2'",
    "SPACED = padded value ",
    "COLON: yes",
    "EMPTY=",
    "BACK=`tick \"both\" 'kinds'`",
  ].join("\n")
  assert.deepEqual(toRecord(env(text).pairs), {
    TOKEN: "abc",
    PLAIN: "hello world",
    HASH: "abc", // a # ends an unquoted value even mid-word
    SQ: "single # kept",
    DQ: "line1\nline2", // only double quotes turn \n into a line break
    SQN: "line1\\nline2",
    SPACED: "padded value",
    COLON: "yes",
    EMPTY: "",
    BACK: "tick \"both\" 'kinds'",
  })
})

test(".env: a quote left open swallows the next lines, as it will in the app", () => {
  // dotenv 16.3.1: { MSG: 'hello\nPORT=3000\nHOST=x' } — PORT and HOST do not exist.
  assert.deepEqual(env('MSG="hello\nPORT=3000\nHOST=x"').pairs, [kv("MSG", "hello\nPORT=3000\nHOST=x")])
  // …but only up to a line ending in the same quote: with a quote mid-line in between, the open
  // quote is read as part of an unquoted value and nothing is swallowed.
  assert.deepEqual(env('A="one\nB="two"').pairs, [kv("A", '"one'), kv("B", "two")])
  // `KEY:` with nothing after takes the next line as its value.
  assert.deepEqual(env("E:\nX").pairs, [kv("E", "X")])
  // A multi-line value that does close is one row.
  assert.deepEqual(env("ML='a\nb'\nAFTER=1").pairs, [kv("ML", "a\nb"), kv("AFTER", "1")])
  // Junk after a closing quote: the line is read unquoted, then the outer quotes are stripped.
  assert.deepEqual(env('B = """').pairs, [kv("B", '"')])
})

test(".env: repeats stay as rows, lines that are not pairs are reported by number", () => {
  const r = env("A=1\n\nnope\n# c\nA=2\r\nalso nope\n1BAD=x")
  assert.deepEqual(r.pairs, [kv("A", "1"), kv("A", "2"), kv("1BAD", "x")])
  assert.deepEqual(r.skipped, [3, 6])
  assert.deepEqual(toRecord(r.pairs), { A: "2", "1BAD": "x" }, "last wins, like dotenv")
})

test(".env: a large paste reads in linear time", () => {
  const big = Array.from({ length: 5000 }, (_, i) => `KEY_${i}="value ${i}" # c`).join("\n")
  const started = performance.now()
  const r = env(`${big}\nnot a pair`)
  assert.equal(r.pairs.length, 5000)
  assert.deepEqual(r.skipped, [5001])
  assert.ok(performance.now() - started < 500, "line numbers are not recomputed per match")
})

// --- writing a .env that reads back ------------------------------------------------------------------

const VALUES = [
  "",
  "plain",
  "postgres://u:p@h:5432/db?ssl=true",
  "hello world",
  " lead",
  "trail ",
  "a#b",
  "https://example.com/#frag",
  "it's",
  'say "hi"',
  "back`tick",
  "C:\\new\\dir",
  "C:\\dir\\",
  "multi\nline",
  "multi\nline 'q'",
  "a'b\"c`d",
  "x\\ny",
  'x\\ny"',
  "'quoted'",
  '"dq"',
  "tab\tin",
  "ünïcode 日本",
  "a'b`c\\",
  "#",
  "-----BEGIN KEY-----\nMIIB\n-----END KEY-----",
]

test("toEnvFile writes every value so it reads back unchanged", () => {
  for (const value of VALUES) {
    assert.equal(hasError([kv("K", value)], "env"), false, JSON.stringify(value))
    const written = toEnvFile([kv("K", value)])
    assert.deepEqual(env(written).pairs, [kv("K", value)], `${JSON.stringify(value)} → ${written}`)
  }
})

test("a trailing backslash never sits before a closing quote, where a later line could close it", () => {
  // In quotes, dotenv reads A='C:\dir\' on as far as the next line ending in ', taking B with it.
  const pairs = [kv("A", "C:\\dir\\"), kv("B", "x\"y`z'")]
  assert.deepEqual(env(toEnvFile(pairs)).pairs, pairs)
})

test("whole files round-trip, not only single values", () => {
  // Seeded, so a failure reproduces. Read back with this file's reader, which agrees with dotenv
  // 16.3.1 on 20,000 random files (see DOTENV_LINE); 50,000 of these were also checked against
  // dotenv itself.
  let seed = 11
  const rnd = (n) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed % n
  }
  const alphabet = ["a", " ", "#", "'", '"', "`", "\\", "n", "\n"]
  let checked = 0
  for (let t = 0; t < 3000; t++) {
    const pairs = Array.from({ length: 2 + rnd(3) }, (_, k) => {
      let value = ""
      for (let i = rnd(7); i > 0; i--) value += alphabet[rnd(alphabet.length)]
      return kv(`K${k}`, value)
    })
    if (hasError(pairs, "env")) continue
    checked++
    const written = toEnvFile(pairs)
    assert.deepEqual(toRecord(env(written).pairs), toRecord(pairs), JSON.stringify(written))
  }
  assert.ok(checked > 2000, `only ${checked} files were representable`)
})

test("a value no quoting can hold is flagged, not written wrong silently", () => {
  const value = "a'b\"c`d#e"
  assert.deepEqual(codes([kv("K", value)], "env"), ["0:value:value-unquotable"])
  assert.notDeepEqual(env(toEnvFile([kv("K", value)])).pairs, [kv("K", value)])
})

test("toEnvFile leaves blank rows out and keeps the order", () => {
  assert.equal(toEnvFile([kv("B", "2"), kv("", ""), kv("A", "a b")]), "B=2\nA='a b'")
})

test("toRecord keeps __proto__ as an ordinary key", () => {
  const record = toRecord([kv("__proto__", "x"), kv("", ""), kv("a", "1")])
  assert.deepEqual(Object.keys(record), ["__proto__", "a"])
  assert.equal(Object.getPrototypeOf(record), Object.prototype)
})

// --- headers and records from a paste -----------------------------------------------------------------

test("headers paste: name: value lines, with the request line and pseudo-headers reported", () => {
  const raw = [
    "GET /api/items HTTP/1.1",
    ":authority: example.com",
    "Host: example.com:8080",
    "Accept:application/json",
    "X-Trace-Id:   abc  ",
  ].join("\r\n")
  const r = parsePairs(raw, "headers")
  assert.deepEqual(r.pairs, [
    kv("Host", "example.com:8080"),
    kv("Accept", "application/json"),
    kv("X-Trace-Id", "abc"),
  ])
  assert.deepEqual(r.skipped, [1, 2])
})

test("record paste: a JSON object, or key=value lines", () => {
  assert.deepEqual(parsePairs('{"plan":"pro","seats":5,"beta":true,"tags":["a"]}', "record").pairs, [
    kv("plan", "pro"),
    kv("seats", "5"),
    kv("beta", "true"),
    kv("tags", '["a"]'),
  ])
  const r = parsePairs("env=prod\nteam: core\njunk", "record")
  assert.deepEqual(r.pairs, [kv("env", "prod"), kv("team", "core")])
  assert.deepEqual(r.skipped, [3])
  // A broken JSON object falls back to lines rather than to nothing.
  assert.deepEqual(parsePairs("{ not json", "record").skipped, [1])
})

test("only pair-shaped pastes are split", () => {
  assert.equal(shouldSplitPaste("A=1\nB=2", "env"), true)
  assert.equal(shouldSplitPaste("export API_KEY=abc\n", "env"), true)
  assert.equal(shouldSplitPaste("API_KEY", "env"), false)
  assert.equal(shouldSplitPaste("Authorization: Bearer x", "headers"), true)
  assert.equal(shouldSplitPaste("https://example.com", "headers"), false, "no space after the colon")
  assert.equal(shouldSplitPaste("Content-Type", "headers"), false)
  assert.equal(shouldSplitPaste('{"a":1}', "record"), true)
  assert.equal(shouldSplitPaste("color=blue", "record"), true)
  assert.equal(shouldSplitPaste("color", "record"), false)
})

test("which values start hidden", () => {
  for (const key of ["API_KEY", "STRIPE_SECRET_KEY", "Authorization", "Cookie", "GITHUB_TOKEN", "DB_PASSWORD"]) {
    assert.equal(isSensitivePair(kv(key, "x")), true, key)
  }
  assert.equal(isSensitivePair(kv("DATABASE_URL", "postgres://app:s3cret@db:5432/app")), true)
  assert.equal(isSensitivePair(kv("DATABASE_URL", "postgres://db:5432/app")), false)
  assert.equal(isSensitivePair(kv("PORT", "3000")), false)
})

// --- the component -------------------------------------------------------------------------------------

function show(props) {
  const emitted = []
  const instance = render(KeyValueEditor, { ...props, onChange: (next) => emitted.push(next) })
  const nodes = () => walk(instance.tree)
  const field = (row, which) =>
    nodes().find((n) => n.props?.["data-kv-row"] === row && n.props?.["data-kv-field"] === which)
  // The toggle rendered after a row's value field. One walk, because every walk re-runs the row
  // render prop and hands back new element objects.
  const eye = (row) => {
    const all = nodes()
    const at = all.findIndex((n) => n.props?.["data-kv-row"] === row && n.props?.["data-kv-field"] === "value")
    const next = all.findIndex((n, i) => i > at && n.props?.["data-kv-field"] === "key")
    return all.find(
      (n, i) => i > at && (next < 0 || i < next) && n.type === "button" && "aria-pressed" in n.props
    )
  }
  const status = () => nodes().find((n) => n.props?.role === "status")
  const paste = (row, text) => {
    let prevented = false
    field(row, "key").props.onPaste({
      clipboardData: { getData: (type) => (type === "text/plain" ? text : "") },
      preventDefault: () => (prevented = true),
    })
    instance.rerender()
    return prevented
  }
  return { instance, emitted, nodes, field, eye, status, paste }
}

test("an issue marks its field invalid and is wired to it", () => {
  const ui = show({ mode: "headers", value: [kv("X Bad", "ok"), kv("Accept", "a"), kv("accept", "b")] })
  const key0 = ui.field(0, "key")
  assert.equal(key0.props["aria-invalid"], true)
  const described = key0.props["aria-describedby"].split(" ")
  const items = ui.nodes().filter((n) => n.type === "li")
  for (const id of described) assert.ok(items.some((li) => li.props.id === id), id)
  // A warning is described but does not mark the field invalid.
  const key2 = ui.field(2, "key")
  assert.equal(key2.props["aria-invalid"], undefined)
  assert.ok(key2.props["aria-describedby"])
  // A clean field carries neither.
  assert.equal(ui.field(1, "key").props["aria-invalid"], undefined)
  assert.equal(ui.field(1, "key").props["aria-describedby"], undefined)
  // The severity is in the text, not only in the colour.
  const text = JSON.stringify(items.map((li) => li.props.children))
  assert.match(text, /Error: /)
  assert.match(text, /Note: /)
})

test("fields are left unformatted for the keyboard", () => {
  const ui = show({ mode: "env", value: [kv("A", "1")] })
  for (const which of ["key", "value"]) {
    const p = ui.field(0, which).props
    assert.equal(p.spellCheck, false)
    assert.equal(p.autoCapitalize, "off")
    assert.equal(p.autoCorrect, "off")
    assert.equal(p.autoComplete, "off")
  }
})

test("secret-looking values start hidden, and the eye button is a real toggle", () => {
  const ui = show({ mode: "env", value: [kv("API_KEY", "sk_live_x"), kv("PORT", "3000")] })
  assert.equal(ui.field(0, "value").props.type, "password")
  assert.equal(ui.field(0, "value").props["data-1p-ignore"], "")
  assert.equal(ui.field(1, "value").props.type, "text")
  const button = ui.eye(0)
  assert.equal(button.props["aria-pressed"], false)
  assert.equal(button.props["aria-label"], "Show value of API_KEY")
  button.props.onClick()
  ui.instance.rerender()
  assert.equal(ui.field(0, "value").props.type, "text")
  assert.equal(ui.eye(0).props["aria-pressed"], true)
  assert.equal(ui.eye(0).props["aria-label"], "Show value of API_KEY", "the name does not change")
  // A row that was not hidden can be hidden by hand.
  ui.eye(1).props.onClick()
  ui.instance.rerender()
  assert.equal(ui.field(1, "value").props.type, "password")
})

test("mask='none' shows every value and drops the buttons; mask='all' hides every one", () => {
  const none = show({ mode: "env", mask: "none", value: [kv("API_KEY", "x")] })
  assert.equal(none.field(0, "value").props.type, "text")
  assert.equal(none.nodes().filter((n) => n.props?.["aria-pressed"] !== undefined).length, 0)
  const all = show({ mode: "record", mask: "all", value: [kv("color", "blue")] })
  assert.equal(all.field(0, "value").props.type, "password")
})

test("pasting a file into a blank row replaces it with the rows, and says what was skipped", () => {
  const ui = show({ mode: "env", value: [kv("KEEP", "1"), kv("", "")] })
  assert.equal(ui.paste(1, "A=1\nnope\nB='two words'"), true)
  assert.deepEqual(ui.emitted.at(-1), [kv("KEEP", "1"), kv("A", "1"), kv("B", "two words")])
  assert.equal(
    ui.status().props.children,
    "Added 2 variables from the paste. Skipped line 2, which is not a variable."
  )
})

test("pasting into a filled row keeps it and inserts after it", () => {
  const ui = show({ mode: "headers", value: [kv("Accept", "a"), kv("X-Last", "z")] })
  assert.equal(ui.paste(0, "X-One: 1\nX-Two: 2"), true)
  assert.deepEqual(ui.emitted.at(-1), [kv("Accept", "a"), kv("X-One", "1"), kv("X-Two", "2"), kv("X-Last", "z")])
})

test("a paste respects max and says how many did not fit", () => {
  const ui = show({ mode: "env", max: 3, value: [kv("A", "1"), kv("", "")] })
  ui.paste(1, "B=2\nC=3\nD=4")
  assert.deepEqual(ui.emitted.at(-1), [kv("A", "1"), kv("B", "2"), kv("C", "3")])
  assert.match(ui.status().props.children, /1 variable did not fit\./)
})

test("a plain name is pasted as a name", () => {
  const ui = show({ mode: "env", value: [kv("", "")] })
  assert.equal(ui.paste(0, "API_KEY"), false)
  assert.equal(ui.emitted.length, 0)
  // A value field never splits — values hold `=` and line breaks of their own.
  assert.equal(ui.field(0, "value").props.onPaste, undefined)
})

test("the paste report clears on the next edit, and uncontrolled editing works", () => {
  const ui = show({ mode: "env", defaultValue: [kv("", "")] })
  ui.paste(0, "A=1\nB=2")
  assert.notEqual(ui.status().props.children, "")
  ui.field(0, "value").props.onChange({ target: { value: "changed" } })
  ui.instance.rerender()
  assert.equal(ui.status().props.children, "")
  assert.deepEqual(ui.emitted.at(-1), [kv("A", "changed"), kv("B", "2")])
  assert.equal(ui.field(0, "value").props.value, "changed")
})

test("the noun follows the destination", () => {
  for (const [mode, noun] of [["headers", "header"], ["env", "variable"], ["record", "entry"]]) {
    const ui = show({ mode, value: [kv("a", "b")] })
    const fields = ui.nodes().find((n) => n.type === RepeatableFields)
    assert.equal(fields.props.noun, noun, mode)
  }
})
