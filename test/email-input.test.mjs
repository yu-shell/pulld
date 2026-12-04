// A box for an email address looks finished in one line: `<input type="email">`, or a regex copied
// from a search result. The cases below are written to fail against those and the fixes they grow
// into:
//
//   - `split("@")` or `indexOf("@")`, which cut `"a@b"@example.com` in the wrong place,
//   - `toLowerCase()` over the whole address, which changes a local part the receiver may care about,
//   - "normalising" away `+tags` and dots, which merges two people's addresses,
//   - a strict dot-atom check, which locks out docomo's `taro..yamada@docomo.ne.jp` — a real mailbox,
//   - `type="email"`'s own rule, which takes `a@b` and refuses quoted and international addresses,
//   - an IME's fullwidth `＠`, and a pasted `Name <a@b.com>` or `mailto:` link, refused with no way out,
//   - a domain stored as typed (`日本.jp`, `EXAMPLE.COM`) when mail servers see punycode lowercase,
//   - and an empty box reported as an invalid one.
import { test } from "node:test"
import assert from "node:assert/strict"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

import { loadComponent, render, walk, byTag, byRole } from "./_react-harness.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")

const urlInput = loadComponent(join(ROOT, "registry/ui/url-input.tsx"))
const { COMMON_DOMAINS, EmailInput, parseEmailText, sameAddress, splitAddress, suggestDomain } = loadComponent(
  join(ROOT, "registry/ui/email-input.tsx"),
  { stubs: { "@/registry/ui/url-input": urlInput } }
)

const parse = (text, options) => parseEmailText(text, options)
const codeOf = (text, options) => parse(text, options).issue?.code ?? null

// --- the empty box --------------------------------------------------------------------------------

test("an empty box has no issue, and an unreadable one does", () => {
  for (const text of ["", "  ", "\n", " "]) {
    const r = parse(text)
    assert.equal(r.email, null)
    assert.equal(r.issue, null, `${JSON.stringify(text)} is empty, not wrong`)
    assert.equal(r.value, "")
  }
  const r = parse("taro")
  assert.equal(r.issue.code, "missing-at")
  assert.equal(r.issue.level, "error")
  assert.equal(r.value, "")
})

test("a plain address passes, trimmed, as typed on the left", () => {
  const r = parse("  Taro.Yamada@Example.COM \n")
  assert.equal(r.issue, null)
  assert.equal(r.value, "Taro.Yamada@example.com", "the domain loses its case; the local part keeps it")
  assert.equal(r.email.local, "Taro.Yamada")
  assert.equal(r.email.domain, "example.com")
  assert.equal(r.email.display, "Taro.Yamada@example.com")
  assert.deepEqual(r.notes, [])
})

// --- where the @ is -------------------------------------------------------------------------------

test("the domain is found from the last @, because the local part may hold one", () => {
  const text = '"a@b"@example.com'
  // The runtime fact the function exists for.
  assert.equal(text.split("@").length, 3)
  assert.equal(text.indexOf("@"), 2)
  assert.deepEqual(splitAddress(text), { local: '"a@b"', domain: "example.com" })
  assert.equal(splitAddress("no-at-here"), null)
  const r = parse(text)
  assert.equal(r.value, '"a@b"@example.com')
  assert.equal(r.issue.code, "quoted")
  assert.equal(r.issue.level, "warning", "legal, so it stands")
})

test("the plainly broken shapes are refused, each saying which part", () => {
  const cases = {
    "@example.com": ["empty-local", /nothing before the @/],
    "taro@": ["empty-domain", /nothing after the @/],
    "taro@localhost": ["no-dot", /has no dot/],
    "taro@b": ["no-dot", /like example\.com/],
    "taro yamada@example.com": ["space", /space before the @/],
    "taro@exa mple.com": ["space", /space after the @/],
    "ta(ro@example.com": ["local-character", /"\(" cannot appear/],
    "ta,ro@example.com": ["local-character", /","/],
    ".taro@example.com": ["local-dots", /start with a dot/],
    "ta..ro@example.com": ["local-dots", /two dots in a row/],
    "taro.@example.com": ["local-dots", /end with a dot/],
    '"taro@example.com': ["local-character", /quotes/],
    "taro@[192.0.2.1]": ["address-literal", /no mail provider/],
    "taro@192.0.2.1": ["address-literal", /numeric address/],
    "taro@example..com": ["bad-domain", /two dots in a row/],
    "taro@-example.com": ["bad-domain", /hyphen/],
    "taro@example-.com": ["bad-domain", /hyphen/],
    "taro@ex_ample.com": ["bad-domain", /character no mail domain/],
    "taro@ex/ample.com": ["bad-domain", /"\/"/],
    "taro@ex%41mple.com": ["bad-domain", /"%"/],
    "taro@example.123": ["bad-domain", /not a domain/],
  }
  for (const [text, [code, message]] of Object.entries(cases)) {
    const r = parse(text)
    assert.equal(r.issue?.code, code, text)
    assert.equal(r.issue.level, "error", text)
    assert.match(r.issue.message, message, text)
    assert.equal(r.value, "", `${text} posts nothing`)
    assert.equal(r.email, null)
  }
})

