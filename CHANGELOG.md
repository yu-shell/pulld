# Changelog

Notable changes to pulld components. Updates apply to new installs; the shadcn CLI
copies code into your project, so existing installs are never changed automatically.

## 2026-12-20 — quality sweep

- fix(error-boundary): a retry that failed straight away — the children throwing again in the very
  render the reset asked for, which is how a retry usually fails — went unreported when it threw the
  same object as before (`use()` on a cached rejected promise, a store holding the error), and a
  failed "Try again" left its `"manual"` reason behind for the next reset made by `resetKeys`. Each
  clear is now counted, so a repeat after any clear is a new report, and a catch drops a pending
  reason.

## 2026-12-16 — quality sweep

- fix(theme-toggle): props were spread after the component's own `onClick`, so an `onClick` passed
  for analytics or a toast replaced the theme switch outright. The caller's handler now runs first
  and `preventDefault` takes the toggle over. A click also flips what the document shows rather
  than the component's last state, a stored value other than `dark`/`light` (next-themes' `system`
  under the same key) falls back to the OS instead of forcing light, and storage that throws no
  longer crashes the mount.

- fix(overflow-tooltip): a clipped cell with nothing to reveal — mixed content without `label`, or
  a blank label — kept a tab stop and a focus ring that opened nothing. The tab stop now needs
  something to show. The tooltip is anchored at the inline start, so an RTL cell opens it inwards.

- fix(transfer-list): on an RTL page the side-by-side move arrows pointed back at the list the rows
  came from. They mirror there (and only side by side); the filter box's icon and padding are
  logical. LTR is unchanged.

- fix(breadcrumb-overflow): folded levels that share a label (`src/lib/src`) shared a React key in
  the menu; they are keyed by label and position like the row, and the measuring copy's crumbs are
  keyed too.

## 2026-12-06 — quality sweep

- fix(number-range-input): a `value` or `defaultValue` handed to a `decimalSeparator=","` field was
  written back as `String(n)`, with a dot — so `1.5` showed as `"1.5"` and the field's own parser
  refused it ("Enter a number."), and `1.234` showed as `"1.234"` and was read back as 1234. Numbers
  written into the boxes, and the allowed bound quoted in an error ("Enter 0,5 or more."), now use
  the field's separator. Tests pin all three.

- fix(media-scrubber): on an RTL page the pointer and the arrow keys already read the track from the
  right, but the fills and the thumb were drawn from the physical left — a press a quarter in from
  the right edge seeked to 25% and painted the playhead a quarter in from the left. Both fills are
  anchored to the inline start and the thumb is placed with `inset-inline-start`; LTR renders
  exactly as before. The description's "focus ring on the thumb" is corrected to the bar, which is
  where the code has always drawn it.

- fix(split-button): a menu whose `actions` emptied while it was open kept `open` true behind the
  vanished panel — `onOpenChange(false)` never fired, and the next non-empty list reopened the menu
  unasked and pulled focus into its first item. It now closes like a menu whose arrow is disabled.

- fix(repeatable-fields): the focus fallback searched the whole row for a field, and the row also
  holds the remove button, which the selector matches — so a row with no available field sent focus
  to the button that deletes it instead of to the row. The search is now scoped to the caller's
  fields.

- fix(stat-card): add `text-card-foreground` beside `bg-card`, as shadcn's card and the rest of this
  catalog do, so the value follows a theme whose card foreground differs from the page's.

## 2026-11-22 — quality sweep

- fix(column-resizer): in `preview: "live"` the drag guide was shown without ever being positioned.
  That mode moves the column and the table width directly and `paint` returns before it reaches the
  guide, but the guide's `hidden` was derived from the drag alone — so for the whole gesture a
  primary-coloured rule stood at the `left: 0` it was rendered with, down the table's left edge, in
  the one mode where the boundary is already being drawn by the column that is moving. It is hidden
  in `"live"` now, and still drawn in the default `"guide"` mode. A test pins both.

- fix(drag-select): `onDraggingChange` reported a drag ending that had never begun. `true` is sent
  when the rectangle appears, but `false` was sent from `endSession` unconditionally — so every
  click that landed on the background, and every cancelled press that never travelled past the
  threshold, handed the consumer an end for a gesture with no start. A listener that counts the
  gesture, drives a cursor, or runs an exit transition saw it; `setDragging(false)` did not, which
  is why it survived. It now fires only for a marquee that existed, and a test pins the pairing.

## 2026-11-08 — quality sweep

- fix(copy-button): a caller's own `onClick` replaced the copy instead of running beside it. The
  handler was attached before `{...props}` was spread onto the same button, so an `onClick` passed
  in for analytics or a toast won outright — the button still looked right, still announced
  "Copied", and never wrote to the clipboard. The caller's handler is now invoked from the
  component's own, with `preventDefault()` as the way to take the copy over deliberately. This is
  the convention share-button, csv-export-button, print-button, fullscreen-button and
  geolocation-button already follow, and what this component's own description already promised.
  The four components in this registry that compose it pass no `onClick`, so none of them changes.
  Its first tests land with it: it was the most-installed component here and had none.

