// A box for a URL looks finished in one line: `<input type="url">`, or `try { new URL(text) }`. The
// cases below are written to fail against those and against the implementations they grow into:
//
//   - `new URL` tried first with `https://` added only when it throws, which takes `localhost:3000`
//     as a URL whose scheme is `localhost:` — it does not throw,
//   - a blocklist written as `startsWith("javascript:")`, which a tab, a line break or a leading
//     control character walks straight past while the parsed URL is still `javascript:`,
//   - duplicate detection on the typed text, which misses the slash, the port and the case the
//     parser rewrites,
//   - `evil.com@good.com` described as "a login", when the point is which of the two is the host,
//   - a punycode decoder that only decodes, which shows fullwidth `ａｐｐｌｅ.com` for a label no
//     registry can issue,
//   - `*.example.com` accepted because the parser accepts it, when Chrome and Node then disagree
//     on how to write it,
//   - an origin allowlist that keeps the slash an Origin header never has,
//   - https assumed for `localhost:3000`, which is a dev server that speaks http,
//   - and an empty box reported as an invalid one.
import { test } from "node:test"
import assert from "node:assert/strict"
import url from "node:url"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

import { loadComponent, render, walk, byTag, byRole } from "./_react-harness.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")

const {
  DEFAULT_SCHEMES,
  decodePunycode,
  domainToUnicode,
  lookalikeReason,
  parseUrlText,
  sameUrl,
  UrlInput,
} = loadComponent(join(ROOT, "registry/ui/url-input.tsx"))

const parse = (text, options) => parseUrlText(text, options)
const valueOf = (text, options) => parse(text, options).value

// --- the empty box --------------------------------------------------------------------------------

test("an empty box and an unreadable box are different answers", () => {
  for (const text of ["", "   ", "\t", " "]) {
    const r = parse(text)
    assert.equal(r.url, null)
    assert.equal(r.issue, null, `${JSON.stringify(text)} is empty, not wrong`)
    assert.equal(r.value, "")
  }
  const junk = parse("https://")
  assert.equal(junk.url, null)
  assert.equal(junk.issue.code, "not-a-url")
  assert.equal(junk.issue.level, "error")
  assert.match(junk.issue.message, /no host/)
})

test("the defaults are https and http, and nothing else", () => {
  assert.deepEqual([...DEFAULT_SCHEMES], ["https", "http"])
})

// --- is there a scheme? ---------------------------------------------------------------------------

test("a bare host is what people type, so it gets a scheme rather than a refusal", () => {
  // The runtime fact the field exists to absorb.
  assert.throws(() => new URL("example.com"), TypeError)
  const r = parse("example.com")
  assert.equal(r.value, "https://example.com/")
  assert.equal(r.url.schemeAssumed, true)
  assert.equal(r.issue, null)
  assert.match(r.notes[0], /https:\/\/ is assumed/)
  // A path, a query and a space in the path all come along.
  assert.equal(valueOf("www.example.com/hooks/a b?x=1"), "https://www.example.com/hooks/a%20b?x=1")
  // A scheme-relative URL is the same case with the slashes already typed.
  assert.equal(valueOf("//example.com"), "https://example.com/")
  // And an explicit scheme is never reported as assumed.
  assert.equal(parse("https://example.com").url.schemeAssumed, false)
  assert.deepEqual(parse("https://example.com").notes, [])
})

test("localhost:3000 is a host and a port, although new URL reads it as a scheme", () => {
  // Measured: neither of these throws. Each is a URL whose scheme is the host somebody typed.
  assert.equal(new URL("localhost:3000").protocol, "localhost:")
  assert.equal(new URL("localhost:3000").origin, "null")
  assert.equal(new URL("example.com:8080/path").protocol, "example.com:")
  // The field decides "is this a scheme" before parsing, from what follows the colon.
  assert.equal(valueOf("example.com:8080/path"), "https://example.com:8080/path")
  assert.equal(valueOf("localhost:3000"), "http://localhost:3000/")
  assert.equal(valueOf("example.com:"), "https://example.com/")
  // A known scheme stays a scheme even when what follows is all digits.
  assert.equal(parse("tel:5551234").issue.code, "scheme-not-accepted")
  // An unknown scheme whose "port" is not a number is named for what it most likely is.
  const odd = parse("a.com:abc")
  assert.equal(odd.issue.code, "scheme-not-accepted")
  assert.match(odd.issue.message, /scheme is "a\.com:"/)
  assert.match(odd.issue.message, /port number/)
  // A word of letters before the colon is still a scheme when the caller accepts it.
  assert.equal(valueOf("myapp:8080", { schemes: ["https", "myapp"] }), "myapp:8080")
})

test("every known scheme followed by a number stays a scheme, not a host", () => {
  // The list only shows when what follows the colon looks like a port, so each entry is pinned
  // that way. Without `javascript` in it, `javascript:1` became https://javascript:1/ — accepted.
  for (const scheme of [
    "http", "https", "ws", "wss", "ftp", "file", "mailto", "tel", "sms", "data", "javascript",
    "vbscript", "blob", "about", "urn", "ssh", "sftp", "git", "irc", "magnet", "webcal", "xmpp",
  ]) {
    // Twice: with the defaults, and with a list that accepts neither http nor https, so those two
    // are held by the known list itself and not by being accepted. The list has to leave a scheme
    // to guess with, or a misread one ends at "scheme-required" and looks the same as a refusal.
    for (const options of [undefined, { schemes: ["wss"] }]) {
      const r = parse(`${scheme}:1`, options)
      assert.ok(!(r.url && r.url.schemeAssumed), `${scheme}:1 was read as a host and a port`)
      assert.notEqual(r.url?.hostname, scheme, scheme)
      assert.notEqual(r.issue?.code, "scheme-required", scheme)
    }
  }
  assert.match(parse("javascript:1").issue.message, /runs script/)
})