test("a bare number after the @ is an address to the URL parser, and still refused", () => {
  // The runtime fact: the parser the domain check leans on reads `123` as IPv4.
  assert.equal(new URL("http://123/").hostname, "0.0.0.123")
  assert.equal(codeOf("taro@123"), "address-literal")
})

test("the limits are bytes, not characters", () => {
  const local64 = "a".repeat(64)
  assert.equal(codeOf(`${local64}@example.com`), null)
  assert.equal(codeOf(`${local64}a@example.com`), "too-long")
  // 22 three-byte characters are 66 bytes, though only 22 characters long.
  const wide = "用".repeat(22)
  assert.equal(wide.length, 22)
  const r = parse(`${wide}@example.com`)
  assert.equal(r.issue.code, "too-long")
  assert.match(r.issue.message, /66 bytes/)
  assert.equal(codeOf(`${"用".repeat(21)}@example.com`), "international", "63 bytes stand")
  // 254 for the whole address, which a long domain reaches.
  const label = "b".repeat(60)
  const domain = `${label}.${label}.${label}.${"c".repeat(40)}.com` // 227 characters
  assert.equal(codeOf(`${"a".repeat(26)}@${domain}`), null, "254 stands")
  assert.equal(`${"a".repeat(26)}@${domain}`.length, 254)
  const over = parse(`${"a".repeat(27)}@${domain}`)
  assert.equal(over.issue.code, "too-long")
  assert.match(over.issue.message, /255 bytes long; mail allows 254/)
  assert.equal(codeOf(`a@${"d".repeat(64)}.com`), "bad-domain")
})

// --- what the paste brings in ---------------------------------------------------------------------

test("fullwidth text from an IME is refused with the halfwidth address offered", () => {
  const r = parse("ｔａｒｏ＠ｅｘａｍｐｌｅ．ｃｏｍ")
  assert.equal(r.issue.code, "fullwidth")
  assert.match(r.issue.message, /＠ is the fullwidth one/)
  assert.equal(r.suggestion, "taro@example.com")
  assert.equal(r.value, "")
  // Only the @ fullwidth: the commonest slip, since the IME stays on after a Japanese name.
  assert.equal(parse("taro＠example.com").suggestion, "taro@example.com")
  // A fullwidth letter with a halfwidth @ gets the other message.
  const letters = parse("ｔaro@example.com")
  assert.equal(letters.issue.code, "fullwidth")
  assert.match(letters.issue.message, /fullwidth characters/)
  assert.equal(letters.suggestion, "taro@example.com")
  // The ideographic space becomes a space, and the repair is offered only if it stands.
  assert.equal(parse("taro　@example.com").suggestion, null)
  assert.equal(parse("ｔａｒｏ＠").suggestion, null)
})

test("a pasted name-and-address or mailto: link offers the address inside", () => {
  const named = parse('"Yamada, Taro" <Taro@Example.com>')
  assert.equal(named.issue.code, "display-name")
  assert.equal(named.suggestion, "Taro@example.com")
  assert.equal(named.value, "")
  const bracketed = parse("<taro@example.com>")
  assert.equal(bracketed.issue.code, "display-name")
  assert.match(bracketed.issue.message, /angle brackets/)
  assert.equal(bracketed.suggestion, "taro@example.com")
  const link = parse("MAILTO:taro%2Bnews@example.com?subject=Hi")
  assert.equal(link.issue.code, "mailto")
  assert.equal(link.suggestion, "taro+news@example.com", "the escape is decoded and the query dropped")
  // A broken escape is kept as typed, and `%` is a legal character before the @.
  assert.equal(parse("mailto:%E0%A4%A@example.com").suggestion, "%E0%A4%A@example.com")
  assert.equal(parse("mailto:").suggestion, null, "no address inside, nothing offered")
  assert.equal(parse("Taro <nobody>").suggestion, null)
})