- fix(audio-recorder): `release()` could throw before it stopped the microphone's tracks. It closed
  the `AudioContext` with `close?.().catch?.()`, where the second `?.` guards only the call and not
  the result, so an implementation whose `close` returns no promise threw on reading `.catch` of
  `undefined` — inside the one function whose job is handing the device back, and above the lines
  that stop the tracks. That is the recording indicator left lit with nothing on the page able to
  turn it off. The `resume` call a few lines down was already written against the same shape; the
  two now match, and a test pins it.

## 2026-10-25 — quality sweep

- fix(pull-to-refresh): the Refresh button opened the indicator and left it blank, and a refusal
  could wedge the list open. The indicator is held at the threshold while a refresh is in flight so
  the spinner has somewhere to sit, but its label faded in by finger travel — and the button is the
  path with no finger behind it, so `distance` was 0 and "Refreshing…" was drawn at `opacity: 0`
  underneath a turning spinner. Every non-touch refresh went through there. The fade now reads the
  offset actually on screen. Separately, the release path handed the close to `run` and returned, so
  when `run` declined — disabled, or a refresh already in flight — nothing closed: the list stayed
  translated down with "Release to refresh" showing and no further touch coming to clear it. The
  close is now unconditional, and `run` still holds the indicator open on the path that refreshes.

- a11y(paste-area): `children` replaced the hint the region pointed at, leaving `aria-describedby`
  aimed at an id no longer in the document. An assistive technology drops that silently, so a region
  given custom content kept its name and lost its instruction with nothing in the tree to show it.
  The attribute is now set only while the default hint is rendered; a caller supplying their own
  content can name their own description.

- a11y(product-tour): the tour never gave focus back. The card takes focus at every step and is
  gone from the document when the tour ends, so Done, the × and Escape all left focus on
  `document.body` — a keyboard user part way down a settings page was returned to the top of it with
  their place lost. Focus is now captured as the tour opens and restored when it closes, the pattern
  command-palette and keyboard-shortcuts already use, skipped when the element has since left the
  document.

- docs(swipe-actions): the touchcancel comment said the row closes. It returns the row to where the
  finger found it — the rule `abandon` follows, and the one that matters: a row already showing its
  actions has to survive an interruption, or an incoming call takes away the buttons the person was
  reaching for. Only a row that started shut closes. The behaviour was already right and is now
  pinned by a test; the comment was the defect.

- docs(sticky-table-header): the measuring comment described a row the code does not read. It said
  widths come from the first row "rather than from the header" because a `<th>` may be narrower than
  the cells beneath it — but `querySelector("tr")` returns the header row in any table with a
  `<thead>`, and the premise is not how tables work: a column is a single width for every cell in
  it, so a `<th>` already reports what the widest cell in its column made it. No behaviour change.

## 2026-10-18 — quality sweep

- fix(camera-capture): the camera never opened in development. A component's effects can be torn
  down and run again on the *same* instance — StrictMode does it to everything in a new app, and
  React does it for an offscreen remount — and every ref survives that. The teardown bumped the
  session counter, which is what disowns a `getUserMedia` still in flight, but it left behind the
  key naming that request; the guard that stops a duplicate request for the same camera then read
  the stale key as a request still in flight and refused every later start. So `autoStart` opened
  nothing, and pressing the button afterwards did nothing either, because it is the same camera and
  therefore the same key — the state every developer meets first. The key is now released together
  with the session, exactly as `stop()` already did.

## 2026-10-13

- fix(segmented-control): the official-source claim in the description named packages official no
  longer ships. It said tabs and toggle-group each pull in `@radix-ui/react-tabs` and
  `@radix-ui/react-toggle-group`; measured today, both list the unified `radix-ui` package instead,
  and the figure beside the claim was missing entirely. Re-measured across the whole registry (63
  catalogue entries, 62 fetchable, 223,287 bytes of `files[].content`): tabs is 3,772 bytes,
  toggle-group 2,309, button-group 2,203 and depends only on `cn`. The stronger fact was not in the
  description at all — `radiogroup`, `role="radio"`, `aria-checked` and `roving` are every one of
  them a zero hit, because Radix owns that markup inside official's own radio-group (1,450 bytes),
  so the ARIA radio pattern this component implements by hand has nothing in the registry to copy
  from. Japanese search terms, which every recently written description carries and this one had
  none of, were added at the same time. No code changed; this is the item's metadata only.

## 2026-10-11 — quality sweep

- fix(masked-input): a disabled field submitted its value anyway. What a form actually
  posts is the pair of hidden inputs, not the field on screen, and those were never told
  about `disabled` — so the browser's rule that a disabled control is left out of the form
  data applied to the visible input and to nothing that carried a value. A greyed-out
  postal code field, deliberately not being collected, still arrived at the handler. `form`
  was missing for the same reason and fails the other way round: a field associated by id
  with a form elsewhere in the document left its hidden pair behind with whichever ancestor
  they happened to sit in, so the value was submitted by the wrong form or by none. Both
  are now mirrored onto the hidden inputs.