test("a machine on this desk gets http, because https on it does not connect", () => {
  for (const [typed, expected] of [
    ["localhost:3000", "http://localhost:3000/"],
    ["app.localhost:5173", "http://app.localhost:5173/"],
    ["192.168.0.1", "http://192.168.0.1/"],
    ["[::1]:8080", "http://[::1]:8080/"],
    // :80 is http's own port, so the https reading would be https on port 80.
    ["example.com:80", "http://example.com/"],
    ["192.168.0.1:80", "http://192.168.0.1/"],
  ]) {
    assert.equal(valueOf(typed), expected, typed)
    assert.match(parse(typed).notes[0], /http:\/\/ is assumed/, typed)
  }
  // Everything else is https, including a port that is not 80.
  assert.equal(valueOf("example.com:8080"), "https://example.com:8080/")
  // The guess is the only note: the typed host is localhost, and it is not "read as" anything else.
  assert.equal(parse("localhost:3000").notes.length, 1)
  assert.equal(parse("example.com:8080/path").notes.length, 1)
  // Only a guess is changed: a scheme written out is kept.
  assert.equal(valueOf("https://localhost:3000"), "https://localhost:3000/")
  // And http is only chosen when the field takes it.
  assert.equal(valueOf("localhost:3000", { schemes: ["https"] }), "https://localhost:3000/")
})