test("several addresses are refused as several, not as one bad one", () => {
  for (const text of ["a@example.com, b@example.com", "a@example.com;b@example.com", "a@example.com b@example.com"]) {
    const r = parse(text)
    assert.equal(r.issue.code, "several", text)
    assert.match(r.issue.message, /2 addresses/)
  }
  assert.match(parse("a@x.com,b@x.com,c@x.com").issue.message, /3 addresses/)
  // A quoted local part may hold a space and an @, and is one address.
  assert.equal(codeOf('"a b@c"@example.com'), "quoted")
  assert.equal(codeOf('"a@b c@d"@example.com'), "quoted", "two @-bearing pieces inside quotes are still one address")
})

test("a dot at the very end is the sentence it was copied from", () => {
  const r = parse("taro@example.com.")
  assert.equal(r.issue.code, "trailing-dot")
  assert.equal(r.suggestion, "taro@example.com")
  assert.equal(parse("taro@example.com...").suggestion, "taro@example.com")
})

// --- the legal but risky ---------------------------------------------------------------------------

test("docomo's and au's dotted addresses stand as a warning, and only on those domains", () => {
  for (const text of ["taro..yamada@docomo.ne.jp", "taro.@docomo.ne.jp", "taro..@ezweb.ne.jp"]) {
    const r = parse(text)
    assert.equal(r.issue.code, "carrier-dots", text)
    assert.equal(r.issue.level, "warning")
    assert.equal(r.value, text, "posted exactly as the carrier issued it")
  }
  assert.match(parse("a..b@docomo.ne.jp").issue.message, /Two dots in a row.*docomo\.ne\.jp issued/)
  assert.match(parse("a.@docomo.ne.jp").issue.message, /A dot right before the @/)
  // A leading dot is not one of the shapes the carrier lists.
  assert.equal(codeOf(".taro@docomo.ne.jp"), "local-dots")
  // Elsewhere the same shapes are refused.
  assert.equal(codeOf("taro..yamada@gmail.com"), "local-dots")
  // The domain is compared after it is lowercased.
  assert.equal(codeOf("taro..yamada@DOCOMO.NE.JP"), "carrier-dots")
})

test("an international local part stands as a warning, or is refused when asked", () => {
  const r = parse("用户@example.com")
  assert.equal(r.issue.code, "international")
  assert.equal(r.issue.level, "warning")
  assert.equal(r.value, "用户@example.com")
  assert.equal(codeOf("用户@example.com", { international: false }), "international-refused")
  assert.equal(parse("用户@example.com", { international: false }).value, "")
  // Composed, so the same letters from two keyboards are one address.
  const decomposed = "josé@example.com"
  assert.equal(parse(decomposed).value, "josé@example.com")
})

test("an international domain is posted as punycode and shown as itself", () => {
  const r = parse("taro@日本.jp")
  assert.equal(r.issue, null)
  assert.equal(r.value, "taro@xn--wgv71a.jp")
  assert.equal(r.email.domain, "xn--wgv71a.jp")
  assert.equal(r.email.displayDomain, "日本.jp")
  assert.equal(r.email.display, "taro@日本.jp")
  assert.match(r.notes[0], /Sent as taro@xn--wgv71a\.jp/)
  // Typing the punycode reaches the same address and shows the same name.
  assert.equal(parse("taro@XN--WGV71A.JP").value, "taro@xn--wgv71a.jp")
  assert.equal(parse("taro@XN--WGV71A.JP").email.display, "taro@日本.jp")
})

test("a lookalike domain is flagged, and typing it as punycode does not hide it", () => {
  for (const text of ["taro@аpple.com", "taro@xn--pple-43d.com"]) {
    const r = parse(text)
    assert.equal(r.issue.code, "lookalike", text)
    assert.equal(r.issue.level, "warning")
    assert.match(r.issue.message, /Underneath it is xn--pple-43d\.com/)
    assert.equal(r.value, "taro@xn--pple-43d.com")
  }
  assert.equal(codeOf("taro@пример.рф"), null, "an all-Cyrillic name under .рф is just Russian")
})