- a11y(geolocation-button): the one browser where this can never work was the only one that
  said nothing about it. `fail("unsupported")` is reachable only from inside `request()`,
  and the click returns early once the control is not actionable — which is the state an
  unsupported browser is in from the moment the support check settles. The wording and the
  cause both already existed and nothing could reach either: what shipped was a dimmed
  button still offering "Use my location" above an empty message region. The reason is now
  shown there, overridable through `messages.unsupported` like every other cause, and
  `data-cause` reports it.
- a11y(geolocation-button): a caller's own `aria-describedby` silently replaced the failure
  message instead of being merged with it, because `{...props}` is spread after the
  component's attributes and had the last word on that one. Passing a hint is the ordinary
  thing to do for a control inside a form, and doing it dropped the single description that
  says why location is unavailable. The two are now joined, and that attribute — alone
  among them — is set after the spread, since it is the one whose value has to be additive.
- fix(print-button): the description put the five print identifiers at "exactly zero times
  across the whole 255KB" of official shadcn/ui source. `scripts/official-coverage.mjs`
  measures 223,287 bytes today, reproduced twice, by the fixed procedure that script exists
  to pin down. A figure presented as exact and wrong by 14% is worse than none, and it is
  load-bearing for the claim beside it. The zero-hit claim itself was re-run and holds. The
  denominator now says it is today's and carries the item count with it, so the next reading
  is comparable instead of being one more undated number.
- fix(masked-input): the same figure, quoted as 245KB, sat in one sentence beside the
  62-of-63 item count that today's run reports — a current measurement next to a stale one.
  Now 223KB, said to be today's, beside the count it was actually measured with. The
  zero-hit claim holds. Both of these are registry.json only; neither implementation moved.

## 2026-10-04 — quality sweep

- fix(qr-code): `otpauthUri` wrote a space in the `issuer` parameter as `+`, so an
  issuer with a space in it disagreed with itself. The label prefix is percent-encoded
  (`ACME%20Co`) while the query came from `URLSearchParams`, which serialises the way a
  form posts and writes `ACME+Co` — and an `otpauth://` URI is a URI, where `+` is a
  literal plus and only `%20` is a space. The Key URI Format requires the issuer label
  prefix and the issuer parameter to be *equal*, so an authenticator reading the query
  per RFC 3986 saw a second, different issuer: the code still enrolled, and the account
  landed under a heading with a plus sign in it, or the app refused the mismatched pair
  outright. Neither symptom points back at the encoder. The query is now percent-encoded
  directly. Only `issuer` and `secret` can carry anything needing it; the frozen
  decoder-verified grid for this payload is now pinned as a literal string, so a future
  change to a payload builder can no longer force a re-freeze of a grid nothing has read.
- a11y(mention-input): the "No matches" and "Loading…" row inside the suggestion menu
  was a bare `div` among the options. A `listbox` may own only `option` and `group`, so
  the row was a child assistive technology is free to skip — on the one render whose
  only news is that there is nothing to pick, and so the one render with no option to
  fall back on. It is now `role="presentation"`, which is what the other five listbox
  components in the catalog already do with their empty row. The sentence reached the
  reader through the live region before and still does; what changes is that the tree it
  sits in is valid.

## 2026-09-27 — quality sweep

- fix(csv-export-button): an export with no columns to write no longer downloads a
  file of blank lines. The guard against a content-free download only asked whether
  the rows were empty, but the file is just as empty when the rows are there and the
  columns are not — rows that are not objects, rows carrying no keys of their own, or
  a `columns` list that came through empty. Every line then came out with no header
  and no cell, and the button announced "Downloaded 2 rows" over a blob of nothing but
  line endings. The columns are now resolved once, before the check, so the guard asks
  about the file that would actually be written and answers "Nothing to export"
  instead. Declared columns with no rows still write the header-only file, which is a
  real answer to "there were no results".

## 2026-09-20 — quality sweep

- fix(country-select): a query made only of punctuation now filters instead of
  showing all 249 countries. The filter decided "is anything typed?" after folding,
  and folding strips everything that is not a letter or a digit — so "()", "…" or a
  stray "¥" folded to the empty string, the emptiness check said the field was blank,
  and the unfiltered list came back looking exactly like a filter that had stopped
  working. Emptiness is now read off the raw query and the scorer refuses an empty
  folded one, which is the rule `currency-select` already needed for symbol search and
  `language-select` already carried: country-select was written first and never had it
  backported. Real queries are untouched — only a query with no letter or digit in it
  changes, and it now says "No country found."
- docs(weekly-hours): the note on `resolveWeekStart` had ja-JP starting its week on
  Monday. `Intl` puts it on Sunday, which is what the component has always done and
  what its own test asserts; only the comment was wrong.