test("defaultScheme decides the guess, and null refuses to guess", () => {
  const strict = parse("example.com", { defaultScheme: null })
  assert.equal(strict.url, null)
  assert.equal(strict.issue.code, "scheme-required")
  assert.match(strict.issue.message, /^Start it with https:\/\//)
  assert.equal(strict.suggestion, "https://example.com")
  assert.equal(valueOf("example.com", { defaultScheme: "http" }), "http://example.com/")
  // A default the field would refuse is no default at all.
  assert.equal(parse("example.com", { defaultScheme: "ftp" }).issue.code, "scheme-required")
  // Left unset, https wins wherever it sits in the list...
  assert.equal(valueOf("a.com", { schemes: ["http", "https"] }), "https://a.com/")
  // ...and without it, the first accepted scheme that names a server is used.
  assert.equal(valueOf("a.com", { schemes: ["wss", "ws"] }), "wss://a.com/")
  assert.equal(valueOf("a.com", { schemes: ["http"] }), "http://a.com/")
  assert.equal(valueOf("a.com", { schemes: ["mailto", "ftp"] }), "ftp://a.com/")
  assert.equal(parse("a.com", { schemes: ["mailto"] }).issue.code, "scheme-required")
  // file: names a path on this machine, so it is never put in front of a host.
  assert.equal(parse("a.com", { schemes: ["file"] }).issue.code, "scheme-required")
})

test("a missing colon is named rather than read as a host called http", () => {
  // Measured: `https://http//example.com` is a valid URL whose host is `http`.
  assert.equal(new URL("https://http//example.com").hostname, "http")
  const r = parse("http//example.com")
  assert.equal(r.url, null)
  assert.equal(r.issue.code, "not-a-url")
  assert.match(r.issue.message, /colon after "http" is missing/)
  assert.equal(r.suggestion, "http://example.com")
  assert.equal(parse("https//example.com").suggestion, "https://example.com")
})

test("a single word is not a host, unless the scheme or a port says it is one", () => {
  const word = parse("foo")
  assert.equal(word.url, null)
  assert.equal(word.issue.code, "not-a-url")
  assert.match(word.issue.message, /"foo" on its own/)
  // Taking the offer writes the scheme out, which is the deliberate spelling.
  assert.equal(word.suggestion, "https://foo/")
  assert.equal(parse(word.suggestion).issue, null)
  assert.equal(valueOf("http://intranet"), "http://intranet/")
  assert.equal(valueOf("foo:8080"), "https://foo:8080/")
  assert.equal(valueOf("localhost"), "http://localhost/")
  assert.equal(parse("intranet/wiki").suggestion, "https://intranet/wiki")
  assert.equal(parse("foo", { kind: "origin" }).suggestion, "https://foo")
})

// --- the allowlist --------------------------------------------------------------------------------

test("javascript: is refused however it is spelled, because the parsed URL is asked", () => {
  const spellings = [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "\u0001javascript:alert(1)",
    " javascript:alert(1)",
  ]
  for (const text of spellings) {
    // The runtime fact: every one of these is a javascript: URL.
    assert.equal(new URL(text).protocol, "javascript:", JSON.stringify(text))
    const r = parse(text)
    assert.equal(r.url, null, JSON.stringify(text))
    assert.equal(r.issue.code, "scheme-not-accepted", JSON.stringify(text))
    assert.match(r.issue.message, /runs script/)
  }
  // And a text blocklist passes the ones with characters hidden in them.
  assert.equal("java\tscript:alert(1)".toLowerCase().startsWith("javascript:"), false)
  // The message says when the text did not look like what it is.
  assert.match(parse("java\tscript:alert(1)").issue.message, /Once the characters browsers drop/)
  assert.match(parse("\u0001javascript:alert(1)").issue.message, /Once the characters browsers drop/)
  assert.doesNotMatch(parse("javascript:alert(1)").issue.message, /Once the characters/)
  assert.doesNotMatch(parse("JaVaScRiPt:alert(1)").issue.message, /Once the characters/)
  assert.match(parse("vbscript:msgbox").issue.message, /runs script/)
})

test("other schemes are refused by name, and accepted when the caller asks for them", () => {
  assert.match(parse("data:text/html,hi").issue.message, /carries its own content/)
  assert.equal(parse("data:text/html,hi").issue.code, "scheme-not-accepted")
  // One accepted scheme is named on its own, without a dangling "and".
  assert.match(parse("ftp://a.com", { schemes: ["https"] }).issue.message, /^This field takes https URLs, and/)
  assert.match(parse("ftp://a.com").issue.message, /takes https and http URLs, and this is a ftp: URL/)
  assert.equal(parse("mailto:a@b.com").issue.code, "scheme-not-accepted")
  assert.equal(parse("file:///etc/passwd").issue.code, "scheme-not-accepted")
  assert.equal(valueOf("ftp://a.com", { schemes: ["ftp"] }), "ftp://a.com/")
  assert.equal(valueOf("mailto:a@b.com", { schemes: ["https", "mailto"] }), "mailto:a@b.com")
  assert.equal(
    valueOf("data:image/png;base64,AA", { schemes: ["https", "data"] }),
    "data:image/png;base64,AA"
  )
  // Schemes are compared lowercase, whichever way the caller wrote them.
  assert.equal(valueOf("WSS://a.com", { schemes: ["WSS"] }), "wss://a.com/")
  // Three or more are listed with a comma and an "and".
  assert.match(parse("ftp://a.com", { schemes: ["https", "http", "ws"] }).issue.message, /https, http and ws/)
})

// --- identity -------------------------------------------------------------------------------------

test("the posted text is the identity, because the parser rewrites the typed one", () => {
  // The runtime facts, each a way `===` on the typed text goes wrong.
  assert.equal(new URL("http://a.com").href, "http://a.com/")
  assert.equal(new URL("http://a.com:80/x").href, "http://a.com/x")
  assert.equal(new URL("HTTP://A.COM/B").href, "http://a.com/B")
  assert.equal(sameUrl("http://a.com", "HTTP://A.COM:80/"), true)
  assert.equal(sameUrl("a.com", "https://a.com"), true)
  assert.equal(sameUrl("https://a.com:443/", "https://a.com"), true)
  // And the comparison is symmetric.
  assert.equal(sameUrl("HTTP://A.COM:80/", "http://a.com"), true)
  // Different resources stay different: the path keeps its case and its trailing slash.
  assert.equal(valueOf("HTTP://A.COM/B"), "http://a.com/B")
  assert.equal(sameUrl("https://a.com/B", "https://a.com/b"), false)
  assert.equal(sameUrl("https://a.com/x", "https://a.com/x/"), false)
  assert.equal(sameUrl("http://a.com", "https://a.com"), false)
  // Nothing is the same as nothing, and nothing is the same as something unreadable.
  assert.equal(sameUrl("", ""), false)
  assert.equal(sameUrl("javascript:alert(1)", "javascript:alert(1)"), false)
  // Options reach both sides.
  assert.equal(sameUrl("https://a.com/", "a.com", { kind: "origin" }), true)
})

test("tabs and line breaks are dropped and the reader is told", () => {
  const r = parse("https://exa\tmple.com")
  assert.equal(r.value, "https://example.com/")
  assert.match(r.notes.join(" "), /Tabs and line breaks/)
  assert.equal(parse("https://example.com").notes.length, 0)
  // A trailing no-break space, which a paste brings and `new URL` throws on, is not an error.
  assert.throws(() => new URL("https://example.com "))
  assert.equal(valueOf("https://example.com "), "https://example.com/")
})

// --- international names --------------------------------------------------------------------------

test("an international name is posted as punycode and shown as itself", () => {
  // The runtime fact: what is stored is not what was typed.
  assert.equal(new URL("http://日本.jp").hostname, "xn--wgv71a.jp")
  const r = parse("http://日本.jp")
  assert.equal(r.value, "http://xn--wgv71a.jp/")
  assert.equal(r.url.hostname, "xn--wgv71a.jp")
  assert.equal(r.url.displayHostname, "日本.jp")
  assert.match(r.notes.join(" "), /Sent as xn--wgv71a\.jp.*reads as 日本\.jp/)
  // Typed as punycode, it is shown decoded all the same.
  assert.equal(parse("https://xn--wgv71a.jp").url.displayHostname, "日本.jp")
  // An ASCII host has no such note.
  assert.equal(parse("https://example.com").url.displayHostname, "example.com")
})

test("the punycode decoder matches RFC 3492's own samples", () => {
  for (const [encoded, decoded] of [
    ["egbpdaj6bu4bxfgehfvwxn", "ليهمابتكلموشعربي؟"],
    ["ihqwcrb4cv8a8dqg056pqjye", "他们为什么不说中文"],
    ["3B-ww4c5e180e575a65lsy2b", "3年B組金八先生"],
    ["-> $1.00 <--", "-> $1.00 <-"],
    ["d9juau41awczczp", "そのスピードで"],
    ["Proprostnemluvesky-uyb24dma41a", "Pročprostěnemluvíčesky"],
    ["b1abfaaepdrnnbgefbadotcwatmq2g4l", "почемужеонинеговорятпорусски"],
  ]) {
    assert.equal(decodePunycode(encoded), decoded, encoded)
  }
  // Not punycode: a character outside the alphabet, a digit run that ends early, and a leading
  // delimiter with nothing before it (§6.2 consumes the delimiter only after a basic code point).
  assert.equal(decodePunycode("ab!c"), null)
  assert.equal(decodePunycode("zz"), null)
  assert.equal(decodePunycode("-2ob"), null)
  assert.equal(decodePunycode("é-a"), null)
  assert.equal(decodePunycode("\u0080-a"), null, "U+0080 is the first code point that is not basic")
  // One basic code point before the delimiter: the delimiter is consumed and decoding starts after.
  assert.equal(decodePunycode("a-eha"), "aü")
  // The last code point there is decodes; one past it is refused instead of throwing.
  assert.equal(decodePunycode("dn32g"), "\u{10FFFF}")
  assert.equal(decodePunycode("99999999999"), null)
})

test("the decoder agrees with Node's on 2,000 generated international names", () => {
  // A fixed seed, so a failure names the same name every run. Each name is put through the URL
  // parser to get the punycode a browser would send, and the decoding compared with Node's.
  let seed = 20261203
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  const ranges = [
    [0x61, 0x7a], [0xe0, 0xff], [0x400, 0x44f], [0x3b1, 0x3c9], [0x3041, 0x3096], [0x30a1, 0x30fa],
    [0x4e00, 0x9fff], [0xac00, 0xd7a3], [0x5d0, 0x5ea], [0x627, 0x64a], [0x1f300, 0x1f5ff], [0x30, 0x39],
  ]
  let compared = 0
  while (compared < 2000) {
    let label = ""
    const length = 1 + Math.floor(next() * 12)
    for (let j = 0; j < length; j++) {
      const [lo, hi] = ranges[Math.floor(next() * ranges.length)]
      label += String.fromCodePoint(lo + Math.floor(next() * (hi - lo + 1)))
    }
    let ascii
    try {
      ascii = new URL(`https://${label}.com`).hostname
    } catch {
      continue
    }
    compared++
    assert.equal(domainToUnicode(ascii), url.domainToUnicode(ascii), JSON.stringify(label))
    // Punycode digits are case-insensitive (RFC 3492 §5), which only a direct caller can reach,
    // since the URL parser lowercases the host first. Only the digits: the basic code points before
    // the delimiter keep their case on the way out, which is how §7.1's "3B-…" decodes to "3年B組".
    const first = ascii.split(".")[0]
    if (first.startsWith("xn--")) {
      const tail = first.slice(4)
      const cut = tail.lastIndexOf("-") + 1
      const shouted = tail.slice(0, cut) + tail.slice(cut).toUpperCase()
      assert.equal(decodePunycode(shouted), decodePunycode(tail), tail)
    }
  }
})

test("domainToUnicode agrees with Node's url.domainToUnicode on real international names", () => {
  const names = [
    "日本.jp", "münchen.de", "пример.рф", "ソニー.jp", "中文.com", "💩.la", "bücher.example",
    "ελληνικά.gr", "한국.kr", "مثال.إختبار", "例え.テスト", "ドメイン名例.jp", "faß.de",
    "ñandú.com", "a.b.日本.jp", "xn--wgv71a.xn--wgv71a.jp",
  ]
  for (const name of names) {
    const ascii = new URL(`https://${name}`).hostname
    assert.equal(domainToUnicode(ascii), url.domainToUnicode(ascii), name)
  }
  // Brackets are an IPv6 literal, not labels.
  assert.equal(domainToUnicode("[::1]"), "[::1]")
})

test("a label no registry could issue stays encoded, even though the parser takes it", () => {
  // Measured in Chrome and Node: this parses, and it is the punycode of fullwidth "ａｐｐｌｅ".
  assert.equal(new URL("https://xn--mi7ciaupa.com").hostname, "xn--mi7ciaupa.com")
  assert.equal(decodePunycode("mi7ciaupa"), "ａｐｐｌｅ")
  // A decoder that stopped there would show apple.com to the eye.
  assert.equal(domainToUnicode("xn--mi7ciaupa.com"), "xn--mi7ciaupa.com")
  assert.equal(url.domainToUnicode("xn--mi7ciaupa.com"), "xn--mi7ciaupa.com")
  // The same for a decoding that is plain ASCII, a control character, or nothing at all.
  for (const host of ["xn--abc-.com", "xn--a.com", "xn--.com", "xn--zz.com"]) {
    assert.equal(domainToUnicode(host), host, host)
  }
  assert.equal(parse("https://xn--mi7ciaupa.com").url.displayHostname, "xn--mi7ciaupa.com")
})

test("lookalike labels are flagged, and scripts that mix legitimately are not", () => {
  const mixed = parse("https://аpple.com") // first letter Cyrillic
  assert.equal(mixed.value, "https://xn--pple-43d.com/")
  assert.equal(mixed.issue.code, "lookalike")
  assert.equal(mixed.issue.level, "warning")
  assert.match(mixed.issue.message, /mixes Latin letters with Cyrillic/)
  assert.match(mixed.issue.message, /xn--pple-43d\.com/)
  // The check reads the decoded form, so typing the punycode does not hide it.
  assert.equal(parse("https://xn--pple-43d.com").issue.code, "lookalike")
  // All Cyrillic, every letter a copy of a Latin one, under a Latin top-level domain.
  const whole = parse("https://аррӏе.com")
  assert.equal(whole.issue.code, "lookalike")
  assert.match(whole.issue.message, /entirely in Cyrillic letters that copy Latin ones/)
  assert.match(parse("https://gοogle.com").issue.message, /Greek/) // ο is Greek omicron
  // One letter is enough: a lone Cyrillic о is the domain "o" to the eye.
  assert.equal(parse("https://о.com").issue.code, "lookalike")
  for (const fine of ["https://пример.рф", "https://аррӏе.рф", "https://ソニー.jp", "https://münchen.de", "https://日本.jp", "https://привет.com"]) {
    assert.equal(parse(fine).issue, null, fine)
  }
  // The rule itself, for a caller that has a label in hand.
  assert.equal(lookalikeReason("apple", "com"), null)
  // A Cyrillic mark with no letter at all copies nothing (a host cannot start with one, but the
  // function can be handed one).
  assert.equal(lookalikeReason("҃", "com"), null)
  assert.equal(lookalikeReason("ар1е", "com"), "is spelled entirely in Cyrillic letters that copy Latin ones")
})

// --- what lies in front of the host ---------------------------------------------------------------

test("in evil.com@good.com the field says which one is the host", () => {
  // The runtime fact, and the trick: the part that looks like a host is the user name.
  const u = new URL("http://evil.com@good.com")
  assert.equal(u.hostname, "good.com")
  assert.equal(u.username, "evil.com")
  const r = parse("http://evil.com@good.com")
  assert.equal(r.url, null)
  assert.equal(r.issue.code, "credentials")
  assert.match(r.issue.message, /This goes to good\.com/)
  assert.match(r.issue.message, /"evil\.com" in front of the @ is a user name/)
  assert.equal(r.suggestion, "http://good.com/")
})

test("a user name or password is refused unless allowed, and an email address is named", () => {
  const login = parse("https://user:pass@example.com/x")
  assert.equal(login.issue.code, "credentials")
  assert.match(login.issue.message, /user name and password for example\.com/)
  assert.equal(login.suggestion, "https://example.com/x")
  assert.match(parse("https://user@example.com").issue.message, /carries a user name for/)
  const email = parse("user@example.com")
  assert.equal(email.issue.code, "credentials")
  assert.match(email.issue.message, /is an email address, not a web address/)
  assert.equal(email.suggestion, null)
  // With a path it is not an email address any more, and the usual message applies.
  assert.match(parse("user@example.com/x").issue.message, /carries a user name/)
  assert.equal(valueOf("https://u:p@a.com", { allowCredentials: true }), "https://u:p@a.com/")
  // The login is not part of the host as typed, so it raises no "read as" note.
  assert.deepEqual(parse("https://u:p@a.com", { allowCredentials: true }).notes, [])
  // An empty login is no login, and the @ in front of the host is not part of it either.
  assert.equal(parse("https://@a.com").issue, null)
  assert.deepEqual(parse("https://@a.com").notes, [])
  // An origin has nowhere to put one, so the option does not reach origins.
  assert.equal(parse("https://u@a.com", { kind: "origin", allowCredentials: true }).issue.code, "credentials")
  assert.equal(parse("https://u@a.com", { kind: "origin" }).suggestion, "https://a.com")
})

test("a backslash is a slash to a browser, and the field says the host it went to", () => {
  // The runtime fact: the @ after the backslash is in the path, not the authority.
  assert.equal(new URL("https://good.com\\@evil.com").hostname, "good.com")
  const r = parse("https://good.com\\@evil.com")
  assert.equal(r.value, "https://good.com/@evil.com")
  assert.equal(r.issue.code, "backslash")
  assert.equal(r.issue.level, "warning")
  assert.match(r.issue.message, /goes to good\.com/)
  // For every scheme that names a server...
  assert.equal(parse("http://good.com\\x").issue.code, "backslash")
  for (const scheme of ["ws", "wss", "ftp"]) {
    assert.equal(parse(`${scheme}://good.com\\x`, { schemes: [scheme] }).issue.code, "backslash", scheme)
  }
  // ...and not for the ones that do not: mailto reads it as a character, and file: names a path
  // on this machine, where a backslash cannot move the host anywhere.
  assert.equal(parse("mailto:a\\b@c.d", { schemes: ["mailto"] }).issue, null)
  assert.equal(parse("file:///c:\\x", { schemes: ["file"] }).issue, null)
})

// --- the host -------------------------------------------------------------------------------------

test("a host no DNS name can be is refused, because the runtimes disagree on how to write it", () => {
  // Measured: Node keeps `*` where Chrome writes `%2A`. Either way it is no host anybody has.
  const star = parse("https://*.example.com")
  assert.equal(star.url, null)
  assert.equal(star.issue.code, "bad-host")
  assert.match(star.issue.message, /pattern, not a host/)
  assert.equal(parse("https://%2A.example.com").issue.code, "bad-host")
  for (const [typed, message] of [
    ["https://a..com", /two dots in a row/],
    ["https://a!b.com", /"a!b" has a character/],
    [`https://${"a".repeat(64)}.com`, /64 characters long; DNS allows 63/],
  ]) {
    assert.equal(parse(typed).issue.code, "bad-host", typed)
    assert.match(parse(typed).issue.message, message, typed)
  }
  assert.equal(parse(`https://${"a".repeat(63)}.com`).issue, null)
  const long = `${"a".repeat(60)}.`.repeat(4) + "abcdefghi" // 253 characters
  assert.equal(long.length, 253)
  assert.equal(parse(`https://${long}`).issue, null)
  assert.match(parse(`https://${long}j`).issue.message, /254 characters long; DNS allows 253/)
  assert.equal(parse(`https://${long}j`).issue.code, "bad-host")
  // Underscores are not hostname characters, and they are DNS ones that real subdomains use.
  assert.equal(parse("https://a_b.example.com").issue, null)
  // Literal addresses are not names, so these checks do not apply to them.
  assert.equal(parse("https://[::1]").issue, null)
})

test("a trailing dot is the same server and a different origin", () => {
  const r = parse("https://example.com./x")
  assert.equal(r.value, "https://example.com./x")
  assert.equal(r.issue.code, "trailing-dot")
  assert.equal(r.issue.level, "warning")
  assert.match(r.issue.message, /https:\/\/example\.com\. and https:\/\/example\.com/)
  assert.equal(r.suggestion, "https://example.com/x")
  assert.equal(parse("https://example.com.", { kind: "origin" }).suggestion, "https://example.com")
})

test("the host as typed is compared with the host as read", () => {
  // Fullwidth letters and a percent-escape are other spellings of example.com.
  assert.match(parse("https://ｅｘａｍｐｌｅ.com").notes.join(" "), /"ｅｘａｍｐｌｅ\.com" is read as example\.com/)
  assert.match(parse("https://ex%61mple.com").notes.join(" "), /is read as example\.com/)
  // Case is not a different spelling worth a note, and neither is typing the Unicode itself.
  assert.deepEqual(parse("https://EXAMPLE.com").notes, [])
  assert.equal(parse("https://日本.jp").notes.some((n) => n.includes("is read as")), false)
  assert.equal(parse("https://MÜNCHEN.de").notes.some((n) => n.includes("is read as")), false)
  // An IPv6 literal written out long, or with its IPv4 tail, is a spelling too.
  assert.match(parse("http://[0:0:0:0:0:0:0:1]").notes.join(" "), /"\[0:0:0:0:0:0:0:1\]" is read as \[::1\]/)
  assert.match(parse("http://[::FFFF:127.0.0.1]").notes.join(" "), /is read as \[::ffff:7f00:1\]/)
  assert.deepEqual(parse("http://[::1]").notes, [])
  assert.deepEqual(parse("http://[::ABCD]").notes, [], "case alone is not a different spelling")
})

test("a short or hex IPv4 host is flagged with what browsers make of it", () => {
  for (const [typed, read] of [
    ["http://127.1", "127.0.0.1"],
    ["http://0x7f000001", "127.0.0.1"],
    ["http://2130706433", "127.0.0.1"],
    ["http://192.168.257", "192.168.1.1"],
  ]) {
    const r = parse(typed)
    assert.equal(r.url.hostname, read, typed)
    assert.equal(r.issue.code, "host-rewritten", typed)
    assert.equal(r.issue.level, "warning", typed)
  }
  assert.equal(parse("http://127.0.0.1").issue, null)
})

test("a leading zero is refused, because the two readings are different hosts", () => {
  // The runtime fact: octal.
  assert.equal(new URL("http://010.0.0.1").hostname, "8.0.0.1")
  const r = parse("http://010.0.0.1/x")
  assert.equal(r.url, null)
  assert.equal(r.issue.code, "leading-zero")
  assert.match(r.issue.message, /to 8\.0\.0\.1, not 10\.0\.0\.1/)
  assert.equal(r.suggestion, "http://10.0.0.1/x")
  // Typed bare, the repair gets the scheme a bare address gets.
  assert.equal(parse("010.0.0.1").suggestion, "http://10.0.0.1/")
  // 8 and 9 are not octal digits, so the URL does not parse at all — and the reason is still named.
  assert.throws(() => new URL("http://09.0.0.1"))
  const nine = parse("http://09.0.0.1/x")
  assert.equal(nine.issue.code, "leading-zero")
  assert.match(nine.issue.message, /8 and 9 are not octal digits/)
  assert.equal(nine.suggestion, "http://9.0.0.1/x")
  assert.equal(parse("09.0.0.1").suggestion, "http://9.0.0.1/")
  // When the decimal reading is not an address either, nothing is offered and nothing is named.
  assert.equal(parse("http://0300.0.0.1").suggestion, null)
  assert.equal(parse("http://0300.0.0.1").issue.code, "leading-zero")
  assert.doesNotMatch(parse("http://0300.0.0.1").issue.message, /, not /)
  assert.equal(parse("http://0400.0.0.09").suggestion, null)
  // Octal 400 is 256, so this one fails for the size of the part rather than its digits.
  const big = parse("http://0400.0.0.1")
  assert.equal(big.issue.code, "leading-zero")
  assert.match(big.issue.message, /one part is over 255/)
  // The short forms are IPv4 to a browser too, and a leading zero in one is the same mistake.
  assert.equal(new URL("http://010.1").hostname, "8.0.0.1")
  const short = parse("http://010.1")
  assert.equal(short.issue.code, "leading-zero")
  assert.match(short.issue.message, /to 8\.0\.0\.1, not 10\.0\.0\.1/)
  assert.equal(short.suggestion, "http://10.0.0.1/")
  const shortNine = parse("http://09.1")
  assert.equal(shortNine.issue.code, "leading-zero")
  assert.match(shortNine.issue.message, /8 and 9 are not octal digits/)
  assert.equal(shortNine.suggestion, "http://9.0.0.1/")
  // Five parts is not IPv4 in any reading, so a leading zero there is not the fault named.
  assert.throws(() => new URL("http://01.2.3.4.5"))
  assert.equal(parse("http://01.2.3.4.5").issue.code, "not-a-url")
  // A short form without a leading zero is only a spelling, and is flagged as one.
  assert.equal(parse("http://10.65535").issue.code, "host-rewritten")
  // The repair is an origin when the field takes origins.
  assert.equal(parse("http://010.0.0.1", { kind: "origin" }).suggestion, "http://10.0.0.1")
})

test("the remaining parse failures each name their cause", () => {
  for (const [typed, message] of [
    ["https://a.com:99999", /0 to 65535, and this one is 99999/],
    ["https://exam ple.com", /space in the host/],
    // The last legal port is not the fault here; the space is.
    ["https://exam ple.com:65535", /space in the host/],
    ["https://a b.c.d.e", /space in the host/],
    ["https://[::1", /is not a URL/],
  ]) {
    assert.equal(parse(typed).issue.code, "not-a-url", typed)
    assert.match(parse(typed).issue.message, message, typed)
  }
  assert.equal(parse("https://a.com:65535").issue, null)
})

// --- origins --------------------------------------------------------------------------------------

test("an origin posts scheme, host and port, without the slash a header never has", () => {
  const r = parse("https://a.com/", { kind: "origin" })
  assert.equal(r.value, "https://a.com")
  assert.equal(r.url.href, "https://a.com/")
  assert.match(r.notes.join(" "), /never ends in a slash/)
  assert.deepEqual(parse("https://a.com", { kind: "origin" }).notes, [])
  assert.equal(valueOf("https://A.com:443", { kind: "origin" }), "https://a.com")
  assert.equal(valueOf("a.com", { kind: "origin" }), "https://a.com")
  assert.equal(valueOf("localhost:5173", { kind: "origin" }), "http://localhost:5173")
  for (const [typed, extra] of [
    ["https://a.com/x", "/x"],
    ["https://a.com?q", "?q"],
    ["https://a.com#f", "#f"],
    ["https://a.com/x?y", "/x?y"],
  ]) {
    const bad = parse(typed, { kind: "origin" })
    assert.equal(bad.issue.code, "not-an-origin", typed)
    assert.match(bad.issue.message, new RegExp(`"${extra.replace(/[?]/g, "\\?")}" cannot be part of it`), typed)
    assert.equal(bad.suggestion, "https://a.com", typed)
  }
  const opaque = parse("mailto:a@b.c", { kind: "origin", schemes: ["mailto"] })
  assert.equal(opaque.issue.code, "not-an-origin")
  assert.match(opaque.issue.message, /A mailto: URL has no origin/)
})

// --- the field ------------------------------------------------------------------------------------

const fieldOf = (props) => {
  const r = render(UrlInput, props)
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

test("the field is a labelled group with a text box that asks for the URL keyboard", () => {
  const f = fieldOf({ defaultValue: "https://example.com/" })
  assert.equal(f.group.props["aria-label"], "URL")
  // type="url" would refuse example.com and accept javascript:, so the keyboard is asked for alone.
  assert.equal(f.box.props.type, "text")
  assert.equal(f.box.props.inputMode, "url")
  assert.equal(f.box.props.autoCapitalize, "none")
  assert.equal(f.box.props.autoCorrect, "off")
  assert.equal(f.box.props.spellCheck, false)
  const label = byTag(f.nodes, "label")[0]
  assert.equal(label.props.htmlFor, f.box.props.id)
  assert.match(textOf(label), /a web address/)
  const described = f.box.props["aria-describedby"].split(" ")
  assert.equal(described[0], f.status.props.id)
  assert.equal(described.length, 2)
  assert.ok(f.nodes.some((n) => n.props?.id === described[1]), "both describedby targets exist")
  assert.equal(f.status.props["aria-live"], "polite")
  assert.equal(textOf(f.status), "https://example.com/")
  assert.match(f.status.props.className, /text-muted-foreground/)
  // The second target is there with nothing to say, and visible once there is something.
  const quiet = f.nodes.find((n) => n.props?.id === described[1])
  assert.equal(quiet.props.className, "sr-only")
  const noted = fieldOf({ defaultValue: "example.com" })
  const note = noted.nodes.find((n) => n.props?.id === noted.box.props["aria-describedby"].split(" ")[1])
  assert.notEqual(note.props.className, "sr-only")
  assert.match(textOf(note), /https:\/\/ is assumed/)
  // An origin field says so.
  const o = fieldOf({ kind: "origin" })
  assert.equal(o.group.props["aria-label"], "Origin")
  assert.match(textOf(byTag(o.nodes, "label")[0]), /no path/)
  assert.match(textOf(o.status), /An origin, such as/)
  assert.equal(o.box.props.placeholder, "https://app.example.com")
  assert.equal(fieldOf({ label: "Webhook URL" }).group.props["aria-label"], "Webhook URL")
})

test("aria-invalid follows an error, not a warning and not an empty box", () => {
  assert.equal(fieldOf({ defaultValue: "" }).box.props["aria-invalid"], undefined)
  const bad = fieldOf({ defaultValue: "javascript:alert(1)" })
  assert.equal(bad.box.props["aria-invalid"], true)
  assert.match(bad.box.props.className, /border-destructive/)
  assert.match(bad.status.props.className, /text-destructive/)
  const warned = fieldOf({ defaultValue: "https://good.com\\@evil.com" })
  assert.equal(warned.box.props["aria-invalid"], undefined)
  assert.doesNotMatch(warned.box.props.className, /border-destructive/)
  assert.match(textOf(warned.status), /backslash/)
  assert.doesNotMatch(warned.status.props.className, /text-destructive/)
})

test("the canonical form and the repair are offered, never applied unasked", () => {
  const f = fieldOf({ defaultValue: "example.com" })
  assert.equal(f.box.props.value, "example.com", "the box keeps what was typed")
  assert.equal(f.buttons.length, 1)
  const button = f.buttons[0]
  assert.equal(button.props.type, "button", "it cannot submit the form it sits in")
  assert.equal(button.props.title, "https://example.com/")
  assert.match(textOf(button), /^https:\/\/example\.com\/ — the form this field posts$/)
  button.props.onClick()
  f.r.rerender()
  const after = walk(f.r.tree)
  assert.equal(byTag(after, "input").find((i) => i.props.type === "text").props.value, "https://example.com/")
  assert.equal(byTag(after, "button").length, 0, "nothing left to offer once it is canonical")
  // An error with a repair offers the repair, and there is no canonical form to offer beside it.
  const repair = fieldOf({ defaultValue: "http://evil.com@good.com" })
  assert.equal(repair.buttons.length, 1)
  assert.match(textOf(repair.buttons[0]), /^http:\/\/good\.com\/ — put this in the box instead$/)
  // A warning whose repair differs from the canonical form offers both.
  const both = fieldOf({ defaultValue: "https://example.com." })
  assert.deepEqual(both.buttons.map((b) => b.props.title), ["https://example.com/", "https://example.com./"])
  // An origin field offers the origin.
  const origin = fieldOf({ defaultValue: "a.com/x", kind: "origin" })
  assert.deepEqual(origin.buttons.map((b) => b.props.title), ["https://a.com"])
  // Disabled reaches the offers too.
  assert.equal(fieldOf({ defaultValue: "example.com", disabled: true }).buttons[0].props.disabled, true)
})

test("the hidden input posts what the field stands behind, and nothing otherwise", () => {
  const ok = fieldOf({ defaultValue: "example.com", name: "webhook" })
  assert.equal(ok.hidden.length, 1)
  assert.equal(ok.hidden[0].props.name, "webhook")
  assert.equal(ok.hidden[0].props.value, "https://example.com/")
  assert.equal(ok.hidden[0].props.disabled, false)
  const origin = fieldOf({ defaultValue: "https://a.com/", name: "origin", kind: "origin" })
  assert.equal(origin.hidden[0].props.value, "https://a.com")
  const refused = fieldOf({ defaultValue: "javascript:alert(1)", name: "webhook" })
  assert.equal(refused.hidden[0].props.value, "")
  assert.equal(refused.hidden[0].props.disabled, true, "a disabled input is not posted at all")
  // A warning still posts, because the value stands.
  assert.equal(fieldOf({ defaultValue: "http://127.1", name: "u" }).hidden[0].props.value, "http://127.0.0.1/")
  assert.equal(fieldOf({ defaultValue: "a.com" }).hidden.length, 0)
})

test("onValueChange hears a URL, and the posted text is the identity", () => {
  const seen = []
  const f = fieldOf({ defaultValue: "example.com", onValueChange: (v) => seen.push(v) })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].value, "https://example.com/")
  assert.equal(seen[0].href, "https://example.com/")
  assert.equal(seen[0].origin, "https://example.com")
  assert.equal(seen[0].scheme, "https")
  assert.equal(seen[0].schemeAssumed, true)
  // Another spelling of the same URL is not a change.
  f.box.props.onChange({ target: { value: "https://EXAMPLE.com" } })
  f.r.rerender()
  assert.equal(seen.length, 1)
  // A different one is.
  byTag(walk(f.r.tree), "input").find((i) => i.props.type === "text").props.onChange({ target: { value: "javascript:x" } })
  f.r.rerender()
  assert.equal(seen.length, 2)
  assert.equal(seen[1], null)
  // An empty box from the start reports nothing yet... and then null once, not on every keystroke.
  const blank = []
  fieldOf({ defaultValue: "", onValueChange: (v) => blank.push(v) })
  assert.deepEqual(blank, [null])
  const idn = []
  fieldOf({ defaultValue: "日本.jp", onValueChange: (v) => idn.push(v) })
  assert.equal(idn[0].hostname, "xn--wgv71a.jp")
  assert.equal(idn[0].displayHostname, "日本.jp")
})