test("a likely typo of a big provider is a warning with the fix offered", () => {
  const cases = {
    "taro@gmial.com": "gmail.com",
    "taro@gmail.con": "gmail.com",
    "taro@gmail.co": "gmail.com",
    "taro@gmaill.com": "gmail.com",
    "taro@hotmial.com": "hotmail.com",
    "taro@yahoo.com.jp": "yahoo.co.jp",
    "taro@docomo.ne.jo": "docomo.ne.jp",
    "taro@example.con": "example.com",
    "taro@shop.cmo": "shop.com",
  }
  for (const [text, domain] of Object.entries(cases)) {
    const r = parse(text)
    assert.equal(r.issue?.code, "typo", text)
    assert.equal(r.issue.level, "warning")
    assert.equal(r.suggestion, `taro@${domain}`, text)
    assert.match(r.issue.message, new RegExp(`Did you mean taro@${domain.replace(/\./g, "\\.")}\\?`))
    assert.equal(r.value, text, "the address as typed still stands")
  }
  // The local part is kept, case and all.
  assert.equal(parse("Taro+news@gmial.com").suggestion, "Taro+news@gmail.com")
  // Real providers one edit from another are recognised, not corrected.
  for (const text of ["taro@mail.com", "taro@gmail.com", "taro@me.com", "taro@hotmail.co.jp", "taro@au.com"]) {
    assert.equal(codeOf(text), null, text)
  }
  // Short names are not corrected towards: one edit from aol.com is mostly someone's real domain.
  assert.equal(codeOf("taro@aul.com"), null)
  assert.equal(codeOf("taro@qq.co"), null)
  // Turned off, or given another list.
  assert.equal(codeOf("taro@gmial.com", { knownDomains: false }), null)
  assert.equal(codeOf("taro@example.con", { knownDomains: false }), null)
  assert.equal(parse("taro@acme-corp.co", { knownDomains: ["acme-corp.com"] }).suggestion, "taro@acme-corp.com")
})

test("suggestDomain guesses only when one name is that close", () => {
  assert.equal(suggestDomain("gmail.com"), null)
  assert.equal(suggestDomain("GMIAL.COM"), "gmail.com")
  assert.equal(suggestDomain("gnail.com"), "gmail.com")
  assert.equal(suggestDomain("gmail.cm"), "gmail.com")
  assert.equal(suggestDomain("gmal.com"), "gmail.com")
  assert.equal(suggestDomain("ygmail.com"), "gmail.com")
  assert.equal(suggestDomain("gamil.com"), "gmail.com", "a swapped pair is one edit")
  assert.equal(suggestDomain("gmail.comx"), "gmail.com")
  assert.equal(suggestDomain("gmail.cx"), null, "two edits away")
  assert.equal(suggestDomain("agmil.com"), null, "two swaps away")
  assert.equal(suggestDomain("example.org"), null)
  // Two candidates at one edit: no guess.
  assert.equal(suggestDomain("abcde.org", ["abcdf.org", "abcdg.org"]), null)
  assert.equal(suggestDomain("abcde.org", ["abcdf.org"]), "abcdf.org")
  // Two candidates mean no `.con` fallback either.
  assert.equal(suggestDomain("abcde.con", ["abcde.cos", "abcde.cot"]), null)
  for (const slip of ["con", "cmo", "ocm", "comm", "coom", "vom", "xom", "cpm"]) {
    assert.equal(suggestDomain(`shop.${slip}`), "shop.com", slip)
  }
  assert.ok(COMMON_DOMAINS.includes("gmail.com"))
  assert.equal(new Set(COMMON_DOMAINS).size, COMMON_DOMAINS.length, "no duplicates")
})

// --- identity --------------------------------------------------------------------------------------