## 2026-09-13 — quality sweep

- fix(time-input): a pasted "12:00 Amsterdam" is noon again, not midnight. The day
  period was looked for as a substring, so the AM opening "Amsterdam" — and
  "America/New_York", and "ampersand" — read as the morning, and the component turned
  a pasted noon into 00:00. That is the same off-by-twelve the field exists to settle,
  arriving through the clipboard rather than through the keyboard, and it only shows
  up on the two twelves, which is why it survived a hand check. A day period now has
  to stand as its own word, with only ASCII letters counting as a disqualifying
  neighbour — so 午前 and 오전, which run straight into the digits with no space, still
  match. Every wording that was a day period still is: "AM", "am.", "a.m.", "2:30AM".
- a11y(json-viewer): asking a "… N more" row for its last page no longer drops the
  reader out of the tree. The row that was pressed is the row that stops existing once
  nothing is left hidden, and the tree is one Tab stop with a roving tabindex inside
  it, so the stop fell back to the root row and the browser put focus on `<body>` — a
  hundred rows above where the reader was. Focus now moves to the first of the entries
  just revealed, which is the row that takes the pressed row's place. Collapsing a
  container already handled its own half of this; this was the other direction, where
  the row to move to does not exist until the render that follows.
- refactor(color-picker): a slider's `aria-valuetext` was built through a conditional
  whose two branches were the same expression. The rendered string is unchanged —
  "217°", "91%" — so this is the dead branch going, not a fix.

## 2026-09-06 — quality sweep

- fix(ratio-bar): a `formatValue` that returns an element renders it, instead of
  "[object Object]". The prop is declared `(value: number) => React.ReactNode`, so a
  caller returning `<strong>1.2 GB</strong>` — or any other node — is doing exactly
  what the type invites; the share line was assembled with a template literal, which
  stringifies everything that is not already a string. TypeScript raised nothing,
  because the signature was right and the implementation was the thing disagreeing
  with it. The line is now composed as nodes. A `formatValue` returning a string
  renders character for character as it did.
- fix(routine): the D1 helper no longer trips over its own output. `execFileSync`
  buffers a child's whole stdout in memory and Node caps that at 1 MiB, throwing
  `ENOBUFS` past it — a cap on how much has been logged rather than on anything about
  the query, so it arrives one morning with nothing changed. `scripts/sweep.mjs` reads
  the entire `fetches` table (it has to: which rows count as an install is
  `installsByItem`'s rule, and re-deriving it in SQL is the drift `_installs.mjs`
  exists to prevent) and at ~140 bytes a row it crossed 1 MiB at around 8,000 fetches;
  the table now holds 9,523 and the reply is 1.27 MiB. The retry beside it was no
  defence, since both of its budgets are timeouts and an over-large reply is exactly
  as large on the second attempt. The four scripts in the daily routine share this one
  shell-out, so the buffer is raised there. `learn.mjs`'s windowed copy of the same
  query was next in line.

## 2026-09-03

- feat(unsaved-changes-guard): a leave guard that covers the departure `beforeunload` never sees.
  `beforeunload` fires when the browser unloads the document, and clicking a `next/link` or a
  React Router `Link` is not that — the document stays, the router swaps what is rendered, and the
  half-filled form is gone with the browser never consulted, so a guard built on it alone protects
  the tab button and lets every in-app route change past. Link clicks are held by a capture-phase
  listener on `document` (both `preventDefault()` and `stopPropagation()`, since routers differ on
  whether they check `defaultPrevented`) and resumed by replaying the original click on the same
  anchor, which keeps the router's own transition. Back and forward are held with the Navigation
  API's `navigate` event, the only thing that can refuse a traversal; where `window.navigation` is
  missing they are not intercepted, and the `guard` prop takes your router's blocker instead. Never
  held: the app's own `router.push` (the redirect after a save is exactly that), cross-origin links,
  hash links, downloads, and modified or middle clicks. `useUnsavedChanges` and `useBeforeUnload`
  are exported.
- fix(code-block): the scrolling panel is now a tab stop. `<pre>` scrolls horizontally and holds
  nothing focusable — the copy button is a sibling, outside it — so the right-hand end of a long
  line was reachable with a mouse and with nothing else (WCAG 2.1.1). It now takes `tabIndex={0}`
  with a visible focus ring. Additive: no prop or markup a caller depends on has changed.
- docs(code-block): the description now says when to reach for it in the words people use for it
  (MDX, Nextra, Docusaurus, Starlight, Storybook, `.env` and YAML samples, a stack trace in a
  support article, the code an assistant hands back), and draws the boundary against its pulld
  siblings by what the string is rather than how it looks — copy-field for a single-line value,
  ansi-log for a process's own output, diff-view for before and after.

## 2026-09-01