test("a controlled value replaces the box only when it is a different string", () => {
  const r = render(UrlInput, { value: "https://a.com/" })
  const boxOf = (tree) => byTag(walk(tree), "input").find((i) => i.props.type === "text")
  assert.equal(boxOf(r.tree).props.value, "https://a.com/")
  r.update({ value: "https://b.com/" })
  assert.equal(boxOf(r.tree).props.value, "https://b.com/")
  r.update({ value: "https://b.com/" })
  assert.equal(boxOf(r.tree).props.value, "https://b.com/")
  r.update({ value: "c.com" })
  assert.equal(boxOf(r.tree).props.value, "c.com")
  r.unmount()
})

test("options given to the field reach the parse", () => {
  assert.equal(fieldOf({ defaultValue: "ftp://a.com", schemes: ["ftp"] }).box.props["aria-invalid"], undefined)
  assert.equal(fieldOf({ defaultValue: "example.com", defaultScheme: null }).box.props["aria-invalid"], true)
  assert.equal(fieldOf({ defaultValue: "https://u@a.com", allowCredentials: true }).box.props["aria-invalid"], undefined)
  // The caller's own input props win, so a profile link can ask for the browser's url autofill.
  assert.equal(fieldOf({ autoComplete: "url" }).box.props.autoComplete, "url")
  assert.equal(fieldOf({}).box.props.autoComplete, "off")
})