test("sameAddress compares the domain loosely and the local part exactly", () => {
  assert.equal(sameAddress("taro@example.com", " taro@EXAMPLE.com "), true)
  assert.equal(sameAddress("taro@日本.jp", "taro@xn--wgv71a.jp"), true)
  assert.equal(sameAddress("Taro@example.com", "taro@example.com"), false, "the receiver may tell them apart")
  assert.equal(sameAddress("Taro@example.com", "taro@example.com", { ignoreLocalCase: true }), true)
  // Folding is ASCII only: a Unicode lowercase is not one-to-one.
  assert.equal("İ".toLowerCase().length, 2)
  assert.equal(sameAddress("İ@example.com", "i̇@example.com", { ignoreLocalCase: true }), false)
  // Nothing is "normalised" away.
  assert.equal(sameAddress("taro+news@gmail.com", "taro@gmail.com", { ignoreLocalCase: true }), false)
  assert.equal(sameAddress("t.aro@gmail.com", "taro@gmail.com", { ignoreLocalCase: true }), false)
  assert.equal(sameAddress("taro@a.com", "taro@b.com"), false)
  assert.equal(sameAddress("", ""), false, "nothing is not the same as nothing")
  assert.equal(sameAddress("taro", "taro"), false)
  // Options reach the parse.
  assert.equal(sameAddress("用户@a.com", "用户@a.com", { international: false }), false)
})

// --- the field ------------------------------------------------------------------------------------

const fieldOf = (props) => {
  const r = render(EmailInput, props)
  const nodes = walk(r.tree)
  return {
    r,
    nodes,
    box: byTag(nodes, "input").find((i) => i.props.type === "text"),
    hidden: byTag(nodes, "input").filter((i) => i.props.type === "hidden"),
    buttons: byTag(nodes, "button"),
    status: byRole(nodes, "status")[0],
    group: byRole(nodes, "group")[0],
  }
}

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

test("the field is a labelled text box that asks for the email keyboard and autofill", () => {
  const f = fieldOf({ defaultValue: "taro@example.com" })
  assert.equal(f.group.props["aria-label"], "Email")
  // type="email" refuses legal addresses and takes a@b, so the keyboard and autofill are asked for alone.
  assert.equal(f.box.props.type, "text")
  assert.equal(f.box.props.inputMode, "email")
  assert.equal(f.box.props.autoComplete, "email")
  assert.equal(f.box.props.autoCapitalize, "none")
  assert.equal(f.box.props.spellCheck, false)
  assert.equal(f.box.props.placeholder, "name@example.com")
  assert.equal(f.box.props["aria-invalid"], undefined)
  const label = byTag(f.nodes, "label")[0]
  assert.equal(label.props.htmlFor, f.box.props.id)
  const described = f.box.props["aria-describedby"].split(" ")
  assert.equal(described[0], f.status.props.id)
  assert.ok(f.nodes.some((n) => n.props?.id === described[1]), "both describedby targets exist")
  assert.equal(f.status.props["aria-live"], "polite")
  assert.equal(textOf(f.status), "taro@example.com")
  assert.equal(fieldOf({}).status.props.className.includes("text-muted-foreground"), true)
  assert.match(textOf(fieldOf({}).status), /such as name@example\.com/)
  assert.equal(fieldOf({ label: "Work email" }).group.props["aria-label"], "Work email")
  assert.equal(fieldOf({ autoComplete: "username" }).box.props.autoComplete, "username", "the caller's props win")
})

test("only an error marks the box; a warning leaves it alone", () => {
  const bad = fieldOf({ defaultValue: "taro@b" })
  assert.equal(bad.box.props["aria-invalid"], true)
  assert.match(bad.box.props.className, /border-destructive/)
  assert.match(bad.status.props.className, /text-destructive/)
  const warned = fieldOf({ defaultValue: "taro@gmial.com" })
  assert.equal(warned.box.props["aria-invalid"], undefined)
  assert.doesNotMatch(warned.box.props.className, /border-destructive/)
  assert.match(textOf(warned.status), /Did you mean/)
  const blank = fieldOf({ defaultValue: "" })
  assert.equal(blank.box.props["aria-invalid"], undefined, "an empty box is not red")
})