- feat(network-status): an offline banner that verifies before it clears. `navigator.onLine`
  reports whether a network interface is up, not whether anything can be reached, so it reads
  true behind a captive portal, on Wi-Fi with a dead upstream, and when DNS alone has stopped
  resolving; the `online` event fires on the same interface change. This believes the `false`
  direction immediately and treats `true` as a claim to be checked with a real request, backing
  off with jitter while unreachable, probing nothing in a hidden tab or when the interface itself
  is down, and never probing on mount. The probe refuses to follow redirects (a captive portal's
  302 to its own login page would otherwise return a perfectly good 200) and counts any HTTP
  response as reachable, a 404 included, since the question is whether packets get to a server
  and back. `useNetworkStatus`, `checkReachable` and `nextProbeDelay` are exported.
- docs(toast): dropped "connection lost / restored notices" from its list of triggers. Toast is
  the notifier your code calls; working out whether the network is there is network-status's job,
  and both items claiming it left them competing for the same match.
- docs(autosize-textarea): rewrote the description against the AEO rubric — more of the phrases
  people actually type, and the three ways a hand-rolled version goes wrong that this one does
  not (a `line-height` of `normal` parsing to NaN, `scrollHeight` omitting the border on a
  border-box element, and width changes that fire no window resize).

## 2026-08-30

- fix(diff-view): an empty `before` or `after` was diffed as a document containing one
  blank line, because splitting `""` on newlines yields `[""]`. Filling in a field that
  had been empty therefore reported "1 line added, 1 line removed" and rendered a row a
  screen reader announced as "Removed line:", for a line that had never existed. Empty
  now means no lines — which is most of what this component is pointed at: a config
  value that was unset, a blank field in an admin panel, the first revision of a
  document. A text that really is one blank line (`"\n"`) still counts as one.
- fix(date-input): `disabled` reached every visible segment but not the hidden input
  that mirrors the ISO value for a native form submit, so a disabled field still posted
  its date. A native `<input type="date" disabled>` is barred from submission; this one
  was not. Brings it in line with `color-picker`, `duration-input` and `rating`, which
  already pass `disabled` through to their mirror.
- docs(password-strength): the description said flatly that the advice line is tied to
  the meter with `aria-describedby`. It is, but only when the caller gives the component
  an `id` to derive one from — the component uses no hooks by design, so it has no
  `useId` to fall back on and a dangling reference would be worse than none. Stated with
  its precondition, and with what happens without one (the advice is still read, in
  document order).

## 2026-08-27

- fix(registry): a component that composes another pulld component is now named by its
  serving URL everywhere the registry publishes it, not only in the per-item file. The
  catalogue at `/r/registry.json` and its copy at `/r/index.json` still carried the bare
  name, which any shadcn client resolves against the official registry — and two of the
  six names pulld composes, `spinner` and `kbd`, are names official ships, so a client
  reading a dependency out of the catalogue was handed a different component under the
  right name rather than a miss it could report. Affects `code-block`, `copy-field`,
  `loading-button`, `save-status`, `keyboard-shortcuts` and `weekly-hours`.

## 2026-08-17

- docs(toast): the description claimed official shadcn/ui "no longer ships a toast of
  its own". It does — `@radix-ui/react-toast`, with a ToastProvider, a ToastViewport
  and a useToast hook to thread — alongside the sonner wrapper. Corrected, and the
  contrast restated against both of them rather than against sonner alone.
- docs(spinner): the description argued against a bare `Loader2` with `animate-spin`,
  which is no longer the alternative a reader is choosing between: official now ships
  a spinner, and it is announced. The real difference is that its label is the
  hard-coded string `aria-label="Loading"` on the icon, while this one puts a real
  sr-only text node in a wrapping live region and takes the wording as a prop, so it
  can say what is loading and a translation pipeline can find the string.

- feat(color-picker): new component. A hex/rgb/hsl text box with native hue,
  saturation and lightness sliders, optional alpha and preset swatches. HSL is the
  state of record and the hex is derived, so a colour dragged down to black still
  remembers its hue on the way back up — including under a controlled parent that
  echoes the value back. The conversion keeps full precision and rounds once, so a
  pasted hex returns byte-identical; verified over all 16,777,216 sRGB colours.
  Reads hex in all four widths, `rgb()`/`hsl()` in the comma and space-with-slashed
  -alpha forms and percentages; out-of-range channels clamp and hues wrap the way a
  browser reads them, with blur rewriting the entry so the reading is visible.
  Colour names are refused by name rather than guessed at. One file, no dependencies
  beyond React.
- docs(progress-ring): the description now states the two things that actually
  separate it from official shadcn/ui — that official has no radial progress at all
  (its `progress` is a linear bar requiring `@radix-ui/react-progress`), and that
  this one has no npm dependencies and no `"use client"`, so it renders inside a
  Server Component. Also documents that `indeterminate` drops `aria-valuenow`
  rather than reporting a number it does not have.

## 2026-08-16

- fix(sortable-list): the layout effect that puts focus back on the drag handle now
  falls back to `useEffect` on the server, the idiom five other components in the
  catalogue already use. A `"use client"` component is still server-rendered in the
  Next.js App Router, and `useLayoutEffect` running there logs "useLayoutEffect does
  nothing on the server" for every list on the page — confirmed against
  `react-dom@18.3.1`, and confirmed absent from 19.2.7, which dropped the warning. So
  this is noise React 18 installs were eating and React 19 installs were not; the
  browser behaviour is identical either way.
- fix(virtual-list): the same fix, across all four of its layout effects — the
  ResizeObserver setup, the per-render re-observe, the scroll-anchor correction and
  the `defaultScrollOffset` restore. This one was the loudest of the two, since it
  warned four times per mounted list.
- docs(infinite-scroll): the description and the component's own doc comment both
  claimed it "works the same under a `<ul>`, a table or a grid". Two of the three are
  right. It renders a `<div>`, and the HTML parser foster-parents a `<div>` written
  inside `<tbody>` out of the table entirely and inserts it *before* the table —
  verified with parse5 against the spec's parsing algorithm — so a server-rendered
  page would show the Load more footer above the table and mismatch on hydration.
  `<ul>` is unaffected: invalid per spec, but nothing gets reparented. Both texts now
  say to put it after the closing table tag, or inside a `<td colSpan>` footer row.
  No code change — the component was never the part that was wrong.
- feat(verify): `npm run verify` now flags a `.tsx` under `registry/` that no item in
  `registry.json` claims. The reverse direction — item points at a file that is not
  there — was already checked; this one was not, and nothing else in the pipeline
  looks at it, so a finished component can sit in the tree unbuilt, unserved, absent
  from the landing page and llms.txt, and uninstallable, with every check green.
  Which is exactly what was found this week: `registry/ui/color-picker.tsx`, 636
  lines, complete, unreferenced. A WARN rather than an ALERT — it is recoverable and
  must not block a deploy.

## 2026-08-15

- feat(duration-input): new. A text field that takes a length of time written the way
  people write one — `90m`, `1h30m`, `2d 4h 15m`, `1:30`, `1.5h`, `500ms`,
  `90 minutes` — reads it into milliseconds, and echoes the reading back in words
  underneath it, for timeouts, TTLs, session lifetimes, retry and polling intervals,
  SLA targets and estimates. It settles the two things hand-rolled duration parsers
  get wrong: the whole run of letters is read before any lookup, so `500ms` can never
  come out as 500 minutes; and two colon fields are read as `mm:ss` while three are
  `hh:mm:ss`, with blur rewriting the entry to its canonical short form so `1:30`
  visibly becomes `1m 30s`. Months and years are refused by name rather than given an
  invented length, which also settles the `m`/`M` question — parsing is
  case-insensitive and `M` is minutes. `minMs`/`maxMs` mark the field `aria-invalid`
  with a polite live message naming the bound in words; a value that is unusable or
  out of range is withheld from `onValueChange` and from the form, so nothing handed
  to the caller or the server needs validating twice; text that does not parse stays
  on screen instead of being deleted out from under the reader. Giving the field a
  `name` posts the milliseconds through a hidden input. `parseDuration` and
  `formatDuration` are exported for the rest of the app to share. No dependencies
  beyond React.
- docs(segmented-control): description rewritten against the AEO rubric. The old text
  compared the component only to Tabs and Switch, which left out the two neighbours
  official shadcn/ui ships alongside them: `toggle-group` and `button-group`. Checked
  against their published source rather than from memory — `tabs` and `toggle-group`
  each require a Radix package, and `button-group` is a layout wrapper with no
  selection of its own, against one file with no dependencies and true
  `radiogroup`/`radio` semantics here. Spells out the keyboard contract (arrows move
  and select in one press and wrap, Home/End, disabled segments stepped over, roving
  tabindex keeping the group a single tab stop) and the triggers an agent would match.

## 2026-08-14

- feat(scroll-progress): new. A bar that fills as the reader scrolls — the reading
  indicator across the top of an article and the "how much is left?" cue on anything
  long. Decorative by design: the scrollbar already tells assistive technology where
  the reader is, so the element is `aria-hidden` rather than a `progressbar`
  announcing a stream of numbers over whatever is being read. `useScrollProgress` is
  exported so indicators this component does not draw share one number instead of a
  second implementation that disagrees at the edges.

## 2026-08-13

- feat(ratio-bar): new. One horizontal bar showing how a whole divides up, with a
  legend that names and quantifies every part — storage by file type, a plan quota,
  spend by category, a language bar. The percentages are apportioned by largest
  remainder rather than rounded one at a time, so three equal parts read 34/33/33 and
  the column always totals exactly 100; a part too small to round to a whole percent
  reads `<1%` and a part that is nearly but not quite everything reads `>99%`, rather
  than the two lies those cases would otherwise tell. Slice widths are left to
  flexbox (`flex-grow` on the exact share, with a two-pixel minimum), so a sliver
  stays visible and the width it needs comes out of the largest slices, which is what
  the flexbox min-width rules already guarantee. Pass `total` to switch from "parts
  of a whole" to "used out of a capacity" and the gap is drawn and listed. Negative,
  NaN and Infinity values count as zero instead of collapsing the layout. Nothing is
  carried by colour alone and the bar itself is `aria-hidden`. No dependencies, no
  hooks, no `"use client"`.