test("repairs and the posted form are offered on buttons, never applied unasked", () => {
  const f = fieldOf({ defaultValue: "taro＠example.com" })
  assert.equal(f.box.props.value, "taro＠example.com", "the box keeps what was typed")
  assert.equal(f.buttons.length, 1)
  assert.equal(f.buttons[0].props.type, "button", "it cannot submit the form it sits in")
  assert.match(textOf(f.buttons[0]), /^taro@example\.com — put this in the box instead$/)
  f.buttons[0].props.onClick()
  f.r.rerender()
  assert.equal(byTag(walk(f.r.tree), "input").find((i) => i.props.type === "text").props.value, "taro@example.com")
  assert.equal(byTag(walk(f.r.tree), "button").length, 0, "nothing left to offer")
  // The posted form, when it differs from the text.
  const upper = fieldOf({ defaultValue: "Taro@EXAMPLE.com" })
  assert.deepEqual(upper.buttons.map((b) => b.props.title), ["Taro@example.com"])
  assert.match(textOf(upper.buttons[0]), /the form this field posts/)
  // A typo offers the fix and not, beside it, the unchanged posted form.
  assert.deepEqual(fieldOf({ defaultValue: "Taro@GMIAL.com" }).buttons.map((b) => b.props.title), ["Taro@gmail.com"])
  assert.equal(fieldOf({ defaultValue: "taro@example.com" }).buttons.length, 0)
  assert.equal(fieldOf({ defaultValue: "taro＠example.com", disabled: true }).buttons[0].props.disabled, true)
})

test("the hidden input posts the address, and nothing while there is none", () => {
  const ok = fieldOf({ defaultValue: "taro@日本.jp", name: "email" })
  assert.equal(ok.hidden.length, 1)
  assert.equal(ok.hidden[0].props.name, "email")
  assert.equal(ok.hidden[0].props.value, "taro@xn--wgv71a.jp")
  assert.equal(ok.hidden[0].props.disabled, false)
  assert.match(textOf(ok.status), /^taro@日本\.jp$/)
  const note = ok.nodes.find((n) => n.props?.id === ok.box.props["aria-describedby"].split(" ")[1])
  assert.match(textOf(note), /Sent as taro@xn--wgv71a\.jp/)
  const refused = fieldOf({ defaultValue: "taro@", name: "email" })
  assert.equal(refused.hidden[0].props.value, "")
  assert.equal(refused.hidden[0].props.disabled, true, "a disabled input is not posted at all")
  assert.equal(fieldOf({ defaultValue: "a..b@docomo.ne.jp", name: "e" }).hidden[0].props.value, "a..b@docomo.ne.jp")
  assert.equal(fieldOf({ defaultValue: "a@b.com" }).hidden.length, 0)
})

test("onValueChange hears an address, and another spelling of it is not a change", () => {
  const seen = []
  const f = fieldOf({ defaultValue: "taro@example.com", onValueChange: (v) => seen.push(v) })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].address, "taro@example.com")
  assert.equal(seen[0].warning, null)
  f.box.props.onChange({ target: { value: " taro@EXAMPLE.COM " } })
  f.r.rerender()
  assert.equal(seen.length, 1)
  const box = () => byTag(walk(f.r.tree), "input").find((i) => i.props.type === "text")
  box().props.onChange({ target: { value: "Taro@example.com" } })
  f.r.rerender()
  assert.equal(seen.length, 2, "the local part's case is a different address")
  box().props.onChange({ target: { value: "taro@" } })
  f.r.rerender()
  assert.equal(seen[2], null)
  // The warning travels with the value.
  const warned = []
  fieldOf({ defaultValue: "taro@gmial.com", onValueChange: (v) => warned.push(v) })
  assert.equal(warned[0].warning, "typo")
  assert.equal(warned[0].address, "taro@gmial.com")
  const blank = []
  fieldOf({ onValueChange: (v) => blank.push(v) })
  assert.deepEqual(blank, [null])
})

test("a controlled value replaces the box only when it is a different string", () => {
  const r = render(EmailInput, { value: "a@example.com" })
  const boxOf = (tree) => byTag(walk(tree), "input").find((i) => i.props.type === "text")
  assert.equal(boxOf(r.tree).props.value, "a@example.com")
  r.update({ value: "b@example.com" })
  assert.equal(boxOf(r.tree).props.value, "b@example.com")
  r.update({ value: "b@example.com" })
  assert.equal(boxOf(r.tree).props.value, "b@example.com")
  r.unmount()
})

test("options given to the field reach the parse", () => {
  assert.equal(fieldOf({ defaultValue: "用户@a.com", international: false }).box.props["aria-invalid"], true)
  assert.equal(fieldOf({ defaultValue: "用户@a.com" }).box.props["aria-invalid"], undefined)
  assert.equal(fieldOf({ defaultValue: "taro@gmial.com", knownDomains: false }).buttons.length, 0)
})