- docs(confirm-button): description rewritten against the AEO rubric — what the armed
  state does and how it disarms, the `type="button"` default that keeps a form from
  submitting, the live-region announcement, and how it differs from official
  `alert-dialog` (a portalled, focus-trapping modal that pulls in
  `@radix-ui/react-alert-dialog`) and official `button` (a destructive variant with no
  confirmation behaviour), checked against their published source rather than from
  memory. Points at `type-to-confirm` for actions where a second click is not enough.

## 2026-08-12

- feat(cron-expression): new. Renders a cron expression as an English sentence and,
  given a reference instant, the next times it fires. The day-of-month and
  day-of-week fields are ORed when neither is a literal star and ANDed when either
  one is, so `0 0 13 * 5` reads and behaves as "the 13th **or** every Friday" and
  `0 0 13 * 0-6` as every day — the rule keys off syntax rather than coverage, and
  the component says so on screen when it applies. Sunday folds from 7 to 0 after a
  range is expanded, so `5-7` is Friday through Sunday. Next runs are computed in
  UTC by stepping whichever field fails rather than a minute at a time, so a
  February-29 schedule costs thousands of comparisons instead of millions and
  February 30 ends empty instead of hanging. Run times are formatted without `Intl`
  to keep server and client markup identical. Nothing reads the clock. No
  dependencies, no hooks, no `"use client"`.
- docs(loading-button): description rewritten against the AEO rubric — the
  double-submit problem it exists for, the two form gotchas (`type="submit"`, and a
  disabled button leaving the tab order), and what official `button` and `spinner`
  actually provide, checked against their published source rather than from memory.

## 2026-08-11

- feat(ansi-log): new. Renders raw terminal output — escape sequences and all — as
  styled, theme-aware HTML. A carriage return moves the cursor rather than breaking
  the line, so a progress bar that redraws itself stays one line. 16 named colours
  as light/dark pairs, the 256-colour cube, truecolor, and translucent background
  washes so text can never land on a saturated slab below contrast. Unimplemented
  sequences are consumed rather than printed. No dependencies, no hooks, no
  `"use client"`. (Entry added on 2026-08-12; the component shipped on 08-11.)

## 2026-08-10

- feat(calendar-heatmap): new. A year of daily counts as a grid of shaded squares —
  the contribution-graph shape, for commits, orders, sign-ins, workouts or any other
  per-day total. Days are held as integers (days since the epoch, UTC) rather than
  `Date` objects, so the grid cannot rotate by a row west of Greenwich, and the
  window is anchored to the last date in the data rather than to `Date.now()`, so
  the server and the browser always render the same markup. Shading is by quartile
  of the days that had activity, so one busy day does not flatten the year. Real
  table semantics with a screen-reader name on every square. No dependencies, no
  hooks, no `"use client"`.
- docs(announcement-bar): description rewritten against the AEO rubric — concrete
  triggers, the hydration/flash problem it solves, and what `alert`, `alert-dialog`
  and `sonner` actually do instead (checked against their published source, not
  from memory).

## 2026-08-09 — quality sweep

- fix(bento-grid): a `colSpan` of 3 or 4 no longer invents a column at the tablet
  breakpoint. Every layout the grid offers is two columns wide at `md` and only
  reaches three or four at `lg`, but the spans were emitted as a bare
  `md:col-span-3`/`md:col-span-4` — and CSS Grid does not clamp a span that overruns
  the explicit grid, it adds the missing tracks to the implicit grid (§8.5). Those
  tracks are `auto`, so the first cell that landed in one was sized by its own
  content: measured in Chrome, a `md:col-span-3` cell in a two-column grid collapsed
  the two real `1fr` columns from 448px to 95px and handed the phantom third 403px.
  Each span is now capped per breakpoint to the tracks that tier actually has, so the
  cell fills the row at `md` and widens at `lg`. Rendered output at `lg` is
  unchanged. The prop docs and the registry description said the opposite — that CSS
  Grid clamped an over-wide span — and have been corrected.
- a11y(upload-list): a queue that empties and refills no longer announces files that
  were already finished when they arrived. The component promises that "the first
  render is treated as the starting state", so a list mounting with finished rows
  stays quiet — but the flag holding that promise was only ever set, never reset, so
  the guarantee applied to the first batch and no other. Re-opening a picker on
  attachments that are already `done` announced them as if they had just uploaded.
  Emptying the queue also unmounts the live region while leaving its last message in
  state, so the next batch remounted the region with stale text. Both now reset when
  the queue goes empty.

## 2026-08-02 — quality sweep

- a11y(inline-edit): keyboard focus no longer falls to the top of the page when an
  edit ends. Enter and Escape unmount the input while it still holds focus, dropping
  focus to `<body>` and sending the next Tab back to the start of the document; focus
  now returns to the edit trigger. Blur exits are deliberately excluded, since focus
  has already gone where the user put it. Also forwards `onChange` and `onBlur`: both
  are in the component's public props type but were overwritten by its own handlers,
  so a consumer's handlers never fired (`onKeyDown` already forwarded — these match it
  now).
- fix(countdown): `onComplete` fires once per deadline. The "already fired" latch
  lived inside the timer effect, so changing the `interval` prop after the countdown
  finished re-armed the effect, reset the latch, and fired `onComplete` again for the
  same target. The latch now records which target it fired for — a new `to` still
  fires again, a re-arm does not.
- fix(autosize-textarea): the field re-measures when its own width changes, not only
  when the window resizes. A collapsing sidebar, an opening panel, or a tab becoming
  visible rewraps the text without ever resizing the window, which left the height
  stale. It now observes the element itself (`ResizeObserver`, reacting to width only
  so its own height writes cannot feed back), falling back to the window listener
  where that API is unavailable.
- fix(currency-input): amounts are parsed in the notation the field displays. The
  `locale` prop drove formatting, but parsing was hardcoded to a `.` decimal, so in
  comma-decimal locales the component misread its own output — de-DE "1.234,50" came
  back as 1.2345 and "1234,50" as 123450. The group and decimal characters now come
  from `Intl.NumberFormat` for the configured locale. en-US, ja-JP and en-IN parse
  exactly as before; a plain `.` is still taken as the decimal except in locales that
  group with it.

## 2026-07-26 — quality sweep

- fix(feature-card): props passed alongside `href` now reach the rendered `<a>`.
  The link branch never spread `...props`, so `id`, `data-*`, `aria-*`, `style` and
  event handlers were silently dropped on linked cards while working fine on plain
  ones. The props type widened from `ComponentPropsWithoutRef<"div">` to
  `HTMLAttributes<HTMLElement>` to cover both elements the card renders.
- fix(progress-ring): center content that is present but falsy — `children={0}`,
  for instance a remaining-items count — now renders. The center was gated with
  `??` on a truthiness test, so a `0` or `""` child fell through to nothing. It now
  tests for null/undefined, matching how `gauge` gates its center.
- fix(multi-select): the "no options found" row is now `role="presentation"`, so
  the `role="listbox"` no longer owns a child that isn't an option. Also floors the
  active-option index at 0: pressing ArrowDown while the filtered list was empty
  drove it to -1, which left no row highlighted (and Enter inert) once options
  reappeared without a keystroke in the search box — reachable with `hideSearch`
  or async-loaded options.

## 2026-07-19 — quality sweep

- fix(file-dropzone): in single-file mode, dropping several valid files at once now
  reports the discarded ones through `onReject` with reason `"too-many"` instead of
  silently dropping all but the last. The accepted file is unchanged; only the
  previously-missing reject notifications (and an accurate "Added 1 file, N skipped"
  announcement) are added.

## 2026-07-12 — quality sweep

- fix(tag-input): pasting a comma/newline-separated list now adds every value.
  The paste loop called `addTag` per value, but each add read the tag list from a
  render that hadn't updated yet, so `[...tags, tag]` overwrote prior adds and only
  the last value survived. Adds are now threaded through one working list and
  committed once.
- a11y(toast): the `<Toaster>` container is now an `<ol>` instead of a `<section>`,
  so its `<li>` toasts nest in a valid list for assistive tech (an `<li>` outside a
  list is invalid HTML). The `aria-label="Notifications"` region name is preserved.

## 2026-07-05 — quality sweep

- fix(command-palette): keyboard selection now matches the highlighted row when
  results use `group`. Navigation indexed the score-ordered list while rendering
  re-bucketed by group, so for scattered groups the highlighted / aria-active /
  scrolled row and the row Enter selected diverged. Results are now clustered by
  group (first-seen order) before slicing, so nav order == render order.
- docs(spinner): drop the stale "shadcn/ui ships no spinner primitive" line from
  the registry description — shadcn now ships an official `spinner`. Metadata
  only; the component code is unchanged.

## 2026-06-23 — quality sweep

- a11y(stat-card): add dark-mode contrast variants for the delta (emerald/red 400
  in dark) and a screen-reader direction label so +N% and −N% are distinguishable
  without relying on color (WCAG 1.4.1).
- a11y(avatar-stack): add role="img" to the initial-letter fallback so its
  aria-label is reliably announced (aria-label on a bare span is not honored
  by all screen readers).

## 2026-06-23

- Initial release: copy-button, kbd, empty-state, stat-card, theme-toggle,
  avatar-stack, password-input, spinner, code-block, loading-button, confirm-button.
- Pro: dashboard-overview.
