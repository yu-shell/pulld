#!/usr/bin/env node
// Generate the landing page (public/index.html) from registry.json so it stays in sync as
// components are added. Static, dependency-free, self-contained HTML (inline CSS / minimal JS).
// SITE_BASE overrides the install URL.
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { cardId, PREVIEW_OPEN, PREVIEW_PLACEHOLDER } from "./_landing-markup.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const BASE = (process.env.SITE_BASE || "https://pulld.pages.dev").replace(/\/$/, "")
// Public read-only query key for the pulld-demo project — powers the live ⌘K demo on this page
// (the page searches its own components via pulld Search). Safe to ship; rate-limited per IP.
const DEMO_QUERY_KEY = process.env.DEMO_QUERY_KEY || "pk_3852c981c083241aa2af291864e0594b"
const reg = JSON.parse(readFileSync(join(ROOT, "registry.json"), "utf8"))
const items = reg.items ?? []

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")

// Tiny static visual approximations of each component, shown as a square sample on its card.
// This page is for humans, so a quick "this is roughly what it looks like" preview makes it
// livelier. Hand-authored mock-ups (not the real React components), styled with the page tokens.
const ICON = {
  copy: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>`,
  eye: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>`,
  sun: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>`,
  inbox: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.5 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.5A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.5Z"/></svg>`,
  box: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 21V9"/></svg>`,
  search: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
  check: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
  share: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>`,
  upload: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M12 15V3"/><path d="m7 8 5-5 5 5"/></svg>`,
}
// A miniature 11-week grid for the calendar-heatmap card: one digit per square, row-major, 0 for a
// day with nothing up to 4 for the busiest. Written out rather than generated so the built page is
// byte-identical on every run — a card that reshuffled itself each deploy would churn the diff.
const HEATMAP_CELLS =
  "01002300110" +
  "10240031200" +
  "00131042010" +
  "21003210043" +
  "00210031100" +
  "13002100320" +
  "00120004011"
const HEATMAP_TONE = [
  "var(--line)",
  "color-mix(in srgb,var(--accent) 25%,transparent)",
  "color-mix(in srgb,var(--accent) 50%,transparent)",
  "color-mix(in srgb,var(--accent) 75%,transparent)",
  "var(--accent)",
]

// The ratio-bar card's ramp: one hue at three strengths, as the component itself does with
// tints of --primary.
const RATIO_TONE = [
  "var(--accent)",
  "color-mix(in srgb,var(--accent) 62%,transparent)",
  "color-mix(in srgb,var(--accent) 34%,transparent)",
]

const MONTH_CELLS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

const PREVIEWS = {
  // Two numbered rows, each with its own arrow: the first key ascending, the second descending.
  //
  // The card has to say "several keys, in priority order, each with a direction", and the two
  // cards it could be confused with are the ones to draw away from. sort-header is a small table
  // with one accent arrow in its heading — that one is *one* column being sorted, so this one is
  // not a table at all, it is a list of keys with the table nowhere in sight. filter-builder is
  // also stacked rows, so the thing that separates them is what sits at the left edge: the ordinal
  // numbers, which filter-builder's rows do not have and cannot have, because a filter's rows are
  // a set and these are a sequence. The two arrows point opposite ways for the same reason — one
  // direction per row is the fact a single arrow would hide.
  //
  // The second bar is shorter and dimmer: priority reads top-down before anything else does, and
  // at 82px a difference in weight carries it faster than anything that needs to be read.
  //
  // width:100%, not a pixel width: `.preview` is a 104px border-box with 10px of padding and a 1px
  // border, so the content gets 82px and a 104px child loses 11px to overflow:hidden.
  "sort-builder": (() => {
    const arrow = (d, opacity) =>
      `<svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" style="flex:none;opacity:${opacity}" aria-hidden="true"><path d="${d}"/></svg>`
    const up = arrow("m18 15-6-6-6 6", 1)
    const down = arrow("m6 9 6 6 6-6", 0.75)
    const row = (ordinal, width, tint, icon) =>
      `<span style="display:flex;align-items:center;gap:4px;width:100%;box-sizing:border-box">` +
      `<span style="flex:none;font:8px ui-monospace,monospace;color:var(--muted);line-height:1">${ordinal}</span>` +
      `<span style="display:block;flex:1;min-width:0;height:7px;border-radius:2px;background:${tint};max-width:${width}"></span>` +
      `${icon}</span>`
    return (
      `<div style="display:flex;flex-direction:column;align-items:stretch;gap:6px;width:100%;box-sizing:border-box">` +
      row(1, "100%", "var(--accent)", up) +
      row(2, "74%", "color-mix(in srgb,var(--accent) 45%,transparent)", down) +
      `</div>`
    )
  })(),
  // Four column stacks with the third one absent — an outline where it would be.
  //
  // The card has to say "which columns the table shows", and five table cards already sit on this
  // page: sort-header is two headings with a direction, sticky-table-header and table-row-expander
  // are grids with a tinted row, column-resizer is a grid with a divider, filter-builder is stacked
  // condition rows. All five are horizontal silhouettes, so this one is drawn vertically — columns
  // as columns — and the thing nothing else shows is a *gap*: the component's whole job is that one
  // of them is not there, which a panel of checkboxes would not say (that silhouette is
  // multi-select's) and a complete table cannot say at all.
  //
  // The absent column is an outline rather than blank space, because blank space at this size reads
  // as a layout with wide gutters. Dashed in `var(--muted)` rather than `var(--line)`: the dashed
  // empty slot in csv-column-mapper nearly disappeared in light mode drawn with `--line`, and
  // "exists but is switched off" is the card's only subject.
  //
  // width:100%, not a pixel width: `.preview` is a 104px border-box with 10px of padding and a 1px
  // border, so the content gets 82px and a 104px child loses 11px to overflow:hidden.
  "column-visibility": (() => {
    const head = `<span style="display:block;width:100%;height:7px;border-radius:2px;background:var(--accent)"></span>`
    const cell = `<span style="display:block;width:100%;height:6px;border-radius:2px;background:color-mix(in srgb,var(--accent) 22%,transparent)"></span>`
    const shown = `<span style="display:flex;flex-direction:column;gap:3px;flex:1;min-width:0">${head}${cell}${cell}${cell}</span>`
    // 34px is the shown stack's own height — 7 + 6 + 6 + 6 plus three 3px gaps — so the gap lines up
    // with the columns beside it instead of hanging below them.
    const off = `<span style="display:block;flex:1;min-width:0;box-sizing:border-box;height:34px;border:1px dashed var(--muted);border-radius:3px"></span>`
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:6px;width:100%;box-sizing:border-box"><span style="display:flex;align-items:flex-start;gap:4px;width:100%;box-sizing:border-box">${shown}${shown}${off}${shown}</span><span style="font:7px ui-monospace,monospace;color:var(--muted);text-align:center;white-space:nowrap">3 / 4 columns</span></div>`
  })(),
  // Two dashed regions stacked, the upper one holding a line of text and the lower one empty.
  //
  // Not a speaker and not a waveform: read-aloud owns the speaker over a paragraph and
  // speech-input owns the waveform, and both of those are about sound, which this component has
  // nothing to do with — it writes text that is never drawn. So the card shows the mechanism
  // instead of a metaphor, and the mechanism is the one thing nothing else in the catalogue has:
  // two regions per politeness, exactly one of them holding the message, because the same string
  // written twice into one region is not a change and is not read out. The empty one is not
  // decoration — it is where the next message goes, and it is why a repeat is heard at all.
  //
  // Dashed rather than solid for both, because these regions are in the accessibility tree and
  // not on the screen; a solid border would make it a panel, and a solid two-pane silhouette is
  // transfer-list's. The filled slot takes the accent on its border as well as its bar so that
  // which of the two is live reads at thumbnail size, and the caption carries the word a developer
  // scanning the grid is actually looking for.
  //
  // width:100%, not a pixel width: `.preview` is a 104px border-box with 10px of padding and a 1px
  // border, so the content gets 82px and a 104px child loses 11px to overflow:hidden.
  "live-announcer": `<div style="display:flex;flex-direction:column;align-items:stretch;gap:5px;width:100%;box-sizing:border-box"><span style="display:flex;align-items:center;box-sizing:border-box;width:100%;height:17px;padding:0 4px;border:1px dashed var(--accent);border-radius:3px"><span style="width:62%;height:4px;border-radius:2px;background:var(--accent)"></span></span><span style="display:flex;box-sizing:border-box;width:100%;height:17px;border:1px dashed var(--muted);border-radius:3px"></span><span style="font:7px ui-monospace,monospace;color:var(--muted);text-align:center;white-space:nowrap">aria-live</span></div>`,
  // Three correspondences drawn as lines, with the middle one missing and its target dashed.
  //
  // Not two bordered panes with controls between them: that silhouette is transfer-list's, and it
  // says "move items from here to there", which is the thing this component is not. Here the two
  // sides are of different kinds — a column that came out of a file on the left, a field this app
  // already has on the right — and nothing moves; a line is either drawn or it is not. So the left
  // chips are filled (they exist, they came with the file) and the right boxes are outlines (slots
  // waiting to be filled), which also keeps it clear of csv-export-button's card, a table with a
  // button, and of sort-header's and sticky-table-header's, which are both grids with a tinted row.
  //
  // The missing middle line is the whole point rather than decoration: the correspondence is not
  // one-to-one in either direction, and a card showing three tidy lines would show the easy case.
  // The caption carries the half a picture cannot — that something is still unresolved.
  //
  // width:100%, not a pixel width: `.preview` is a 104px border-box with 10px of padding and a 1px
  // border, so the content gets 82px and a 104px child loses 11px to overflow:hidden.
  "csv-column-mapper": (() => {
    const chip = `<span style="flex:none;width:22px;height:7px;border-radius:2px;background:color-mix(in srgb,var(--accent) 38%,transparent)"></span>`
    const link = (joined) =>
      joined
        ? `<span style="flex:1;min-width:0;height:1px;background:var(--accent)"></span>`
        : `<span style="flex:1;min-width:0;height:0;border-top:1px dashed var(--line)"></span>`
    const slot = (filled) =>
      `<span style="flex:none;box-sizing:border-box;width:26px;height:9px;border-radius:2px;border:1px ${
        filled ? "solid var(--line)" : "dashed var(--muted)"
      };background:${filled ? "var(--surface)" : "transparent"}"></span>`
    const pair = (joined) =>
      `<span style="display:flex;align-items:center;gap:3px;width:100%;box-sizing:border-box">${chip}${link(
        joined
      )}${slot(joined)}</span>`
    return `<div style="display:flex;flex-direction:column;align-items:center;gap:6px;width:100%;box-sizing:border-box">${pair(
      true
    )}${pair(false)}${pair(true)}<span style="font:7px ui-monospace,monospace;color:var(--muted);white-space:nowrap">1 unmapped</span></div>`
  })(),
  // The field holding a rem with its resolved pixel length underneath, because that pairing is the
  // component: number-input's thumbnail is the −/+ stepper and currency-input's is a formatted
  // amount, and what separates this one from both is that the unit is part of the value and the
  // field says what the value comes to. Showing `px` in the select would show the one case where
  // the component deliberately says nothing (a px value needs no conversion line).
  //
  // width:100%, not a pixel width: `.preview` is a 104px border-box with 10px of padding and a 1px
  // border, so the content gets 82px and a 104px child loses 11px to overflow:hidden.
  "unit-input": `<div style="display:flex;flex-direction:column;align-items:center;gap:5px;width:100%;box-sizing:border-box"><span style="display:flex;align-items:center;width:100%;box-sizing:border-box;height:20px;border:1px solid var(--line);border-radius:5px;background:var(--bg);overflow:hidden"><span style="flex:1;min-width:0;padding-left:5px;font-size:9px;line-height:1;color:var(--ink);font-variant-numeric:tabular-nums">1.5</span><span style="display:flex;align-items:center;gap:2px;align-self:stretch;padding:0 4px;border-left:1px solid var(--line);background:var(--surface);flex:none"><span style="font-size:8px;line-height:1;color:var(--muted)">rem</span><span style="width:0;height:0;border-left:3px solid transparent;border-right:3px solid transparent;border-top:3px solid var(--muted)"></span></span></span><span style="font-size:7px;line-height:1;color:var(--accent);white-space:nowrap;font-variant-numeric:tabular-nums">= 24px</span></div>`,
  // Three field/operator/value rows with the lower two fenced into a dashed box, because the two
  // things that separate this card from every other stack-of-rows thumbnail here are that each row
  // is three controls of descending width (the field, the operator, the value) and that some of the
  // rows are joined differently from the rest. repeatable-fields' thumbnail is undifferentiated
  // rows; filter-chips' is pills in a line. The `or` inside the fence against the `and` outside it
  // is the whole point of the nesting, so both words are drawn.
  //
  // width:100% throughout, never a pixel width: `.preview` is a 104px border-box with 10px of
  // padding and a 1px border, so the content gets 82px and a 104px child loses 11px to
  // overflow:hidden. Every flexible cell carries min-width:0 so the row shrinks instead of
  // pushing past the edge.
  "filter-builder": (() => {
    const cell = (width, tone) =>
      `<span style="flex:none;box-sizing:border-box;width:${width};height:8px;border-radius:2px;background:${tone}"></span>`
    const box = () =>
      `<span style="flex:1;min-width:0;box-sizing:border-box;height:8px;border-radius:2px;border:1px solid var(--line);background:var(--surface)"></span>`
    const row = () =>
      `<span style="display:flex;align-items:center;gap:2px;width:100%;min-width:0;box-sizing:border-box">${cell(
        "22px",
        "var(--accent)"
      )}${cell("13px", "color-mix(in srgb,var(--accent) 34%,transparent)")}${box()}</span>`
    const word = (text) =>
      `<span style="font:7px ui-monospace,monospace;line-height:1;color:var(--muted);white-space:nowrap">${text}</span>`
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:3px;width:100%;min-width:0;box-sizing:border-box">${row()}${word(
      "and"
    )}<span style="display:flex;flex-direction:column;gap:3px;width:100%;min-width:0;box-sizing:border-box;padding:3px;border:1px dashed var(--muted);border-radius:3px">${row()}${word(
      "or"
    )}${row()}</span></div>`
  })(),
  // A speaker over a paragraph with ONE line lit, because what distinguishes this from the other
  // audio cards is that the subject is the text, not the sound: speech-input is the waveform-and-
  // "Listening" one, audio-recorder is the meter and the clock. The lit line is the sentence being
  // read — the component speaks a sentence at a time and hands back its index, so a thumbnail
  // showing a whole glowing paragraph would show the thing it deliberately does not do.
  //
  // width:100%, not a pixel width: `.preview` is a 104px border-box carrying 10px of padding and a
  // 1px border, so 82px is all the content gets and a 104px child loses 11px to overflow:hidden.
  "read-aloud": `<div style="display:flex;flex-direction:column;align-items:center;gap:7px;width:100%;box-sizing:border-box"><span style="display:inline-flex;color:var(--accent)"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9 9 0 0 1 0 14"/></svg></span><div style="display:flex;flex-direction:column;gap:4px;width:100%;box-sizing:border-box">${[
    ["100%", false],
    ["86%", true],
    ["94%", false],
    ["62%", false],
  ]
    .map(
      ([width, lit]) =>
        `<span style="height:4px;border-radius:2px;width:${width};background:${
          lit ? "color-mix(in srgb,var(--accent) 46%,var(--surface))" : "var(--line)"
        }${lit ? ";box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 32%,transparent)" : ""}"></span>`
    )
    .join("")}</div></div>`,
  // The toolbar alone would have been a row of icons, which is every other component here. What
  // makes it this one is the pair: a run of text picked out of the paragraph, and the toolbar
  // sitting over that run with a tail pointing back down at it. The highlighted run is deliberately
  // not the whole line — a toolbar centred over a full-width line is the bug this component exists
  // to avoid.
  "selection-toolbar": `<div style="display:flex;flex-direction:column;align-items:center;gap:2px;width:100%;box-sizing:border-box"><span style="display:inline-flex;align-items:center;gap:4px;padding:3px 5px;border:1px solid var(--line);border-radius:5px;background:var(--bg);box-shadow:0 1px 4px color-mix(in srgb,var(--ink) 14%,transparent)"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h4v6H5v-3a3 3 0 0 1 2-3z"/><path d="M15 7h4v6h-6v-3a3 3 0 0 1 2-3z"/></svg><span style="width:1px;height:9px;background:var(--line)"></span><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg><span style="width:1px;height:9px;background:var(--line)"></span><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v13"/></svg></span><span style="width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-top:4px solid var(--line);margin-bottom:3px"></span><div style="display:flex;flex-direction:column;gap:4px;width:100%;box-sizing:border-box"><span style="height:4px;border-radius:2px;background:var(--line);width:100%"></span><span style="display:flex;gap:3px;width:100%;box-sizing:border-box"><span style="height:4px;border-radius:2px;background:var(--line);width:22%"></span><span style="height:4px;border-radius:2px;background:color-mix(in srgb,var(--accent) 42%,var(--surface));box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 30%,transparent);flex:1"></span></span><span style="display:flex;gap:3px;width:100%;box-sizing:border-box"><span style="height:4px;border-radius:2px;background:color-mix(in srgb,var(--accent) 42%,var(--surface));box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 30%,transparent);width:46%"></span><span style="height:4px;border-radius:2px;background:var(--line);width:30%"></span></span></div></div>`,
  // A strip fixed to the top edge of a field, which is the whole difference from selection-toolbar
  // (a pill that floats over the text with a tail pointing back at it). The two would otherwise be
  // the same row of icons, so the box and the seam under the strip are doing the work here, not the
  // glyphs. `B` and `I` are drawn as letters because at 9px a letter is legible where a bold-icon
  // path is a smudge, and one run in the body is picked out in the accent so the thumbnail says
  // what the buttons are *for* rather than only what they look like.
  //
  // width:100%, not a pixel width: `.preview` is a 104px border-box carrying 10px of padding and a
  // 1px border, so 82px is all the content gets and a 104px child loses 11px to overflow:hidden.
  "markdown-toolbar": `<div style="display:flex;flex-direction:column;width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:5px;overflow:hidden;background:var(--bg)"><span style="display:flex;align-items:center;gap:4px;padding:3px 5px;border-bottom:1px solid var(--line);background:var(--surface);box-sizing:border-box"><span style="font:700 9px/1 ui-serif,Georgia,serif;color:var(--accent)">B</span><span style="font:italic 600 9px/1 ui-serif,Georgia,serif;color:var(--muted)">I</span><span style="width:1px;height:8px;background:var(--line)"></span><svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/></svg><svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg></span><span style="display:flex;flex-direction:column;gap:4px;padding:5px 5px 6px;box-sizing:border-box;width:100%"><span style="display:flex;gap:3px;align-items:center;width:100%;box-sizing:border-box"><span style="height:4px;border-radius:2px;background:var(--line);width:26%"></span><span style="height:5px;border-radius:2.5px;background:color-mix(in srgb,var(--accent) 52%,var(--surface));box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 34%,transparent);flex:1"></span></span><span style="height:4px;border-radius:2px;background:var(--line);width:100%"></span><span style="height:4px;border-radius:2px;background:var(--line);width:58%"></span></span></div>`,
  // Two moments of the same box, drawn at the same height on purpose: that equality IS the
  // component, so the thumbnail has to show both halves or it shows nothing. The left one is the
  // space held open before the bytes arrive (dashed, because it is a reservation) and the right one
  // is the picture sitting in it. A single loaded picture would have been indistinguishable from a
  // plain <img>, and a lone skeleton would have promised a loading spinner.
  "lazy-image": `<div style="display:flex;flex-direction:column;gap:6px;width:100%;box-sizing:border-box"><div style="display:flex;align-items:center;gap:4px;width:100%;box-sizing:border-box"><span style="flex:1;aspect-ratio:4/3;border:1px dashed var(--line);border-radius:4px;background:var(--surface);display:inline-flex;align-items:center;justify-content:center;color:var(--muted);opacity:.7"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="1.6"/><path d="M21 15l-5-4-5 4"/></svg></span><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h13"/><path d="M13 6l6 6-6 6"/></svg><span style="flex:1;aspect-ratio:4/3;border:1px solid var(--accent);border-radius:4px;background:color-mix(in srgb,var(--accent) 14%,var(--surface));display:inline-flex;align-items:flex-end;justify-content:center;overflow:hidden;position:relative"><span style="position:absolute;top:3px;right:4px;width:5px;height:5px;border-radius:50%;background:var(--accent)"></span><svg width="100%" height="62%" viewBox="0 0 40 16" preserveAspectRatio="none" aria-hidden="true"><path d="M0 16 L13 5 L21 11 L29 3 L40 16 Z" fill="var(--accent)"/></svg></span></div><span style="font-size:7px;line-height:1;color:var(--muted);white-space:nowrap">same height · no shift</span></div>`,
  "tab-title-badge": `<div style="display:flex;flex-direction:column;gap:5px;width:100%;box-sizing:border-box"><div style="display:flex;gap:3px;width:100%;box-sizing:border-box;align-items:flex-end"><span style="flex:1;display:flex;align-items:center;gap:3px;min-width:0;border:1px solid var(--accent);border-bottom:none;border-radius:5px 5px 0 0;background:color-mix(in srgb,var(--accent) 14%,var(--surface));padding:4px 4px 5px"><span style="width:5px;height:5px;border-radius:50%;background:var(--accent);flex:none"></span><span style="font-size:8px;line-height:1;font-weight:700;color:var(--accent);flex:none">(3)</span><span style="font-size:8px;line-height:1;color:var(--muted);overflow:hidden;white-space:nowrap">Inbox</span></span><span style="flex:none;width:16px;display:flex;align-items:center;justify-content:center;border:1px solid var(--line);border-bottom:none;border-radius:5px 5px 0 0;background:var(--surface);padding:4px 0;opacity:.55"><span style="width:5px;height:5px;border-radius:50%;background:var(--muted)"></span></span></div><span style="height:1px;width:100%;background:var(--accent);opacity:.5"></span><span style="font-size:7px;line-height:1;color:var(--muted);white-space:nowrap">only while you are away</span></div>`,
  "copy-button": `<button class="pv-iconbtn">${ICON.copy}</button>`,
  "share-button": `<button class="pv-btn">${ICON.share} Share</button>`,
  "fullscreen-button": `<div style="position:relative;width:104px;height:78px;border-radius:6px;background:var(--surface);border:1px solid var(--accent);overflow:hidden;display:flex;align-items:flex-end;gap:3px;padding:7px 7px 8px">${[
    22, 34, 15, 44, 29, 52, 38,
  ]
    .map(
      (h) =>
        `<span style="flex:1;height:${h}%;border-radius:1.5px;background:var(--accent);opacity:.5"></span>`
    )
    .join(
      ""
    )}<span style="position:absolute;top:5px;right:5px;width:17px;height:17px;border-radius:4px;border:1px solid var(--line);background:var(--bg);color:var(--ink);display:inline-flex;align-items:center;justify-content:center"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg></span><span style="position:absolute;left:4px;top:4px;width:7px;height:7px;border-left:1.5px solid var(--accent);border-top:1.5px solid var(--accent)"></span><span style="position:absolute;right:4px;bottom:4px;width:7px;height:7px;border-right:1.5px solid var(--accent);border-bottom:1.5px solid var(--accent)"></span></div>`,
  // The caret sitting mid-value rather than at the end is the whole component: the mask shape
  // above, the field with the caret between the 4 and the 5, and the value that gets submitted
  // below — separators gone.
  // The glow around the lit screen is the point: the display is being held on while nobody
  // touches it, and the switch below says the setting is what is doing it.
  "wake-lock-toggle": `<div style="display:flex;flex-direction:column;align-items:center;gap:6px;width:104px"><div style="position:relative;width:46px;height:60px;border-radius:8px;border:1.5px solid var(--accent);background:var(--surface);color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 16%,transparent);display:flex;align-items:center;justify-content:center"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg></div><div style="display:flex;align-items:center;gap:5px"><span style="position:relative;display:inline-block;width:21px;height:12px;border-radius:999px;background:var(--accent)"><span style="position:absolute;top:2px;right:2px;width:8px;height:8px;border-radius:50%;background:var(--bg)"></span></span><span style="font-size:8px;color:var(--muted)">stays on</span></div></div>`,
  "install-prompt": `<div style="display:flex;flex-direction:column;gap:6px;width:100%;box-sizing:border-box"><span style="display:inline-flex;align-items:center;justify-content:center;gap:4px;width:100%;box-sizing:border-box;height:21px;border:1px solid var(--line);border-radius:6px;background:var(--surface)"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg><span style="font-size:8px;line-height:1;color:var(--ink);white-space:nowrap">Install app</span></span><span style="display:flex;align-items:center;gap:3px;width:100%;box-sizing:border-box"><svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v13"/></svg><span style="font-size:7px;line-height:1;color:var(--muted);white-space:nowrap">Add to Home Screen</span></span></div>`,
  "notification-permission": `<div style="display:flex;flex-direction:column;gap:5px;width:100%;box-sizing:border-box"><span style="display:flex;align-items:center;gap:4px;width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:6px;background:var(--surface);padding:5px 5px 6px"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg><span style="font-size:8px;line-height:1;color:var(--ink);overflow:hidden;white-space:nowrap">Notifications?</span></span><span style="display:flex;gap:4px;width:100%;box-sizing:border-box"><span style="flex:1;min-width:0;display:flex;align-items:center;justify-content:center;height:15px;border-radius:5px;background:var(--accent);color:var(--bg);font-size:8px;line-height:1;white-space:nowrap">Allow</span><span style="flex:1;min-width:0;display:flex;align-items:center;justify-content:center;height:15px;border-radius:5px;border:1px solid var(--line);color:var(--muted);font-size:8px;line-height:1;white-space:nowrap">Block</span></span><span style="font-size:7px;line-height:1;color:var(--muted);white-space:nowrap">one ask, no retry</span></div>`,
  "masked-input": `<div style="display:flex;flex-direction:column;gap:5px;width:104px"><span style="font:9px ui-monospace,monospace;color:var(--muted)">###-####</span><div class="pv-input" style="width:104px;box-sizing:border-box;height:24px;padding:0 7px;gap:0;border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)"><span style="font-size:11px;color:var(--ink);font-variant-numeric:tabular-nums">123-4</span><span style="width:1.5px;height:12px;background:var(--accent);display:inline-block;margin:0 0.5px"></span><span style="font-size:11px;color:var(--ink);font-variant-numeric:tabular-nums">567</span></div><div style="display:flex;align-items:baseline;gap:4px"><span style="font-size:8px;color:var(--muted)">submits</span><span style="font:9px ui-monospace,monospace;color:var(--ink)">1234567</span></div></div>`,
  "print-button": `<div style="display:flex;flex-direction:column;gap:5px;width:104px"><div style="display:flex;flex-direction:column;gap:3px;opacity:.38"><div style="height:3px;border-radius:2px;background:var(--muted);width:62px"></div><div style="height:3px;border-radius:2px;background:var(--muted);width:40px"></div></div><div style="border:1px dashed var(--accent);border-radius:5px;padding:5px 6px;display:flex;flex-direction:column;gap:3px;background:var(--surface)"><div style="display:flex;align-items:center;gap:4px"><span style="font-size:7px;font-weight:650;color:var(--ink)">INVOICE</span><span style="margin-left:auto;font-size:7px;color:var(--muted)">#1041</span></div><div style="height:2px;border-radius:2px;background:var(--line);width:100%"></div><div style="height:2px;border-radius:2px;background:var(--line);width:72%"></div><div style="display:flex;align-items:center;gap:4px"><div style="height:2px;border-radius:2px;background:var(--line);width:34%"></div><span style="margin-left:auto;font-size:7px;font-weight:650;color:var(--ink)">$248</span></div></div><div style="display:flex;align-items:center;gap:4px"><span style="font-size:7px;color:var(--muted)">this region only</span><span style="margin-left:auto;color:var(--muted);display:inline-flex"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8" rx="1"/></svg></span></div></div>`,
  "calendar-heatmap": `<div style="display:grid;grid-template-columns:repeat(11,6px);gap:2px">${[
    ...HEATMAP_CELLS,
  ]
    .map(
      (d) =>
        `<span style="width:6px;height:6px;border-radius:1px;background:${HEATMAP_TONE[Number(d)]}"></span>`
    )
    .join("")}</div>`,
  kbd: `<span class="pv-kbd">⌘</span><span class="pv-kbd">K</span>`,
  "empty-state": `<div class="pv-empty">${ICON.inbox}<span>No results</span></div>`,
  "stat-card": `<div class="pv-card"><div class="pv-muted">Revenue</div><div style="display:flex;align-items:baseline;gap:5px;margin-top:2px"><span class="pv-big">$12.4k</span><span class="pv-up">↑12%</span></div></div>`,
  // The dashed box is the component: it is the width of the final value, held open from the first
  // frame, with the number that has been counted to so far sitting inside it and room still to the
  // right. Drawn the way the component draws it — an invisible "12,480" doing the sizing — rather
  // than with a hand-picked pixel width, so the picture cannot drift from the behaviour. Not an
  // odometer strip: this one reformats the number, it does not roll digits, and the thumbnail
  // should not promise otherwise.
  "animated-number": `<div style="display:flex;flex-direction:column;gap:5px;width:100%;box-sizing:border-box"><span style="font-size:7.5px;line-height:1;color:var(--muted)">Active users</span><span style="position:relative;display:inline-block;align-self:flex-start;border:1px dashed var(--line);border-radius:4px;padding:2px 3px"><span style="visibility:hidden;font-size:14px;font-weight:600;line-height:1.1;font-variant-numeric:tabular-nums">12,480</span><span style="position:absolute;left:3px;top:2px;font-size:14px;font-weight:600;line-height:1.1;color:var(--ink);font-variant-numeric:tabular-nums">9,314</span></span><span style="display:flex;align-items:center;gap:3px;font-size:7.5px;line-height:1;color:var(--muted)"><svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg><span style="font-variant-numeric:tabular-nums">12,480</span></span></div>`,
  "error-boundary": `<div style="display:flex;flex-direction:column;gap:5px;width:100%;box-sizing:border-box"><span style="display:flex;gap:3px;width:100%;box-sizing:border-box"><span style="flex:1;height:6px;border-radius:2px;background:color-mix(in srgb,var(--muted) 30%,transparent)"></span><span style="flex:1;height:6px;border-radius:2px;background:color-mix(in srgb,var(--muted) 30%,transparent)"></span></span><span class="pv-danger" style="display:flex;flex-direction:column;align-items:flex-start;gap:4px;width:100%;box-sizing:border-box;border:1px solid;border-radius:6px;padding:5px"><span style="display:flex;align-items:center;gap:3px;width:100%;box-sizing:border-box"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg><span style="font-size:7.5px;line-height:1.2;font-weight:600">Something went wrong</span></span><span style="font-size:7px;line-height:1;color:var(--muted);border:1px solid var(--line);border-radius:4px;padding:2px 4px;white-space:nowrap">Try again</span></span><span style="display:flex;gap:3px;width:100%;box-sizing:border-box"><span style="flex:1;height:6px;border-radius:2px;background:color-mix(in srgb,var(--muted) 30%,transparent)"></span><span style="flex:1;height:6px;border-radius:2px;background:color-mix(in srgb,var(--muted) 30%,transparent)"></span></span></div>`,
  "theme-toggle": `<button class="pv-iconbtn">${ICON.sun}</button>`,
  "avatar-stack": `<div class="pv-avs"><span class="pv-av">A</span><span class="pv-av" style="background:#e0567f">M</span><span class="pv-av" style="background:#2bb673">K</span><span class="pv-av pv-more">+3</span></div>`,
  "password-input": `<div class="pv-input"><span class="pv-dots">••••••</span><span style="margin-left:auto;color:var(--muted);display:inline-flex">${ICON.eye}</span></div>`,
  spinner: `<span class="pv-spin" aria-hidden="true"></span>`,
  "code-block": `<div class="pv-code">add …<span class="pv-codecopy">${ICON.copy}</span></div>`,
  "loading-button": `<button class="pv-btn pv-primary"><span class="pv-spin pv-spin-on-primary"></span> Saving…</button>`,
  "confirm-button": `<button class="pv-btn pv-danger">Delete</button>`,
  "ansi-log": `<div class="pv-log"><span><i>$</i>npm run build</span><span class="pv-log-g">✓ built in 1.2s</span><span class="pv-log-r">✗ 2 errors</span><span class="pv-log-d">exit code 1</span></div>`,
  "cron-expression": `<div class="pv-cron"><code>0 9 * * 1-5</code><b>At 09:00, Mon\u2013Fri</b><span>Thu 09:00 UTC</span><span>Fri 09:00 UTC</span></div>`,
  // The pair worth distinguishing at thumbnail size is cron-expression above: that one is a machine
  // string being read back, this one is a form being driven. The signature is the row of seven
  // weekday pills with two filled \u2014 weekly-hours is rows of day-plus-hours, segmented-control is
  // two wide tabs, and calendar-heatmap is an undifferentiated grid, so none of the four collide.
  // Written with width:100% and flex:1 pills rather than fixed widths, because `.preview` is a
  // 104px border-box carrying 10px of padding and a 1px border, leaving 82px of usable width.
  "recurrence-input": `<div style="display:flex;flex-direction:column;gap:5px;width:100%;box-sizing:border-box"><span style="display:flex;align-items:center;gap:3px;font-size:7px;color:var(--muted);white-space:nowrap">Every<b style="display:inline-flex;align-items:center;justify-content:center;min-width:9px;height:10px;padding:0 2px;border:1px solid var(--line);border-radius:3px;background:var(--bg);color:var(--ink);font-size:7px;font-weight:600">2</b>weeks</span><span style="display:flex;gap:2px;width:100%;box-sizing:border-box">${[
    ["M", true],
    ["T", false],
    ["W", false],
    ["T", true],
    ["F", false],
    ["S", false],
    ["S", false],
  ]
    .map(
      ([label, on]) =>
        `<span style="flex:1;min-width:0;display:flex;align-items:center;justify-content:center;height:12px;border-radius:3px;font-size:6.5px;font-weight:600;box-sizing:border-box;${
          on
            ? "border:1px solid var(--accent);background:var(--accent);color:#fff"
            : "border:1px solid var(--line);background:var(--bg);color:var(--muted)"
        }">${label}</span>`
    )
    .join("")}</span><span style="font-size:7px;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Mon, Thu \u00b7 10 times</span></div>`,
  "ratio-bar": `<div style="display:flex;flex-direction:column;gap:8px;width:96px"><span style="display:flex;gap:1px;height:6px;border-radius:99px;overflow:hidden;background:var(--line)">${[46, 30, 24]
    .map((share, i) => `<span style="flex:${share} 1 0;background:${RATIO_TONE[i]}"></span>`)
    .join("")}</span>${[
    ["Images", "46%"],
    ["Video", "30%"],
    ["Other", "24%"],
  ]
    .map(
      ([label, pct], i) =>
        `<span style="display:flex;align-items:center;gap:5px;font-size:9px;line-height:1.2"><span style="width:6px;height:6px;border-radius:99px;background:${RATIO_TONE[i]}"></span><span style="color:var(--ink)">${label}</span><span style="margin-left:auto;color:var(--muted)">${pct}</span></span>`
    )
    .join("")}</div>`,
  "diff-view": `<div class="pv-diff"><span><i></i>retries: 3</span><span class="pv-dif-del"><i>-</i>timeout: 30</span><span class="pv-dif-ins"><i>+</i>timeout: 60</span><span><i></i>debug: off</span></div>`,
  "dashboard-overview": `<div class="pv-dash"><div class="pv-dbar"></div><div class="pv-drow"><span></span><span></span><span></span></div></div>`,
  "command-palette": `<div class="pv-input" style="gap:6px"><span style="color:var(--muted);display:inline-flex">${ICON.search}</span><span style="color:var(--muted);font-size:12px">Search…</span><span style="margin-left:auto;display:flex;gap:3px"><span class="pv-kbd">⌘</span><span class="pv-kbd">K</span></span></div>`,
  toast: `<div class="pv-toast"><span class="pv-tok">${ICON.check}</span><span>Changes saved</span></div>`,
  "search-input": `<div class="pv-input"><span style="color:var(--muted);display:inline-flex">${ICON.search}</span><span style="color:var(--muted);font-size:12px">Search…</span></div>`,
  // The query above and the same word lit up twice below: the card has to say "this marks the
  // matches", which one highlighted word on its own does not.
  "highlight-text": `<div style="display:flex;flex-direction:column;gap:6px;width:100%"><div class="pv-input" style="width:100%;box-sizing:border-box;height:21px;padding:0 6px;gap:4px"><span style="color:var(--muted);display:inline-flex">${ICON.search}</span><span style="font-size:10px;color:var(--ink)">color</span></div><div style="display:flex;flex-direction:column;gap:2px;font-size:9px;line-height:1.5;color:var(--ink)"><span>the accent <mark class="pv-hl">color</mark></span><span>and every <mark class="pv-hl">color</mark></span><span style="color:var(--muted)">token it follows</span></div></div>`,
  "number-input": `<div class="pv-input" style="justify-content:center;gap:8px"><span class="pv-numbtn">−</span><span style="font-size:13px;color:var(--ink);min-width:14px;text-align:center">3</span><span class="pv-numbtn">+</span></div>`,
  // Two boxes reading as one field, with the summary line that is the component's own answer
  // to "what range is this". Laid out at width:100%, not a pixel width — `.preview` is a 104px
  // border-box carrying 10px of padding and a 1px border, so 82px is all the content ever gets.
  "number-range-input": `<div style="display:flex;flex-direction:column;align-items:center;gap:5px;width:100%"><div style="display:flex;align-items:center;gap:4px;width:100%"><span style="flex:1;min-width:0;display:flex;align-items:center;justify-content:center;height:19px;border-radius:5px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font-size:9px;font-variant-numeric:tabular-nums">50</span><span style="flex:none;color:var(--muted);font-size:9px">–</span><span style="flex:1;min-width:0;display:flex;align-items:center;justify-content:center;height:19px;border-radius:5px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font-size:9px;font-variant-numeric:tabular-nums">500</span></div><span style="font-size:7.5px;line-height:1;color:var(--muted);font-variant-numeric:tabular-nums">50 to 500</span></div>`,
  "otp-input": `<div class="pv-otp"><span>4</span><span>2</span><span></span><span></span></div>`,
  "date-input": `<div class="pv-input pv-date"><span>03</span><i>/</i><span class="on">14</span><i>/</i><span>2026</span></div>`,
  // The lit preset above and the dates it resolves to below: the pair is the component. Only
  // the lit pill would read as a segmented control, and only the span as a date field.
  "date-range-preset": `<div style="display:flex;flex-direction:column;align-items:center;gap:6px;width:100%"><div style="display:flex;flex-wrap:wrap;justify-content:center;gap:3px"><span style="font-size:7.5px;line-height:1;padding:3.5px 5px;border-radius:4px;border:1px solid var(--line);background:var(--surface);color:var(--muted);white-space:nowrap">Today</span><span style="font-size:7.5px;line-height:1;padding:3.5px 5px;border-radius:4px;border:1px solid transparent;background:var(--accent);color:#fff;white-space:nowrap">7 days</span><span style="font-size:7.5px;line-height:1;padding:3.5px 5px;border-radius:4px;border:1px solid var(--line);background:var(--surface);color:var(--muted);white-space:nowrap">MTD</span></div><span style="font-size:9px;line-height:1;color:var(--ink);font-variant-numeric:tabular-nums">Sep 17 \u2013 23</span><span style="font-size:7px;line-height:1;color:var(--muted)">last7d</span></div>`,
  "weekly-hours": `<div style="display:flex;flex-direction:column;gap:4px;width:78px">${[
    ["Mon", "9\u201317", true],
    ["Fri", "9\u201317", true],
    ["Sat", "22\u20132", true],
    ["Sun", "Closed", false],
  ]
    .map(
      ([day, span, on]) =>
        `<span style="display:flex;align-items:center;gap:5px;font-size:9px;line-height:1.2;white-space:nowrap"><span style="position:relative;flex:none;width:12px;height:7px;border-radius:99px;background:${on ? "var(--accent)" : "var(--line)"}"><i style="position:absolute;top:1px;${on ? "right:1px" : "left:1px"};width:5px;height:5px;border-radius:99px;background:#fff"></i></span><span style="flex:none;width:20px;color:${on ? "var(--ink)" : "var(--muted)"}">${day}</span><span style="margin-left:auto;color:${on ? "var(--ink)" : "var(--muted)"};font-variant-numeric:tabular-nums">${span}</span></span>`
    )
    .join("")}</div>`,
  "time-input": `<div class="pv-input pv-date"><span>09</span><i>:</i><span class="on">30</span><span class="pv-ampm">AM</span></div>`,
  "tag-input": `<div class="pv-input" style="height:auto;min-height:30px;flex-wrap:wrap;gap:4px;padding:6px 7px"><span class="pv-tag">react</span><span class="pv-tag">ui</span><span style="color:var(--muted);font-size:11px">|</span></div>`,
  "copy-field": `<div class="pv-input"><span style="font:11px ui-monospace,monospace;color:var(--ink)">tok_1a2b</span><span style="margin-left:auto;color:var(--muted);display:inline-flex">${ICON.copy}</span></div>`,
  "segmented-control": `<div class="pv-seg"><span class="on">Day</span><span>Week</span></div>`,
  "step-indicator": `<div class="pv-steps"><span class="d on"></span><i></i><span class="d cur">2</span><i></i><span class="d">3</span></div>`,
  rating: `<div style="font-size:19px;letter-spacing:2px"><span style="color:var(--accent)">★★★★</span><span style="color:var(--line)">★</span></div>`,
  timeline: `<div class="pv-timeline"><span class="d on"></span><span class="b" style="width:46px"></span><span class="d"></span><span class="b" style="width:30px"></span><span class="d"></span><span class="b" style="width:40px"></span></div>`,
  "announcement-bar": `<div class="pv-annc"><span>New — try it →</span><span class="x">×</span></div>`,
  // The locate crosshair over the button that asks for it: the component is the permission
  // request, not the map it feeds.
  "geolocation-button": `<div style="display:flex;flex-direction:column;align-items:center;gap:7px;width:104px"><div style="position:relative;width:44px;height:44px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 14%,transparent)"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12h3"/><path d="M19 12h3"/><path d="M12 2v3"/><path d="M12 19v3"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/></svg></div><span style="display:inline-flex;align-items:center;padding:3px 8px;border-radius:999px;border:1px solid var(--accent);color:var(--muted);font-size:8px;white-space:nowrap">Use my location</span></div>`,
  "network-status": `<div class="pv-net"><span class="i"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 2l20 20"/><path d="M8.5 16.4a5 5 0 0 1 7 0"/><path d="M5 12.9a10 10 0 0 1 5.2-2.7"/><path d="M16 11.1a10 10 0 0 1 3 1.8"/><path d="M2 8.8a16 16 0 0 1 4.7-2.8"/><path d="M11 5a16 16 0 0 1 11 3.8"/><path d="M12 20h.01"/></svg></span><span>Offline</span><span class="r">Retry</span></div>`,
  "file-dropzone": `<div class="pv-empty">${ICON.upload}<span>Drop files</span></div>`,
  // The rename is the component, so the thumbnail shows it happening: a screenshot comes in called
  // `image.png`, like every other screenshot, and leaves under a name it can sit in a list with. The
  // keys above it say how it arrived, which is what tells this apart from file-dropzone at 82px.
  // Its own key caps rather than `.pv-kbd`, which is 24px tall and would not leave room for the
  // picture beside it. width:100%, not a pixel width — `.preview` is a 104px border-box carrying
  // 10px of padding and a 1px border, so 82px is all the content actually gets.
  "paste-area": `<div style="display:flex;flex-direction:column;gap:5px;width:100%;box-sizing:border-box"><div style="display:flex;align-items:center;justify-content:center;gap:4px;border:1px dashed var(--accent);border-radius:6px;padding:6px 4px;background:var(--surface);box-sizing:border-box"><span style="position:relative;display:inline-block;width:21px;height:16px;border-radius:2.5px;background:var(--bg);border:1px solid var(--line);overflow:hidden;flex:none"><span style="position:absolute;left:2px;bottom:-1px;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:8px solid var(--accent);opacity:.6"></span><span style="position:absolute;right:3px;top:2.5px;width:4px;height:4px;border-radius:50%;background:var(--accent);opacity:.5"></span></span>${["⌘", "V"]
    .map(
      (key) =>
        `<span style="display:inline-flex;align-items:center;height:15px;padding:0 4px;border-radius:3.5px;border:1px solid var(--line);border-bottom-width:2px;background:var(--bg);font:8.5px ui-monospace,monospace;color:var(--muted);flex:none">${key}</span>`
    )
    .join(
      ""
    )}</div><div style="display:flex;flex-direction:column;align-items:center;gap:1.5px"><span style="font:8px ui-monospace,monospace;color:var(--muted);text-decoration:line-through">image.png</span><span style="font:8px ui-monospace,monospace;color:var(--ink)">pasted-…-1.png</span></div></div>`,
  // Waveform either side of the microphone, then the state in words. The bars are what make it a
  // dictation control at thumbnail size rather than one more round icon button, and the label is
  // the component's own subject: it says "Listening" only while that is true.
  "speech-input": `<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;width:100%"><div style="display:flex;align-items:center;justify-content:center;gap:7px;width:100%"><span style="display:flex;align-items:center;gap:2px;height:26px">${[
    30, 62, 100, 48,
  ]
    .map(
      (h) =>
        `<span style="width:2px;height:${h}%;border-radius:1px;background:var(--accent);opacity:.45"></span>`
    )
    .join(
      ""
    )}</span><span style="display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:50%;flex:none;color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 16%,transparent)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 11v1a7 7 0 0 1-14 0v-1"/><path d="M12 19v3"/></svg></span><span style="display:flex;align-items:center;gap:2px;height:26px">${[
    48, 100, 62, 30,
  ]
    .map(
      (h) =>
        `<span style="width:2px;height:${h}%;border-radius:1px;background:var(--accent);opacity:.45"></span>`
    )
    .join(
      ""
    )}</span></div><span style="display:inline-flex;align-items:center;padding:3px 8px;border-radius:999px;border:1px solid var(--accent);color:var(--muted);font-size:8px;white-space:nowrap">Listening…</span></div>`,
  // The lit segments and the clock, which is what makes this a recorder at thumbnail size rather
  // than one more microphone button — speech-input is the waveform-and-"Listening" one directly
  // above. The meter is the component's own subject: a muted microphone is invisible everywhere
  // except here. Laid out at width:100% rather than 104px, because .preview is a 104px border-box
  // whose 10px padding and 1px border leave 82px of content and an absolute width loses 11px off
  // the right to overflow:hidden.
  "audio-recorder": `<div style="display:flex;flex-direction:column;align-items:center;gap:7px;width:100%;box-sizing:border-box"><div style="display:flex;align-items:center;gap:5px"><span class="pv-rec"></span><span style="font:11px ui-monospace,monospace;color:var(--ink);font-variant-numeric:tabular-nums">0:07</span></div><div style="display:flex;align-items:center;gap:4px;width:100%;box-sizing:border-box"><span style="flex:none;color:var(--accent);display:inline-flex"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 11v1a7 7 0 0 1-14 0v-1"/><path d="M12 19v3"/></svg></span><span style="display:flex;align-items:center;gap:2px;flex:1;min-width:0">${[
    1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0,
  ]
    .map(
      (on) =>
        `<span style="flex:1;height:9px;border-radius:1px;background:${on ? "var(--accent)" : "var(--line)"}"></span>`
    )
    .join("")}</span></div></div>`,
  // The three layers that make a scrubber a scrubber rather than a progress bar, which is the whole
  // distinction the thumbnail has to carry beside scroll-progress and ratio-bar: a played fill, a
  // *buffered* fill running ahead of it, and a grabbable thumb at the boundary. The two clock
  // readings underneath are what say this is a timeline and not a percentage.
  //
  // width:100%, not a pixel width — `.preview` is a 104px border-box carrying 10px of padding and a
  // 1px border, so 82px is all the content gets and a 104px child loses 11px to overflow:hidden.
  "media-scrubber": (() => {
    const fill = (width, background, extra = "") =>
      `<span style="position:absolute;left:0;top:0;bottom:0;width:${width};border-radius:99px;background:${background};${extra}"></span>`
    const track = `<span style="position:relative;display:block;width:100%;height:6px;border-radius:99px;overflow:hidden;background:var(--line)">${fill(
      "74%",
      "color-mix(in srgb,var(--accent) 28%,transparent)"
    )}${fill("41%", "var(--accent)")}</span>`
    // Sits on the boundary between played and buffered, which is where the thumb of a scrubber
    // mid-drag actually is. Outside the track's overflow:hidden so the ring is not clipped.
    const thumb = `<span style="position:absolute;left:41%;top:50%;width:11px;height:11px;margin:-5.5px 0 0 -5.5px;border-radius:99px;background:var(--accent);border:2px solid var(--bg);box-sizing:border-box"></span>`
    const time = (text, align) =>
      `<span style="font:10px ui-monospace,monospace;color:var(--muted);text-align:${align}">${text}</span>`
    return `<div style="display:flex;flex-direction:column;width:100%;box-sizing:border-box"><span style="position:relative;display:block;width:100%">${track}${thumb}</span><span style="display:flex;justify-content:space-between;margin-top:9px">${time(
      "1:12",
      "left"
    )}${time("3:04", "right")}</span></div>`
  })(),
  // A real, scannable version 2 code for the site itself, not a drawing of one — including the
  // white ground, because that is the component's own point: the quiet zone has to be light or
  // nothing will read it, and the card behind this is not.
  "qr-code": `<svg width="88" height="88" viewBox="0 0 33 33" shape-rendering="crispEdges" style="border-radius:3px" aria-hidden="true"><rect width="33" height="33" fill="#fff"/><path d="M4 4h7v1h-7zM12 4h2v1h-2zM15 4h1v1h-1zM17 4h2v1h-2zM22 4h7v1h-7zM4 5h1v1h-1zM10 5h1v1h-1zM12 5h2v1h-2zM15 5h3v1h-3zM20 5h1v1h-1zM22 5h1v1h-1zM28 5h1v1h-1zM4 6h1v1h-1zM6 6h3v1h-3zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h3v1h-3zM22 6h1v1h-1zM24 6h3v1h-3zM28 6h1v1h-1zM4 7h1v1h-1zM6 7h3v1h-3zM10 7h1v1h-1zM13 7h2v1h-2zM17 7h1v1h-1zM20 7h1v1h-1zM22 7h1v1h-1zM24 7h3v1h-3zM28 7h1v1h-1zM4 8h1v1h-1zM6 8h3v1h-3zM10 8h1v1h-1zM12 8h1v1h-1zM15 8h1v1h-1zM20 8h1v1h-1zM22 8h1v1h-1zM24 8h3v1h-3zM28 8h1v1h-1zM4 9h1v1h-1zM10 9h1v1h-1zM13 9h1v1h-1zM16 9h2v1h-2zM22 9h1v1h-1zM28 9h1v1h-1zM4 10h7v1h-7zM12 10h1v1h-1zM14 10h1v1h-1zM16 10h1v1h-1zM18 10h1v1h-1zM20 10h1v1h-1zM22 10h7v1h-7zM14 11h4v1h-4zM4 12h1v1h-1zM7 12h6v1h-6zM19 12h3v1h-3zM24 12h1v1h-1zM26 12h3v1h-3zM5 13h1v1h-1zM7 13h1v1h-1zM9 13h1v1h-1zM11 13h1v1h-1zM14 13h6v1h-6zM21 13h1v1h-1zM23 13h5v1h-5zM4 14h2v1h-2zM7 14h1v1h-1zM10 14h3v1h-3zM16 14h2v1h-2zM19 14h1v1h-1zM22 14h1v1h-1zM24 14h2v1h-2zM28 14h1v1h-1zM7 15h2v1h-2zM15 15h1v1h-1zM20 15h1v1h-1zM22 15h1v1h-1zM25 15h4v1h-4zM4 16h2v1h-2zM9 16h2v1h-2zM12 16h1v1h-1zM15 16h2v1h-2zM19 16h1v1h-1zM22 16h1v1h-1zM28 16h1v1h-1zM4 17h1v1h-1zM6 17h1v1h-1zM8 17h2v1h-2zM12 17h1v1h-1zM17 17h4v1h-4zM24 17h1v1h-1zM27 17h1v1h-1zM4 18h4v1h-4zM10 18h1v1h-1zM13 18h1v1h-1zM15 18h7v1h-7zM24 18h5v1h-5zM4 19h1v1h-1zM6 19h3v1h-3zM11 19h1v1h-1zM15 19h1v1h-1zM18 19h2v1h-2zM22 19h2v1h-2zM25 19h2v1h-2zM28 19h1v1h-1zM4 20h1v1h-1zM6 20h2v1h-2zM9 20h2v1h-2zM17 20h1v1h-1zM20 20h5v1h-5zM26 20h2v1h-2zM12 21h1v1h-1zM14 21h3v1h-3zM20 21h1v1h-1zM24 21h1v1h-1zM26 21h2v1h-2zM4 22h7v1h-7zM12 22h1v1h-1zM14 22h2v1h-2zM17 22h1v1h-1zM20 22h1v1h-1zM22 22h1v1h-1zM24 22h1v1h-1zM28 22h1v1h-1zM4 23h1v1h-1zM10 23h1v1h-1zM12 23h1v1h-1zM14 23h1v1h-1zM16 23h2v1h-2zM20 23h1v1h-1zM24 23h1v1h-1zM27 23h1v1h-1zM4 24h1v1h-1zM6 24h3v1h-3zM10 24h1v1h-1zM12 24h3v1h-3zM16 24h1v1h-1zM18 24h7v1h-7zM27 24h2v1h-2zM4 25h1v1h-1zM6 25h3v1h-3zM10 25h1v1h-1zM12 25h1v1h-1zM20 25h3v1h-3zM27 25h2v1h-2zM4 26h1v1h-1zM6 26h3v1h-3zM10 26h1v1h-1zM14 26h1v1h-1zM16 26h2v1h-2zM21 26h1v1h-1zM24 26h5v1h-5zM4 27h1v1h-1zM10 27h1v1h-1zM13 27h2v1h-2zM23 27h2v1h-2zM26 27h3v1h-3zM4 28h7v1h-7zM12 28h3v1h-3zM16 28h3v1h-3zM20 28h3v1h-3zM25 28h1v1h-1zM28 28h1v1h-1z" fill="#000"/></svg>`,
  // Bars, not a grid: the one thumbnail that has to be told apart from qr-code's at a glance, so
  // it carries the three dropped guard pairs and the printed digits that only a retail symbol has.
  // Black on white in both themes, like qr-code's, because that is what the component draws.
  barcode: `<svg width="100%" viewBox="0 0 82 58" shape-rendering="crispEdges" style="border-radius:3px" aria-hidden="true"><rect width="82" height="58" fill="#fff"/><path d="M9 6h2v34h-2zM12 6h1v34h-1zM15 6h3v34h-3zM19 6h1v34h-1zM21 6h2v34h-2zM25 6h1v34h-1zM27 6h3v34h-3zM31 6h1v34h-1zM34 6h2v34h-2zM37 6h1v34h-1zM45 6h1v34h-1zM47 6h3v34h-3zM51 6h1v34h-1zM54 6h2v34h-2zM57 6h1v34h-1zM59 6h3v34h-3zM64 6h1v34h-1zM66 6h2v34h-2zM69 6h1v34h-1zM72 6h2v34h-2zM4 6h1v39h-1zM6 6h1v39h-1zM40 6h1v39h-1zM42 6h1v39h-1zM76 6h1v39h-1zM78 6h1v39h-1z" fill="#000"/><text x="0" y="54" font-size="7.5" font-family="ui-monospace,monospace" fill="#000">4</text><text x="9" y="54" textLength="29" lengthAdjust="spacing" font-size="7.5" font-family="ui-monospace,monospace" fill="#000">006381</text><text x="45" y="54" textLength="29" lengthAdjust="spacing" font-size="7.5" font-family="ui-monospace,monospace" fill="#000">333931</text></svg>`,
  "progress-ring": `<svg width="54" height="54" viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="none" stroke="var(--line)" stroke-width="4"/><circle cx="20" cy="20" r="16" fill="none" stroke="var(--accent)" stroke-width="4" stroke-linecap="round" stroke-dasharray="72 101" transform="rotate(-90 20 20)"/><text x="20" y="24" text-anchor="middle" font-size="11" fill="var(--ink)" font-weight="600">72%</text></svg>`,
  "pricing-card": `<div class="pv-card" style="width:96px;padding:9px 10px;border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)"><div style="font-size:11px;font-weight:600;color:var(--ink)">Pro</div><div style="display:flex;align-items:baseline;gap:2px;margin-top:1px"><span class="pv-big" style="font-size:15px">$29</span><span class="pv-muted">/mo</span></div><div style="display:flex;flex-direction:column;gap:3px;margin-top:7px"><span style="display:flex;align-items:center;gap:4px;font-size:10px;color:var(--ink)"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>Unlimited</span><span style="display:flex;align-items:center;gap:4px;font-size:10px;color:var(--ink)"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>Analytics</span></div></div>`,
  "feature-card": `<div class="pv-card" style="width:96px;padding:11px"><span style="display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:7px;background:color-mix(in srgb,var(--accent) 15%,transparent);color:var(--accent)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg></span><div style="font-size:11px;font-weight:600;color:var(--ink);margin-top:7px">Fast</div><div style="font-size:10px;color:var(--muted);margin-top:2px;line-height:1.3">Ships in milliseconds</div></div>`,
  "time-ago": `<span style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted)"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>3 minutes ago</span>`,
  gauge: `<div style="position:relative;width:70px;height:42px"><svg width="70" height="42" viewBox="0 0 70 40"><path d="M6 34 A29 29 0 0 1 64 34" fill="none" stroke="var(--line)" stroke-width="8" stroke-linecap="round"/><path d="M6 34 A29 29 0 0 1 64 34" fill="none" stroke="var(--accent)" stroke-width="8" stroke-linecap="round" stroke-dasharray="91.1" stroke-dashoffset="27"/></svg><span style="position:absolute;left:0;right:0;bottom:1px;text-align:center;font-size:13px;font-weight:600;color:var(--ink)">72</span></div>`,
  "multi-select": `<div class="pv-input" style="height:auto;min-height:30px;flex-wrap:wrap;gap:4px;padding:6px 7px"><span class="pv-tag">design ×</span><span class="pv-tag">eng ×</span><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-left:auto" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></div>`,
  // Pills sitting *above* rows rather than inside a field: what separates this from multi-select
  // and tag-input, whose thumbnails are bordered inputs with chips in them. Kept to two short
  // pills so the row wraps within the 82px the .preview box actually gives its content.
  // The one card in this grid that is a picture of a whole screen rather than of a control: the page
  // behind is dimmed, one row is lit with a ring, and the little card points at it. That is the
  // component — not the card on its own, which would read as a popover.
  //
  // The wash is --ink rather than the black the component itself uses, and that is deliberate. A
  // scrim has to darken in both themes, which is why the component hardcodes black; but at 82px on a
  // near-black page a black wash makes the whole screen vanish into the background (measured: the
  // panel border and the rows behind it both disappear), and the thumbnail then shows a card and
  // nothing for it to be dimming. What has to survive here is the figure and the ground — one thing
  // lit, everything around it muted — and --ink keeps that in both themes.
  "product-tour": `<div style="position:relative;width:100%;height:80px;border-radius:6px;overflow:hidden;background:var(--surface);border:1px solid var(--line)"><div style="position:absolute;inset:0;padding:6px;display:flex;flex-direction:column;gap:4px">${[
    30, 62, 48, 70, 40,
  ]
    .map(
      (w) =>
        `<span style="height:4px;border-radius:2px;background:var(--line);width:${w}%"></span>`
    )
    .join(
      ""
    )}</div><div style="position:absolute;inset:0;background:color-mix(in srgb,var(--ink) 46%,transparent)"></div><div style="position:absolute;left:5px;top:5px;width:32px;height:6px;border-radius:2px;background:var(--bg);box-shadow:0 0 0 1.5px var(--accent)"></div><span style="position:absolute;left:14px;top:14px;width:5px;height:5px;background:var(--bg);border-left:1px solid var(--line);border-top:1px solid var(--line);transform:rotate(45deg)"></span><div style="position:absolute;left:8px;top:16px;right:8px;border:1px solid var(--line);border-radius:4px;background:var(--bg);padding:5px 5px 4px;display:flex;flex-direction:column;gap:3px"><span style="height:3px;border-radius:2px;background:var(--ink);opacity:.75;width:54%"></span><span style="height:2px;border-radius:2px;background:var(--line);width:88%"></span><div style="display:flex;align-items:center;gap:4px;margin-top:1px"><span style="font-size:6px;color:var(--muted)">2 of 4</span><span style="margin-left:auto;font-size:6px;color:#fff;background:var(--accent);border-radius:3px;padding:1px 4px">Next</span></div></div></div>`,
  "filter-chips": `<div style="display:flex;flex-direction:column;gap:4px;width:100%"><div style="display:flex;flex-wrap:wrap;gap:3px"><span style="display:inline-flex;align-items:center;gap:3px;height:13px;padding:0 3px 0 5px;border:1px solid var(--line);border-radius:999px;background:var(--bg);font-size:7px;color:var(--ink);white-space:nowrap"><span style="color:var(--muted)">Status:</span>Open<span style="color:var(--muted);font-size:9px;line-height:1">×</span></span><span style="display:inline-flex;align-items:center;gap:3px;height:13px;padding:0 3px 0 5px;border:1px solid var(--line);border-radius:999px;background:var(--bg);font-size:7px;color:var(--ink);white-space:nowrap"><span style="color:var(--muted)">Owner:</span>Amy<span style="color:var(--muted);font-size:9px;line-height:1">×</span></span></div><span style="font-size:7px;color:var(--muted);text-decoration:underline;text-underline-offset:2px">Clear all</span><div style="display:flex;flex-direction:column;gap:3px;margin-top:1px;opacity:.55"><span style="height:3px;border-radius:2px;background:var(--line);width:100%"></span><span style="height:3px;border-radius:2px;background:var(--line);width:84%"></span><span style="height:3px;border-radius:2px;background:var(--line);width:68%"></span></div></div>`,
  "mention-input": `<div style="display:flex;flex-direction:column;gap:5px;width:100px"><div style="display:flex;flex-direction:column;gap:5px;border:1px solid var(--line);border-radius:7px;background:var(--surface);padding:8px 9px"><span style="height:4px;width:100%;border-radius:2px;background:var(--muted);opacity:.45"></span><span style="display:flex;align-items:center;gap:3px"><span style="height:4px;width:24px;border-radius:2px;background:var(--muted);opacity:.45"></span><span style="font-size:11px;line-height:1;font-weight:600;color:var(--accent)">@a</span><span style="width:1px;height:9px;background:var(--accent)"></span></span></div><div style="align-self:flex-start;margin-left:33px;display:flex;flex-direction:column;gap:2px;border:1px solid var(--line);border-radius:6px;background:var(--surface);padding:3px;min-width:58px"><span style="display:flex;align-items:center;gap:4px;padding:2px 4px;border-radius:4px;background:color-mix(in srgb,var(--accent) 16%,transparent)"><span style="width:11px;height:11px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:7px;font-weight:700;color:#fff;background:var(--accent)">A</span><span style="height:3px;width:22px;border-radius:2px;background:var(--ink);opacity:.55"></span></span><span style="display:flex;align-items:center;gap:4px;padding:2px 4px"><span style="width:11px;height:11px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:7px;font-weight:700;color:#fff;background:#2bb673">G</span><span style="height:3px;width:16px;border-radius:2px;background:var(--muted);opacity:.45"></span></span></div></div>`,
  countdown: `<div style="display:flex;align-items:center;gap:5px;font-variant-numeric:tabular-nums">${["02", "14", "33"].map((n, i) => `${i ? `<span style="color:var(--muted);font-size:15px">:</span>` : ""}<span style="display:flex;flex-direction:column;align-items:center;min-width:24px;border:1px solid var(--line);border-radius:6px;padding:4px 3px;line-height:1"><span style="font-size:15px;font-weight:600;color:var(--ink)">${n}</span><span style="margin-top:3px;font-size:8px;font-weight:500;letter-spacing:.5px;text-transform:uppercase;color:var(--muted)">${["hrs", "min", "sec"][i]}</span></span>`).join("")}</div>`,
  "inline-edit": `<div class="pv-input"><span style="font-size:12.5px;color:var(--ink)">Project name</span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-left:auto;display:inline-flex" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></div>`,
  "autosize-textarea": `<div style="display:flex;flex-direction:column;gap:5px;width:96px;border:1px solid var(--line);border-radius:7px;padding:8px 9px"><span style="height:4px;width:100%;border-radius:2px;background:var(--muted);opacity:.5"></span><span style="height:4px;width:84%;border-radius:2px;background:var(--muted);opacity:.5"></span><span style="display:flex;align-items:center;gap:3px"><span style="height:4px;width:38px;border-radius:2px;background:var(--muted);opacity:.5"></span><span style="width:1px;height:9px;background:var(--accent)"></span></span><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="align-self:flex-end;margin-top:1px" aria-hidden="true"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg></div>`,
  "char-counter": `<div style="display:flex;flex-direction:column;gap:5px;width:96px"><div style="display:flex;flex-direction:column;gap:5px;border:1px solid var(--line);border-radius:7px;padding:8px 9px;background:var(--surface)"><span style="height:4px;width:100%;border-radius:2px;background:var(--muted);opacity:.45"></span><span style="display:flex;align-items:center;gap:3px"><span style="height:4px;width:40px;border-radius:2px;background:var(--muted);opacity:.45"></span><span style="font-size:11px;line-height:1">👍🏽</span><span style="width:1px;height:9px;background:var(--accent)"></span></span></div><span class="pv-danger" style="align-self:flex-end;font-size:11px;font-weight:600;font-variant-numeric:tabular-nums">−4</span></div>`,
  "currency-input": `<div class="pv-input" style="width:96px"><span style="font-size:13px;color:var(--ink);font-variant-numeric:tabular-nums">$1,234.50</span><span style="width:1px;height:13px;background:var(--accent);margin-left:1px"></span></div>`,
  "duration-input": `<div style="display:flex;flex-direction:column;gap:6px;width:96px"><span class="pv-input" style="height:27px"><span style="font-size:12.5px;color:var(--ink);font-variant-numeric:tabular-nums">1h 30m</span><span style="width:1px;height:13px;background:var(--accent);margin-left:1px"></span></span><span style="font-size:9px;color:var(--muted)">1 hour 30 minutes</span></div>`,
  "color-picker": `<div style="display:flex;flex-direction:column;gap:7px;width:96px"><span style="display:flex;align-items:center;gap:6px"><span style="width:18px;height:18px;border-radius:5px;background:var(--accent);border:1px solid var(--line)"></span><span style="font:11px ui-monospace,monospace;color:var(--ink)">#3b82f6</span></span>${[
    { g: "linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)", at: 58 },
    { g: "linear-gradient(to right,#808080,var(--accent))", at: 78 },
    { g: "linear-gradient(to right,#000,var(--accent),#fff)", at: 52 },
  ]
    .map(
      (b) =>
        `<span style="position:relative;display:block;height:6px;border-radius:99px;background:${b.g}"><span style="position:absolute;top:50%;left:${b.at}%;width:7px;height:7px;margin:-3.5px 0 0 -3.5px;border-radius:99px;background:#fff;border:1px solid rgba(0,0,0,.35)"></span></span>`
    )
    .join("")}</div>`,
  "bulk-action-bar": `<div style="display:flex;flex-direction:column;gap:7px;align-items:flex-start;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:8px 9px;box-shadow:0 3px 10px rgba(0,0,0,.10)"><span style="display:flex;align-items:center;gap:5px"><span style="display:inline-flex;align-items:center;justify-content:center;min-width:15px;height:15px;padding:0 4px;border-radius:5px;background:var(--accent);color:#fff;font-size:9px;font-weight:700">3</span><span style="font-size:10px;color:var(--ink)">selected</span></span><span style="display:flex;gap:4px"><span class="pv-btn pv-danger" style="height:17px;padding:0 6px;border-radius:5px;font-size:9px">Delete</span><span style="display:inline-flex;align-items:center;height:17px;padding:0 6px;font-size:9px;color:var(--muted)">Clear</span></span></div>`,
  "save-status": `<div style="display:flex;flex-direction:column;gap:7px;align-items:flex-start"><span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--muted)"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>Saving…</span><span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--muted)"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg><span style="color:var(--ink)">Saved</span> 2 min ago</span></div>`,
  "floating-label-input":`<div style="position:relative;width:96px"><div class="pv-input" style="border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)"><span style="font-size:12.5px;color:var(--ink)">jane@acme.co</span><span style="width:1px;height:13px;background:var(--accent);margin-left:1px"></span></div><span style="position:absolute;top:-6px;left:8px;padding:0 4px;background:var(--bg);font-size:9px;font-weight:500;color:var(--accent)">Email</span></div>`,
  "form-error-summary": `<div class="pv-danger" style="width:96px;border:1px solid;border-radius:8px;padding:7px 8px;display:flex;flex-direction:column;gap:5px"><span style="display:flex;align-items:center;gap:4px;font-size:9.5px;font-weight:600"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>2 problems</span><span style="display:flex;flex-direction:column;gap:3px;padding-left:5px;font-size:9px;text-decoration:underline;text-underline-offset:2px"><span>Enter your email</span><span>Choose a password</span></span></div>`,
  "keyboard-shortcuts": `<div style="display:flex;flex-direction:column;gap:5px;width:96px;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:8px 9px;box-shadow:0 3px 10px rgba(0,0,0,.10)"><span style="display:flex;align-items:center;justify-content:space-between;gap:6px;border-bottom:1px solid var(--line);padding-bottom:4px"><span style="font-size:9.5px;font-weight:600;color:var(--ink)">Shortcuts</span><span style="font-size:10px;color:var(--muted);line-height:1">×</span></span><span style="display:flex;align-items:center;justify-content:space-between;gap:6px"><span style="font-size:9px;color:var(--muted)">Search</span><span style="display:flex;gap:2px"><span class="pv-kbd" style="height:15px;padding:0 4px;font-size:9px;border-radius:4px">⌘</span><span class="pv-kbd" style="height:15px;padding:0 4px;font-size:9px;border-radius:4px">K</span></span></span><span style="display:flex;align-items:center;justify-content:space-between;gap:6px"><span style="font-size:9px;color:var(--muted)">New issue</span><span style="display:flex;gap:2px"><span class="pv-kbd" style="height:15px;padding:0 4px;font-size:9px;border-radius:4px">C</span></span></span></div>`,
  // A field mid-recording: the accent border and the live dot are the state, which is what
  // separates this from kbd (bare caps) and keyboard-shortcuts (a sheet listing them).
  "shortcut-recorder": `<div style="display:flex;flex-direction:column;align-items:center;gap:5px;width:100%;box-sizing:border-box"><span style="display:flex;align-items:center;justify-content:center;gap:3px;width:100%;box-sizing:border-box;border:1px solid var(--accent);border-radius:7px;padding:5px 3px;background:var(--surface)"><span class="pv-kbd" style="height:16px;padding:0 3.5px;font-size:9px;border-radius:4px;border-bottom-width:1px">⌘</span><span class="pv-kbd" style="height:16px;padding:0 3.5px;font-size:9px;border-radius:4px;border-bottom-width:1px">⇧</span><span class="pv-kbd" style="height:16px;padding:0 3.5px;font-size:9px;border-radius:4px;border-bottom-width:1px">K</span></span><span style="display:flex;align-items:center;gap:3px;font-size:8px;color:var(--muted)"><span style="width:4px;height:4px;border-radius:50%;background:var(--accent);flex:none"></span>Press keys…</span></div>`,
  "type-to-confirm": `<div style="display:flex;flex-direction:column;gap:5px;width:96px"><span style="font-size:9px;color:var(--muted)">Type <span style="color:var(--ink);font-weight:600;font-family:ui-monospace,monospace">acme-prod</span></span><div class="pv-input" style="height:22px;padding:0 7px;gap:1px;border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)"><span style="font-size:10px;color:var(--ink);font-family:ui-monospace,monospace">acme-pro</span><span style="width:1px;height:11px;background:var(--accent)"></span></div><span class="pv-btn pv-danger" style="height:19px;padding:0 8px;border-radius:6px;font-size:9.5px;justify-content:center;width:100%;box-sizing:border-box;opacity:.45">Delete</span></div>`,
  "bento-grid": `<div style="display:grid;grid-template-columns:repeat(3,1fr);grid-auto-rows:19px;gap:4px;width:96px"><span style="grid-column:span 2;grid-row:span 2;border:1px solid var(--accent);border-radius:5px;background:color-mix(in srgb,var(--accent) 14%,transparent)"></span><span style="border:1px solid var(--line);border-radius:5px"></span><span style="border:1px solid var(--line);border-radius:5px"></span><span style="grid-column:span 3;border:1px solid var(--line);border-radius:5px"></span></div>`,
  "upload-list": `<div style="display:flex;flex-direction:column;gap:7px;width:96px;border:1px solid var(--line);border-radius:8px;padding:8px 9px"><span style="display:flex;flex-direction:column;gap:4px"><span style="display:flex;align-items:center;gap:5px"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg><span style="font-size:9px;color:var(--ink)">logo.png</span><span style="margin-left:auto;font-size:8.5px;color:var(--muted)">62%</span></span><span style="display:block;height:3px;border-radius:2px;background:var(--line)"><span style="display:block;width:62%;height:100%;border-radius:2px;background:var(--accent)"></span></span></span><span style="display:flex;align-items:center;gap:5px"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg><span style="font-size:9px;color:var(--ink)">data.csv</span><span style="margin-left:auto;font-size:10px;color:var(--muted);line-height:1">×</span></span></div>`,
  "tree-view": `<div style="display:flex;flex-direction:column;gap:2px;width:96px">${[
    { depth: 0, open: true, label: "src" },
    { depth: 1, open: false, label: "app" },
    { depth: 1, file: true, label: "index.ts", on: true },
    { depth: 0, open: false, label: "public" },
  ]
    .map(
      (r) =>
        `<span style="display:flex;align-items:center;gap:4px;padding:2px 4px;padding-left:${4 + r.depth * 10}px;border-radius:4px;${r.on ? "background:color-mix(in srgb,var(--accent) 16%,transparent)" : ""}">${
          r.file
            ? `<span style="width:8px"></span><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>`
            : `<svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${r.open ? ` style="transform:rotate(90deg)"` : ""}><path d="m9 18 6-6-6-6"/></svg><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`
        }<span style="font-size:9px;color:var(--ink)">${r.label}</span></span>`
    )
    .join("")}</div>`,
  // The editing counterpart of json-viewer's card, and it has to read as the opposite at a
  // glance: a field rather than a tree. The border carries the invalid state, the trailing
  // comma is the error every hand-edited document has, and the caret is what says this one
  // can be typed in.
  "json-input": `<div class="pv-jsonin"><div class="pv-jsonin-f"><span><b>{</b></span><span style="padding-left:6px"><i>"a"</i><b>:</b> <em>1</em><u>,</u></span><span><b>}</b><span class="pv-jsonin-car"></span></span></div><span class="pv-jsonin-e">line 3, col 1</span></div>`,
  // Leaf rows are padded by the indent plus the width of the arrow they do not have, so
  // the keys line up under the container that holds them.
  "json-viewer": `<div class="pv-json">${[
    { pad: 0, chevron: "open", tail: `{<em>3 keys</em>` },
    { pad: 19, tail: `<b>id</b>:<i class="pv-json-n">42</i>` },
    { pad: 19, tail: `<b>name</b>:<i class="pv-json-s">"acme"</i>` },
    { pad: 9, chevron: "closed", tail: `<b>tags</b>:[ … ]` },
  ]
    .map(
      (r) =>
        `<span style="padding-left:${r.pad}px">${
          r.chevron
            ? `<svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${r.chevron === "open" ? ` style="transform:rotate(90deg)"` : ""}><path d="m9 18 6-6-6-6"/></svg>`
            : ""
        }${r.tail}</span>`
    )
    .join("")}</div>`,
  // The same scene twice — plain on the left, tinted on the right — split by the divider and
  // its knob. Drawing one picture and clipping a tinted copy of it over the other half is the
  // component's own trick, and it is what keeps the card from reading as one more image
  // placeholder: the thumbnail has to show a comparison, not a photo.
  // A year of months with one picked and "now" tinted, under the year and its arrows — the two
  // things that tell this apart from a day calendar at thumbnail size.
  "month-picker": `<div style="display:flex;flex-direction:column;gap:5px;width:96px"><div style="display:flex;align-items:center;gap:4px;font-size:9px;line-height:1;color:var(--muted)"><span>\u2039</span><span style="flex:1;text-align:center;color:var(--ink);font-weight:600;font-variant-numeric:tabular-nums">2026</span><span>\u203a</span></div><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:3px">${MONTH_CELLS.map(
    (m, i) =>
      `<span style="display:flex;align-items:center;justify-content:center;height:13px;border-radius:3px;font-size:8px;line-height:1;${
        i === 7
          ? "background:var(--accent);color:var(--bg);font-weight:600"
          : i === 4
            ? "background:color-mix(in srgb,var(--accent) 22%,transparent);color:var(--ink)"
            : "color:var(--muted)"
      }">${m}</span>`
  ).join("")}</div></div>`,
  // Weeks are numbered rather than named, so the thumbnail has to say which calendar unit this is
  // some other way than month-picker's "Aug" does. The mono value line under the grid is the thing
  // that does it: "2026-W07" is the whole point of the component and belongs to nothing else in the
  // catalogue. Six across and four deep so it reads as a year of weeks and not a year of months.
  //
  // width:100%, not a pixel width — `.preview` is a 104px border-box carrying 10px of padding and a
  // 1px border, so 82px is all its content can have.
  "week-picker": `<div style="display:flex;flex-direction:column;align-items:stretch;gap:4px;width:100%;box-sizing:border-box"><div style="display:grid;grid-template-columns:repeat(6,1fr);gap:2px">${Array.from(
    { length: 24 },
    (_, i) =>
      `<span style="display:flex;align-items:center;justify-content:center;height:11px;border-radius:2px;font-size:7px;line-height:1;font-variant-numeric:tabular-nums;${
        i === 6
          ? "background:var(--accent);color:var(--bg);font-weight:600"
          : i === 10
            ? "background:color-mix(in srgb,var(--accent) 22%,transparent);color:var(--ink)"
            : "color:var(--muted)"
      }">${i + 1}</span>`
  ).join(
    ""
  )}</div><span style="font:7px ui-monospace,monospace;color:var(--muted);text-align:center;white-space:nowrap">2026-W07</span></div>`,
  "country-select": `<div style="display:flex;flex-direction:column;gap:5px;width:96px"><div class="pv-input" style="width:96px;box-sizing:border-box;height:24px;padding:0 7px;gap:5px"><span style="color:var(--muted);display:inline-flex">${ICON.search}</span><span style="font-size:11px;color:var(--ink)">jap</span></div><div style="display:flex;flex-direction:column;gap:2px"><span style="display:flex;align-items:center;gap:4px;font-size:9px;line-height:1.2;padding:2px 4px;border-radius:3px;background:color-mix(in srgb,var(--accent) 18%,transparent)"><span style="color:var(--ink)">Japan</span><span style="margin-left:auto;color:var(--muted);font-variant-numeric:tabular-nums">JP</span></span><span style="display:flex;align-items:center;gap:4px;font-size:9px;line-height:1.2;padding:2px 4px;border-radius:3px;"><span style="color:var(--ink)">Jamaica</span><span style="margin-left:auto;color:var(--muted);font-variant-numeric:tabular-nums">JM</span></span><span style="display:flex;align-items:center;gap:4px;font-size:9px;line-height:1.2;padding:2px 4px;border-radius:3px;"><span style="color:var(--ink)">Jordan</span><span style="margin-left:auto;color:var(--muted);font-variant-numeric:tabular-nums">JO</span></span></div></div>`,
  "currency-select": `<div style="display:flex;flex-direction:column;gap:5px;width:96px"><div class="pv-input" style="width:96px;box-sizing:border-box;height:24px;padding:0 7px;gap:5px"><span style="font-size:11px;color:var(--muted)">$</span><span style="font-size:11px;color:var(--ink)">US Dollar</span><span style="margin-left:auto;font-size:9px;color:var(--muted);font-variant-numeric:tabular-nums">USD</span></div><div style="display:flex;flex-direction:column;gap:2px"><span style="display:flex;align-items:center;gap:4px;font-size:9px;line-height:1.2;padding:2px 3px;border-radius:3px;background:color-mix(in srgb,var(--accent) 18%,transparent)"><span style="width:9px;color:var(--muted);text-align:center">&euro;</span><span style="color:var(--ink)">Euro</span><span style="margin-left:auto;color:var(--muted);font-variant-numeric:tabular-nums">EUR</span></span><span style="display:flex;align-items:center;gap:4px;font-size:9px;line-height:1.2;padding:2px 3px;border-radius:3px;"><span style="width:9px;color:var(--muted);text-align:center">&yen;</span><span style="color:var(--ink)">Japanese Yen</span><span style="margin-left:auto;color:var(--muted);font-variant-numeric:tabular-nums">JPY</span></span><span style="display:flex;align-items:center;gap:4px;font-size:9px;line-height:1.2;padding:2px 3px;border-radius:3px;"><span style="width:9px;color:var(--muted);text-align:center">&pound;</span><span style="color:var(--ink)">British Pound</span><span style="margin-left:auto;color:var(--muted);font-variant-numeric:tabular-nums">GBP</span></span></div></div>`,
  "language-select": `<div style="display:flex;flex-direction:column;gap:5px;width:96px"><div class="pv-input" style="width:96px;box-sizing:border-box;height:24px;padding:0 7px;gap:4px"><span style="font-size:11px;color:var(--ink)">&#26085;&#26412;&#35486;</span><span style="margin-left:auto;font-size:9px;color:var(--muted);font-family:ui-monospace,monospace">ja</span><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></div><div style="display:flex;flex-direction:column;gap:2px"><span style="display:flex;align-items:center;gap:4px;font-size:9px;line-height:1.2;padding:2px 3px;border-radius:3px;background:color-mix(in srgb,var(--accent) 18%,transparent)"><span style="color:var(--ink)">Deutsch</span><span style="margin-left:auto;color:var(--muted);font-family:ui-monospace,monospace">de</span></span><span style="display:flex;align-items:center;gap:4px;font-size:9px;line-height:1.2;padding:2px 3px;border-radius:3px;"><span style="color:var(--ink)" dir="rtl">&#1575;&#1604;&#1593;&#1585;&#1576;&#1610;&#1577;</span><span style="margin-left:auto;color:var(--muted);font-family:ui-monospace,monospace">ar</span></span><span style="display:flex;align-items:center;gap:4px;font-size:9px;line-height:1.2;padding:2px 3px;border-radius:3px;"><span style="color:var(--ink)">&#54620;&#44397;&#50612;</span><span style="margin-left:auto;color:var(--muted);font-family:ui-monospace,monospace">ko</span></span></div></div>`,
  "phone-input": `<div style="display:flex;flex-direction:column;gap:4px;width:104px"><div class="pv-input" style="width:104px;box-sizing:border-box;height:22px;padding:0 6px;gap:3px"><span style="font-size:10px;color:var(--ink)">Japan</span><span style="margin-left:auto;display:inline-flex"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span></div><div class="pv-input" style="width:104px;box-sizing:border-box;height:22px;padding:0 6px;gap:3px;border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)"><span style="font-size:9px;color:var(--muted);font-variant-numeric:tabular-nums">+81</span><span style="font-size:9px;color:var(--ink);font-variant-numeric:tabular-nums">901 234 5678</span></div><span style="font-size:8px;color:var(--muted);font-family:ui-monospace,monospace">+819012345678</span></div>`,
  "recovery-codes": `<div style="display:flex;flex-direction:column;gap:5px;width:104px"><div class="pv-rc"><span>7f2a-91c4</span><span>b3e8-45da</span><span class="u">c1d9-77ab</span><span>e604-2b3f</span></div><div style="display:flex;align-items:center;gap:4px"><span style="font-size:8px;color:var(--muted)">3 of 4 unused</span><span style="margin-left:auto;color:var(--muted);display:inline-flex"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8" rx="1"/></svg></span></div></div>`,
  "idle-timeout": `<div class="pv-idle"><div class="h"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><b>Still there?</b></div><span class="t">1:59</span><div class="f"><span class="out">Sign out</span><span class="stay">Stay</span></div></div>`,
  "unsaved-changes-guard": `<div class="pv-leave"><div class="h"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.6 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.6a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg><b>Leave without saving?</b></div><span class="b">Your changes will be lost.</span><div class="f"><span class="keep">Keep</span><span class="go">Discard</span></div></div>`,
  // The notice sitting on top of the field it refills, which is the whole shape of this component
  // and what separates it from unsaved-changes-guard's dialog above: that one interrupts a
  // departure, this one is already waiting when you come back. Shown with the two answers stacked
  // under the message, because that is how the real notice wraps at this width.
  //
  // width:100%, not a pixel width — `.preview` is a 104px border-box carrying 10px of padding and a
  // 1px border, so 82px is all the content actually gets, and a 104px child loses its right edge to
  // `overflow:hidden`. Measured at 0 overflow after the build.
  "draft-restore": `<div style="display:flex;flex-direction:column;gap:4px;width:100%;box-sizing:border-box"><div style="display:flex;flex-direction:column;gap:3px;width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:6px;background:var(--surface);padding:4px 5px"><span style="display:flex;align-items:center;gap:3px"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg><span style="font-size:7.5px;line-height:1;color:var(--ink);white-space:nowrap">Unsent draft</span></span><span style="display:flex;align-items:center;gap:5px"><span style="font-size:7.5px;line-height:1;color:var(--accent);text-decoration:underline;text-underline-offset:1px;white-space:nowrap">Restore</span><span style="font-size:7.5px;line-height:1;color:var(--muted);white-space:nowrap">Discard</span></span></div><div style="display:flex;flex-direction:column;gap:3px;width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:6px;background:var(--bg);padding:5px">${[
    100, 86, 58,
  ]
    .map(
      (w) =>
        `<span style="height:3px;width:${w}%;border-radius:2px;background:color-mix(in srgb,var(--muted) 30%,transparent)"></span>`
    )
    .join("")}</div></div>`,
  // A table with a negative number in it and the control that puts it in a file — the two halves
  // this component joins, and the negative is the cell a naive writer turns into text. Header plus
  // 3 rows of 12px + 6 gap + 19px button = 73px, inside the 84px the preview box leaves.
  "csv-export-button": (() => {
    const cell = (text, align, tone) =>
      `<span style="padding:0 5px;font-size:8px;line-height:12px;color:var(--${tone});text-align:${align};white-space:nowrap;overflow:hidden">${text}</span>`
    const row = (a, b, opts = {}) =>
      `<span style="display:grid;grid-template-columns:1fr auto${opts.last ? "" : ";border-bottom:1px solid var(--line)"}${opts.head ? ";background:var(--line)" : ""}">${cell(a, "left", opts.head ? "muted" : "ink")}${cell(b, "right", opts.head ? "muted" : "ink")}</span>`
    const icon = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>`
    return `<div style="display:flex;flex-direction:column;gap:6px;width:104px"><div style="display:flex;flex-direction:column;border:1px solid var(--line);border-radius:6px;overflow:hidden;background:var(--surface)">${row("name", "amount", { head: true })}${row("Ada", "1,240")}${row("Lin", "-320")}${row("Ravi", "980", { last: true })}</div><span class="pv-btn" style="height:19px;padding:0 8px;border-radius:6px;font-size:9.5px;gap:4px;justify-content:center">${icon} Export CSV</span></div>`
  })(),
  "password-generator": `<div style="display:flex;flex-direction:column;gap:5px;width:104px"><div class="pv-input" style="width:104px;box-sizing:border-box;height:22px;padding:0 6px;gap:4px"><span style="font:10px ui-monospace,monospace;color:var(--ink)">q7#Kp2vR</span><span style="margin-left:auto;color:var(--muted);display:inline-flex"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg></span></div><div style="display:flex;align-items:center;height:8px"><span style="height:3px;width:60px;border-radius:2px;background:var(--accent)"></span><span style="width:8px;height:8px;border-radius:50%;background:var(--accent);margin-left:-3px"></span><span style="height:3px;flex:1;border-radius:2px;background:var(--line);margin-left:-3px"></span></div><span style="font-size:8px;color:var(--muted);font-variant-numeric:tabular-nums">20 chars &middot; 118 bits</span></div>`,
  "timezone-select": `<div style="display:flex;flex-direction:column;gap:6px;width:96px"><div class="pv-input" style="width:96px;box-sizing:border-box;height:26px;padding:0 7px;gap:4px"><span style="font-size:11px;color:var(--ink)">New York</span><span style="margin-left:auto;font-size:9px;color:var(--muted);font-variant-numeric:tabular-nums">−04:00</span><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></div><div style="display:flex;flex-direction:column;gap:3px;font-size:9px;line-height:1.2"><span style="color:var(--muted);font-weight:600;letter-spacing:.02em">Europe</span><span style="display:flex;align-items:center;gap:4px;color:var(--ink)">Berlin<span style="margin-left:auto;color:var(--muted);font-variant-numeric:tabular-nums">+02:00</span></span><span style="display:flex;align-items:center;gap:4px;color:var(--ink)">London<span style="margin-left:auto;color:var(--muted);font-variant-numeric:tabular-nums">+01:00</span></span></div></div>`,
  "image-comparison": (() => {
    // width/height and preserveAspectRatio="none" both matter: an absolutely positioned SVG
    // with inset:0 alone is sized by its own viewBox ratio rather than stretched to the box,
    // which left the horizon floating nine pixels above the bottom edge. Distorting the scene
    // is the right trade here — both layers are distorted identically, so they stay aligned,
    // and the card is squeezed to the 84px the preview box leaves whatever width is asked for.
    const scene = (fill, opacity) =>
      `<svg viewBox="0 0 96 64" preserveAspectRatio="none" fill="${fill}" opacity="${opacity}" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%"><circle cx="70" cy="17" r="7"/><path d="M0 64 26 27 50 64Z"/><path d="M36 64 60 33 86 64Z"/></svg>`
    const split = 58
    return `<div style="position:relative;width:96px;height:64px;border-radius:6px;overflow:hidden;border:1px solid var(--line);background:var(--line)">${scene(
      "var(--muted)",
      ".45"
    )}<span style="position:absolute;inset:0;background:color-mix(in srgb,var(--accent) 18%,transparent);clip-path:inset(0 0 0 ${split}%)">${scene(
      "var(--accent)",
      ".85"
    )}</span><span style="position:absolute;top:0;bottom:0;left:${split}%;width:2px;transform:translateX(-50%);background:var(--surface)"></span><span style="position:absolute;top:50%;left:${split}%;width:15px;height:15px;margin:-7.5px 0 0 -7.5px;border-radius:99px;border:1px solid var(--line);background:var(--surface);display:flex;align-items:center;justify-content:center"><svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 7 5 5-5 5M10 7l-5 5 5 5"/></svg></span></div>`
  })(),
  "sortable-list": `<div style="display:flex;flex-direction:column;gap:4px;width:96px">${[
    { w: 40 },
    { w: 30, lifted: true },
    { w: 46 },
  ]
    .map(
      (r) =>
        `<span style="display:flex;align-items:center;gap:5px;border:1px solid ${r.lifted ? "var(--accent)" : "var(--line)"};border-radius:5px;padding:4px 5px;background:var(--surface);${r.lifted ? "box-shadow:0 3px 8px rgba(0,0,0,.16);transform:translateX(5px)" : ""}"><svg width="7" height="9" viewBox="0 0 16 24" fill="${r.lifted ? "var(--accent)" : "var(--muted)"}" aria-hidden="true"><circle cx="5" cy="6" r="1.7"/><circle cx="5" cy="12" r="1.7"/><circle cx="5" cy="18" r="1.7"/><circle cx="11" cy="6" r="1.7"/><circle cx="11" cy="12" r="1.7"/><circle cx="11" cy="18" r="1.7"/></svg><span style="height:4px;width:${r.w}px;border-radius:2px;background:var(--muted);opacity:.5"></span></span>`
    )
    .join("")}</div>`,
  // Rows fading out into a Load more button: the list keeps going, and the button is always there.
  "infinite-scroll": `<div style="display:flex;flex-direction:column;align-items:center;gap:5px;width:96px">${[
    { w: 46, o: 1 },
    { w: 34, o: 0.55 },
    { w: 42, o: 0.22 },
  ]
    .map(
      (r) =>
        `<span style="display:flex;align-items:center;gap:5px;width:100%;opacity:${r.o}"><span style="width:13px;height:13px;border-radius:4px;background:var(--line)"></span><span style="height:4px;width:${r.w}px;border-radius:2px;background:var(--muted);opacity:.55"></span></span>`
    )
    .join("")}<span class="pv-btn" style="height:19px;padding:0 8px;border-radius:6px;font-size:9.5px;margin-top:3px">Load more</span></div>`,
  // Rows shoved down to open a gap at the top with a refresh arrow sitting in it: the list has been
  // pulled and is about to reload. The gap being at the TOP is the whole of what separates this card
  // from infinite-scroll's, which fades rows out into a button at the bottom. width:100%, not a pixel
  // width — `.preview` is a 104px border-box with 10px of padding and a 1px border, so 82px is all
  // there is. 22px arrow band + 3 rows of 12 + 2 gaps of 6 = 70px, inside the 84px it leaves.
  "pull-to-refresh": (() => {
    const row = (w, o) =>
      `<span style="display:flex;align-items:center;gap:5px;width:100%;opacity:${o}"><span style="flex:none;width:12px;height:12px;border-radius:4px;background:var(--line)"></span><span style="height:4px;width:${w};border-radius:2px;background:var(--muted);opacity:.55"></span></span>`
    const arrow = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>`
    return `<div style="position:relative;width:100%;height:80px;border-radius:6px;overflow:hidden;border:1px solid var(--line);background:var(--surface)"><span style="display:flex;align-items:center;justify-content:center;height:22px">${arrow}</span><span style="display:flex;flex-direction:column;gap:6px;padding:0 6px">${row("74%", "1")}${row("58%", ".75")}${row("66%", ".5")}</span></div>`
  })(),
  // The middle row slid across with its actions showing behind it — the offset row beside two
  // untouched ones is the whole component, so a single row would have read as any other list item.
  // The panel is 30px of the 82px the preview box leaves, and the row is moved by exactly that, so
  // both action tiles are fully out rather than one being half eaten by the row's own edge.
  // 3 rows of 20px + 2 gaps of 5 = 70px, inside the 82px available.
  "swipe-actions": (() => {
    const body = (w) =>
      `<span style="position:absolute;inset:0;display:flex;align-items:center;gap:4px;padding:0 5px;border:1px solid var(--line);border-radius:4px;background:var(--surface);box-sizing:border-box"><span style="flex:none;width:8px;height:8px;border-radius:50%;background:var(--line)"></span><span style="height:3px;width:${w};border-radius:2px;background:var(--muted);opacity:.55"></span></span>`
    const still = `<span style="position:relative;display:block;height:20px">${body("54%")}</span>`
    const tile = (bg, glyph) =>
      `<span style="width:15px;display:flex;align-items:center;justify-content:center;background:${bg};font-size:8px;line-height:1;color:#fff">${glyph}</span>`
    // Moved with a transform, like the component, so the row's left edge is clipped by the frame
    // rather than the row being drawn narrower — a shortened row would say "this row is smaller",
    // not "this row has slid".
    const swiped = `<span style="position:relative;display:block;height:20px;border-radius:4px;overflow:hidden;background:var(--bg)"><span style="position:absolute;top:0;bottom:0;right:0;display:flex">${tile(
      "var(--muted)",
      "\u2913"
    )}${tile("#dc2626", "\u00d7")}</span><span style="position:absolute;inset:0;transform:translateX(-30px)">${body(
      "62%"
    )}</span></span>`
    return `<div style="display:flex;flex-direction:column;gap:5px;width:100%;box-sizing:border-box">${still}${swiped}${still}</div>`
  })(),
  // The window: rows inside the frame are drawn, the ones outside it only take up space.
  // 9 + 4 + 47 + 4 + 9 = 73px tall, inside the 84px the preview box leaves.
  "virtual-list": (() => {
    const ghost = `<span style="width:100%;height:9px;border-radius:3px;border:1px dashed var(--line);opacity:.5"></span>`
    const row = (w) =>
      `<span style="display:flex;align-items:center;gap:5px"><span style="width:9px;height:9px;border-radius:3px;background:var(--line)"></span><span style="height:4px;width:${w}px;border-radius:2px;background:var(--muted);opacity:.55"></span></span>`
    const scrollbar = `<span style="position:absolute;right:4px;top:6px;bottom:6px;width:3px;border-radius:2px;background:var(--line)"><span style="display:block;height:38%;margin-top:34%;border-radius:2px;background:var(--muted);opacity:.6"></span></span>`
    return `<div style="display:flex;flex-direction:column;align-items:center;gap:4px;width:96px">${ghost}<span style="position:relative;display:flex;flex-direction:column;gap:4px;width:100%;padding:5px 13px 5px 5px;border:1px solid var(--accent);border-radius:6px;background:var(--surface)">${row(38)}${row(46)}${row(30)}${scrollbar}</span>${ghost}</div>`
  })(),
  // Three lines of text, a fourth cut off by the clamp, and the control that reveals it.
  // 4+4+4+4 lines + 12px link + 4 gaps of 5 = 48px, inside the 84px the preview box leaves.
  "read-more": (() => {
    const line = (w, o) =>
      `<span style="height:4px;width:${w};border-radius:2px;background:var(--muted);opacity:${o}"></span>`
    return `<div style="display:flex;flex-direction:column;gap:5px;width:96px">${line("100%", ".5")}${line("92%", ".5")}${line("68%", ".5")}${line("84%", ".16")}<span style="margin-top:2px;font-size:9.5px;color:var(--accent);text-decoration:underline;text-underline-offset:2px">Show more</span></div>`
  })(),
  // The bar across the top of an article, with the text below it going faint where the fill
  // stops — on its own a part-filled bar is every other progress component, so the thumbnail
  // has to show what the fill is measuring. 4px track + 8 + 5 lines of 4 + 4 gaps of 6 = 56px,
  // inside the 84px the preview box leaves.
  "scroll-progress": (() => {
    const line = (w, o) =>
      `<span style="height:4px;width:${w};border-radius:2px;background:var(--muted);opacity:${o}"></span>`
    const track = `<span style="position:relative;display:block;width:100%;height:4px;border-radius:99px;overflow:hidden;background:var(--line)"><span style="position:absolute;left:0;top:0;bottom:0;width:62%;border-radius:99px;background:var(--accent)"></span></span>`
    return `<div style="display:flex;flex-direction:column;width:96px">${track}<span style="display:flex;flex-direction:column;gap:6px;margin-top:8px">${line("100%", ".5")}${line("88%", ".5")}${line("96%", ".5")}${line("72%", ".16")}${line("90%", ".16")}</span></div>`
  })(),
  // A table whose right-hand columns fade out because there are more of them, with the scrollbar
  // thumb parked at the left to say why only that side is soft. The fade is the whole component, so
  // the thumbnail has to be a shape that is visibly cut off rather than a bordered box like every
  // other scroller. 5 rows of 4px + 4 gaps of 7 + 8 + a 3px bar = 59px, inside the 84px the preview
  // box leaves.
  "scroll-shadow": (() => {
    const cell = (w, tone) =>
      `<span style="flex:none;width:${w}px;height:4px;border-radius:2px;background:${tone}"></span>`
    const row = (tone) =>
      `<span style="display:flex;gap:6px">${[20, 28, 18, 26, 22]
        .map((w) => cell(w, tone))
        .join("")}</span>`
    const fade = "linear-gradient(to right,#000 0,#000 52%,transparent 100%)"
    const bar = `<span style="position:relative;display:block;width:100%;height:3px;border-radius:99px;background:var(--line)"><span style="position:absolute;left:0;top:0;bottom:0;width:46%;border-radius:99px;background:var(--muted);opacity:.6"></span></span>`
    return `<div style="display:flex;flex-direction:column;gap:8px;width:96px"><span style="display:flex;flex-direction:column;gap:7px;overflow:hidden;-webkit-mask-image:${fade};mask-image:${fade}">${row(
      "var(--accent)"
    )}${row("color-mix(in srgb,var(--muted) 55%,transparent)")}${row(
      "color-mix(in srgb,var(--muted) 55%,transparent)"
    )}${row("color-mix(in srgb,var(--muted) 55%,transparent)")}${row(
      "color-mix(in srgb,var(--muted) 55%,transparent)"
    )}</span>${bar}</div>`
  })(),
  // The locked state, because that is the component's whole job: a document cut off by a fade with
  // more below it, and the control under it visibly not available yet. The fade downward is what
  // tells this apart from read-more's "Show more" link, and the button is what tells it apart from
  // scroll-progress's bar. 43px box + 5 gap + 14 row = 62px, inside the 82px the preview box
  // leaves — and the widths are percentages, so nothing is cut off on the right.
  "terms-scroll-gate": (() => {
    const line = (w) =>
      `<span style="height:3px;width:${w};border-radius:2px;background:var(--muted);opacity:.5;flex:none"></span>`
    const fade = "linear-gradient(to bottom,#000 0,#000 58%,transparent 100%)"
    const doc = `<span style="display:flex;flex-direction:column;gap:4px;width:100%;box-sizing:border-box;overflow:hidden;-webkit-mask-image:${fade};mask-image:${fade}">${line(
      "100%"
    )}${line("88%")}${line("96%")}${line("72%")}${line("90%")}</span>`
    const box = `<span style="display:block;width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:5px;background:var(--surface);padding:5px">${doc}</span>`
    const arrow = `<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M19 12l-7 7-7-7"/></svg>`
    const button = `<span style="flex:none;display:inline-flex;align-items:center;height:14px;padding:0 6px;border-radius:4px;border:1px solid var(--line);background:var(--surface);color:var(--muted);font-size:7px;line-height:1;opacity:.6;white-space:nowrap">I agree</span>`
    return `<div style="display:flex;flex-direction:column;gap:5px;width:100%;box-sizing:border-box">${box}<span style="display:flex;align-items:center;justify-content:space-between;gap:4px;width:100%;box-sizing:border-box">${arrow}${button}</span></div>`
  })(),
  // The same box twice with strings of different length in it, each one sized to span that width:
  // the long figure small, the short one large. Both boxes are the same width on purpose — the
  // width is the constraint and the type is what moves, which is the opposite of what a reader
  // expects from a thumbnail and the whole point of the component. Not the width rule
  // middle-truncate uses, so the two are not mistaken for each other at thumbnail size.
  //
  // width:100%, not a pixel width: `.preview` is a 104px border-box carrying 10px of padding and a
  // 1px border, so 82px is all the content gets. Each box then spends 1px of border and 2px of
  // padding a side, leaving 76px for type — and the strings below are sized to land just inside it
  // (a digit is about 0.6em with tabular figures, a comma about 0.28em), which is what makes them
  // read as fitted rather than as two unrelated numbers.
  // Two pairs, one over the other, each with its verdict — because the component is not the colours
  // and not the swatch, it is the judgement about a pair. A single swatch would read as color-picker
  // and a pair of swatches as a palette, so the ratio and the tick/cross have to be in the thumbnail
  // or it shows the wrong component. The failing row deliberately draws its "Aa" in --line on
  // --surface: at 82px the unreadable row has to be *visibly* unreadable, which is the one thing
  // this component is for.
  //
  // width:100%, not a pixel width: `.preview` is a 104px border-box carrying 10px of padding and a
  // 1px border, so 82px is all the content gets and a 104px child loses 11px to overflow:hidden.
  // Switches, not a notice: the thumbnail has to say "a decision per category" so it is not taken
  // for announcement-bar, which is a bar with a message and a close. The two pills underneath are
  // the other half of the component — the refusal at the same weight as the agreement.
  "cookie-consent": (() => {
    const track = (on) =>
      `<span style="flex:none;position:relative;display:block;width:17px;height:10px;border-radius:999px;background:${
        on ? "var(--accent)" : "var(--line)"
      }"><span style="position:absolute;top:1.5px;left:${
        on ? "8.5px" : "1.5px"
      };width:7px;height:7px;border-radius:50%;background:var(--surface)"></span></span>`
    const row = (width, on) =>
      `<span style="display:flex;align-items:center;gap:6px;width:100%;box-sizing:border-box"><span style="flex:none;height:3px;width:${width};border-radius:2px;background:var(--muted);opacity:.45"></span><span style="flex:1"></span>${track(
        on
      )}</span>`
    const pill = (primary) =>
      `<span style="flex:1;height:13px;border-radius:4px;background:${
        primary ? "var(--accent)" : "var(--surface)"
      };border:1px solid ${primary ? "transparent" : "var(--line)"}"></span>`
    return `<div style="display:flex;flex-direction:column;gap:8px;width:100%;box-sizing:border-box">${row(
      "26px",
      true
    )}${row("20px", false)}<span style="display:flex;align-items:center;gap:6px;width:100%;box-sizing:border-box">${pill(
      true
    )}${pill(false)}</span></div>`
  })(),
  "color-contrast": (() => {
    const tick =
      '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'
    const cross =
      '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="M6 6l12 12"/></svg>'
    const row = (ink, ratio, mark, tone) =>
      `<span style="display:flex;align-items:center;gap:4px;width:100%;box-sizing:border-box"><span style="flex:none;display:flex;align-items:center;justify-content:center;width:24px;height:17px;border-radius:4px;border:1px solid var(--line);background:var(--surface);color:${ink};font-size:10px;font-weight:700;line-height:1">Aa</span><span style="flex:1;font-size:10px;line-height:1;font-variant-numeric:tabular-nums;color:${tone}">${ratio}</span>${mark}</span>`
    return `<div style="display:flex;flex-direction:column;align-items:center;gap:7px;width:100%;box-sizing:border-box">${row(
      "var(--ink)",
      "15.2",
      tick,
      "var(--ink)"
    )}${row("var(--line)", "1.6", cross, "var(--muted)")}</div>`
  })(),
  "fit-text": (() => {
    const box = (text, size) =>
      `<span style="display:flex;align-items:center;justify-content:center;width:100%;box-sizing:border-box;overflow:hidden;border:1px solid var(--line);border-radius:5px;background:var(--surface);padding:2px"><span style="font-size:${size}px;line-height:1.15;color:var(--ink);font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap">${text}</span></span>`
    return `<div style="display:flex;flex-direction:column;align-items:center;gap:6px;width:100%;box-sizing:border-box">${box(
      "1,284,993",
      14
    )}${box("1.2M", 28)}</div>`
  })(),
  // A logo band cut off at BOTH edges, with the same accent mark appearing twice: the repeat is the
  // only way a still picture can say "this comes round again", and the repeat is what the component
  // is — a seamless loop exists because the content is duplicated.
  //
  // Both edges is also what tells the card apart from its neighbours. `scroll-shadow` fades one
  // edge, `tab-scroller` cuts the right edge and puts a chevron over the cut, and both of those say
  // "there is more this way, go and look"; a marquee says "it is coming to you", so neither a fade
  // nor an arrow belongs here. Against `announcement-bar`, which is also a band across the page:
  // that one is tinted, holds a sentence and ends in a ×, while this holds marks and no text.
  //
  // width:100%, never a pixel width — `.preview` is a 104px border-box with 10px of padding and a
  // 1px border, so 82px is all the content gets. The arithmetic inside is what puts the second
  // accent mark on screen: each mark is 11px with an 8px gap, so a cycle of three is 57px, and the
  // row starts at −4px so the first mark is cut. Measured in the generated page, that lands the
  // marks at −3, 16, 35, 54 and 73 across the 80px inside the band's border — the accent at 54 is
  // the second time round, and the mark at 73 runs off the right-hand edge. The band's own overflow
  // is 3px by design and the preview box's is zero on both axes, which is the number that matters:
  // the cut is the component's, not the card running out of room.
  marquee: (() => {
    const CYCLE_SPACING = 19
    const circle = (tone) =>
      `<span style="flex:none;width:11px;height:11px;border-radius:999px;background:${tone}"></span>`
    const block = (tone) =>
      `<span style="flex:none;width:11px;height:11px;border-radius:2.5px;background:${tone}"></span>`
    const wedge = (tone) =>
      `<svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true" style="flex:none;display:block"><path d="M5.5 1 10.5 10H.5z" fill="${tone}"/></svg>`
    const quiet = "color-mix(in srgb,var(--muted) 55%,transparent)"
    // The accent is the first mark of the cycle, so the eye reads ●▪▲ ●▪ and lands on the second ●
    // as the same logo again rather than as a fourth logo.
    const marks = [circle("var(--accent)"), block(quiet), wedge(quiet), circle("var(--accent)"), block(quiet)]
    const band = `<span style="display:block;width:100%;box-sizing:border-box;overflow:hidden;border:1px solid var(--line);border-radius:5px;background:var(--surface);padding:6px 0"><span style="display:flex;align-items:center;gap:${
      CYCLE_SPACING - 11
    }px;margin-left:-4px">${marks.join("")}</span></span>`
    const caption = `<span style="font-size:8px;font-weight:600;letter-spacing:.5px;text-transform:uppercase;color:var(--muted)">Trusted by</span>`
    return `<div style="display:flex;flex-direction:column;gap:5px;width:100%;box-sizing:border-box">${caption}${band}</div>`
  })(),
  "middle-truncate": (() => {
    const mono = (text, color, weight = "400") =>
      `<span style="font:10.5px ui-monospace,monospace;color:${color};font-weight:${weight}">${text}</span>`
    // A width rule under the field: the cut is made to fit the container, not at a fixed count.
    const rule = `<svg width="96" height="9" viewBox="0 0 96 9" fill="none" stroke="var(--muted)" stroke-width="1" stroke-linecap="round" aria-hidden="true"><path d="M2 1v7M94 1v7M6 4.5h84"/><path d="m6 4.5 4-2.5M6 4.5l4 2.5M90 4.5l-4-2.5M90 4.5l-4 2.5"/></svg>`
    return `<div style="display:flex;flex-direction:column;align-items:center;gap:6px;width:96px"><div class="pv-input" style="width:96px;box-sizing:border-box;justify-content:center;gap:0;padding:0 7px">${mono("quarterly", "var(--ink)")}${mono("…", "var(--accent)", "700")}${mono("v3.xlsx", "var(--ink)")}</div>${rule}</div>`
  })(),
  // A rail of headings with the one being read marked — accent rule, darker text. One entry
  // is indented to show the nesting. 9px caption + 4 rows of 11px + 4 gaps of 4 = 69px, inside
  // the 84px the preview box leaves.
  toc: (() => {
    const row = (label, { on = false, nested = false } = {}) =>
      `<span style="display:block;box-sizing:border-box;border-left:2px solid ${
        on ? "var(--accent)" : "var(--line)"
      };padding-left:${nested ? 14 : 7}px;font-size:9px;line-height:1.25;color:${
        on ? "var(--ink)" : "var(--muted)"
      };font-weight:${on ? "600" : "400"}">${label}</span>`
    return `<div style="display:flex;flex-direction:column;gap:4px;width:96px"><span style="font-size:8px;font-weight:600;letter-spacing:.5px;text-transform:uppercase;color:var(--muted)">On this page</span>${row(
      "Installation"
    )}${row("Usage", { on: true })}${row("Options", { nested: true })}${row("API")}</div>`
  })(),
  // The component's own projection in miniature, so the thumbnail can't drift
  // from what ships: 12 points into a 96×34 box inset by the stroke, with the
  // last value marked. 9px caption + 4 gap + 34 svg = 47px, inside the 84px the
  // preview box leaves.
  sparkline: (() => {
    const data = [4, 6, 5, 9, 7, 12, 10, 14, 11, 17, 15, 20]
    const w = 96
    const h = 34
    const pad = 3
    const lo = Math.min(...data)
    const hi = Math.max(...data)
    const f = (n) => Math.round(n * 100) / 100
    const pts = data.map((v, i) => [
      pad + ((w - 2 * pad) * i) / (data.length - 1),
      h - pad - (h - 2 * pad) * ((v - lo) / (hi - lo)),
    ])
    const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${f(x)},${f(y)}`).join("")
    const [lx, ly] = pts[pts.length - 1]
    const area = `M${f(pts[0][0])},${h - pad}${pts
      .map(([x, y]) => `L${f(x)},${f(y)}`)
      .join("")}L${f(lx)},${h - pad}Z`
    return `<div style="display:flex;flex-direction:column;gap:4px;width:96px"><span style="font-size:9px;color:var(--muted)">Requests · 30d</span><svg width="96" height="34" viewBox="0 0 96 34" aria-hidden="true"><path d="${area}" fill="var(--accent)" fill-opacity=".14"/><path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M${f(
      lx
    )},${f(ly)}L${f(lx)},${f(ly)}" stroke="var(--accent)" stroke-width="6" stroke-linecap="round"/></svg></div>`
  })(),
  // The title above, the slug it derived below, so the thumbnail shows the one
  // thing the component is for. 11px title + 4 gap + 8px arrow + 4 gap + 24px
  // field = 51px, inside the 84px the preview box leaves.
  "slug-input": (() => {
    const mono = (text, color) =>
      `<span style="font:10px ui-monospace,monospace;color:${color}">${text}</span>`
    const arrow = `<svg width="9" height="8" viewBox="0 0 9 8" fill="none" stroke="var(--muted)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 1v6M2 4.8l2.5 2.4L7 4.8"/></svg>`
    // 13 monospace characters at 10px ≈ 78px, plus 14px of padding and the
    // caret: inside the 96px the card gives the preview.
    return `<div style="display:flex;flex-direction:column;align-items:center;gap:4px;width:96px"><span style="align-self:flex-start;font-size:9px;color:var(--muted)">My Post!</span>${arrow}<div class="pv-input" style="width:96px;box-sizing:border-box;height:24px;gap:0;padding:0 7px">${mono(
      "/blog/",
      "var(--muted)"
    )}${mono("my-post", "var(--ink)")}<span style="width:1px;height:11px;background:var(--accent);margin-left:1px"></span></div></div>`
  })(),
  // The masked field with the meter under it, drawn the way the component draws
  // it: four segments, filled to the band. Three of four is "Fair", the middle
  // band, which is the one worth showing — it is the only one where the advice
  // line has something to say. 22px field + 4 gap + 5px bar + 4 gap + 9px label
  // = 44px, inside the 84px the preview box leaves.
  "password-strength": (() => {
    const filled = 3
    const bar = [0, 1, 2, 3]
      .map(
        (i) =>
          `<span style="height:5px;flex:1;border-radius:3px;background:${
            i < filled ? "currentColor" : "var(--line)"
          }"></span>`
      )
      .join("")
    return `<div style="display:flex;flex-direction:column;gap:4px;width:96px"><div class="pv-input" style="width:96px;box-sizing:border-box;height:22px;padding:0 7px"><span class="pv-dots">••••••••</span></div><div class="pv-warn" style="display:flex;gap:3px;width:100%">${bar}</div><span class="pv-warn" style="font-size:9px;font-weight:600">Fair</span></div>`
  })(),
  // The mark itself, over the rule it is made on. The stroke is one path with round caps and
  // varying curvature so it reads as handwriting rather than as a zigzag — which is the component's
  // own point about smoothing, drawn at 96px. The ✕ and the baseline are what a signature line
  // looks like on paper, and they are what makes the box legible as "sign here" at this size.
  "signature-pad": (() => {
    const ink = `<path d="M5 27C9 9 13 7 15 19c1 8 4 10 6 2 2-7 5-8 6 1 1 8 5 9 9 2 4-8 8 6 14 1 5-4 8 3 13-3 4-5 8 1 12-6" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
    const tail = `<path d="M74 12c6-2 9 1 6 4-2 2-5 1-3-2" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round"/>`
    return `<div style="display:flex;flex-direction:column;gap:5px;width:96px"><div style="box-sizing:border-box;width:96px;height:52px;border:1px solid var(--line);border-radius:7px;background:var(--surface);padding:4px 5px 0"><svg width="86" height="36" viewBox="0 0 86 34" fill="none" aria-hidden="true">${ink}${tail}<path d="M2 32h82" stroke="var(--line)" stroke-width="1" stroke-dasharray="3 3" stroke-linecap="round"/></svg></div><span style="display:flex;align-items:center;gap:4px"><span style="font-size:9px;line-height:1;color:var(--muted)">✕</span><span style="height:1px;flex:1;background:var(--line)"></span><span style="font-size:8px;line-height:1;color:var(--muted)">or type</span></span></div>`
  })(),
  "image-crop": (() => {
    // The crop window is one element: a circle with an enormous spread box-shadow, clipped by the
    // parent. That draws the outline and dims everything outside it at once, where a mask or a
    // four-panel scrim would need the frame's size hard-coded in five more places. The ring is a
    // fixed white rather than var(--surface) because the scrim behind it is black in both themes —
    // a surface-coloured ring vanished into the card in dark mode, which is where it was checked.
    const scene = `<svg viewBox="0 0 96 62" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%"><rect width="96" height="62" fill="color-mix(in srgb,var(--accent) 20%,var(--surface))"/><circle cx="74" cy="14" r="8" fill="color-mix(in srgb,var(--accent) 55%,transparent)"/><path d="M0 62 24 26 46 62Z" fill="var(--muted)" opacity=".45"/><path d="M32 62 58 30 86 62Z" fill="var(--muted)" opacity=".7"/></svg>`
    const window_ = `<span style="position:absolute;left:50%;top:50%;width:38px;height:38px;margin:-19px 0 0 -19px;border-radius:50%;border:1.5px solid rgba(255,255,255,.92);box-shadow:0 0 0 999px rgba(0,0,0,.42)"></span>`
    const zoom = `<div style="display:flex;align-items:center;height:8px;width:96px"><span style="height:3px;width:34px;border-radius:2px;background:var(--accent)"></span><span style="width:8px;height:8px;border-radius:50%;background:var(--accent);margin-left:-3px"></span><span style="height:3px;flex:1;border-radius:2px;background:var(--line);margin-left:-3px"></span></div>`
    return `<div style="display:flex;flex-direction:column;gap:5px;width:96px"><div style="position:relative;width:96px;height:62px;border-radius:6px;overflow:hidden;border:1px solid var(--line)">${scene}${window_}</div>${zoom}</div>`
  })(),
  "sort-header": (() => {
    // Two headings side by side, because one heading on its own cannot show the thing the component
    // is for: the sorted column carries a single direction in the accent colour and the one beside
    // it shows the dim double chevron that says "sortable, not sorted". The rows below are in the
    // order the arrow claims, so the card reads as a sorted table rather than as two icons.
    const chevron = (d, color, opacity) =>
      `<svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" style="flex:none;opacity:${opacity}" aria-hidden="true">${d}</svg>`
    const up = chevron(`<path d="m18 15-6-6-6 6"/>`, "var(--accent)", 1)
    const upDown = chevron(`<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>`, "var(--muted)", 0.5)
    const row = (name, size, head) =>
      `<span style="display:flex;align-items:center;gap:3px;padding:0 6px;height:${head ? 15 : 13}px;${
        head
          ? "background:var(--surface);border-bottom:1px solid var(--line);color:var(--ink);font-weight:600"
          : "color:var(--muted)"
      }"><span>${name}</span>${head ? up : ""}<span style="margin-left:auto;font-variant-numeric:tabular-nums">${size}</span>${
        head ? upDown : ""
      }</span>`
    return `<div style="width:96px;border:1px solid var(--line);border-radius:7px;overflow:hidden;font-size:9px;line-height:1">${row(
      "Name",
      "Size",
      true
    )}${row("Ada", "2.1")}${row("Bo", "7.4")}${row("Cy", "0.9")}</div>`
  })(),
  "image-zoom": (() => {
    // width:100%, not a pixel width. `.preview` is a 104px border-box carrying 10px of padding and
    // a 1px border, so only 82px of it is usable and anything laid out wider is quietly clipped on
    // the right by its overflow:hidden — which is how a third of the existing thumbnails lost an
    // edge without anyone noticing.
    const scene = `<svg viewBox="0 0 82 58" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%"><rect width="82" height="58" fill="color-mix(in srgb,var(--accent) 16%,var(--surface))"/><circle cx="63" cy="13" r="7" fill="color-mix(in srgb,var(--accent) 50%,transparent)"/><path d="M0 58 20 26 40 58Z" fill="var(--muted)" opacity=".45"/><path d="M28 58 52 30 78 58Z" fill="var(--muted)" opacity=".7"/></svg>`
    // The glass carries a + and a handle, which is what separates this card from image-crop's at a
    // glance: that one is a circle cut out of a dark scrim, this one is an instrument held over a
    // picture that is otherwise untouched.
    const glass = `<svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,.95)" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="position:absolute;left:46%;top:50%;transform:translate(-50%,-50%);filter:drop-shadow(0 1px 2px rgba(0,0,0,.55))"><circle cx="11" cy="11" r="7" fill="rgba(0,0,0,.3)"/><path d="M11 8v6M8 11h6"/><path d="m16.2 16.2 4.3 4.3"/></svg>`
    const badge = `<span style="position:absolute;right:3px;top:3px;padding:0 3px;border-radius:4px;background:var(--surface);border:1px solid var(--line);font-size:8px;line-height:1.6;color:var(--muted)">200%</span>`
    return `<div style="position:relative;width:100%;height:58px;border-radius:6px;overflow:hidden;border:1px solid var(--line)">${scene}${glass}${badge}</div>`
  })(),
  "camera-capture": (() => {
    // width:100%, not a pixel width, for the reason spelled out on image-zoom above: `.preview` is
    // a 104px border-box carrying 10px of padding and a 1px border, so 82px is all there is.
    const scene = `<svg viewBox="0 0 82 58" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%"><rect width="82" height="58" fill="color-mix(in srgb,var(--accent) 14%,var(--surface))"/><circle cx="41" cy="23" r="9.5" fill="var(--muted)" opacity=".5"/><path d="M19 58a22 22 0 0 1 44 0Z" fill="var(--muted)" opacity=".5"/></svg>`
    // Viewfinder brackets and a shutter. This is what separates the card from the other image
    // components at a glance: image-crop's is a circle cut out of a scrim and image-zoom's is a
    // magnifier held over a picture, and both of those are things you do to a photograph that
    // already exists. Brackets and a shutter are the moment before one does.
    const frame = `<svg viewBox="0 0 82 58" aria-hidden="true" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" style="position:absolute;inset:0;width:100%;height:100%"><path d="M6 16V8h8M68 8h8v8M76 42v8h-8M14 50H6v-8"/></svg>`
    const shutter = `<span style="position:absolute;left:50%;bottom:5px;transform:translateX(-50%);width:14px;height:14px;border-radius:50%;background:var(--surface);border:2px solid var(--ink);box-shadow:0 0 0 1.5px var(--surface)"></span>`
    return `<div style="position:relative;width:100%;height:58px;border-radius:6px;overflow:hidden;border:1px solid var(--line)">${scene}${frame}${shutter}</div>`
  })(),
  "sticky-table-header": (() => {
    // width:100%, not a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets and anything wider is clipped on the right.
    //
    // The card has to say "the heading stayed while the rows moved", which is not what a picture of
    // a table says on its own — sort-header's thumbnail is also a table with a header and rows, and
    // the two must not read as the same component. Three things separate them: the header here is
    // raised (its own surface, a drop shadow, an accent rule under it — the line that travels with
    // the cell, which is the component's hardest detail), the top body row is cut off *behind* that
    // header rather than starting below it, and a scrollbar thumb sits away from the top to say the
    // table has already been scrolled. sort-header's card carries arrows instead and no scrollbar.
    const rule = `<span style="position:absolute;left:0;right:0;bottom:0;height:1.5px;background:var(--accent)"></span>`
    const head = `<span style="position:relative;z-index:1;display:flex;align-items:center;gap:3px;padding:0 6px;height:15px;background:var(--surface);color:var(--ink);font-weight:600;box-shadow:0 2px 3px -1px rgba(0,0,0,.25)"><span>Name</span><span style="margin-left:auto">Status</span>${rule}</span>`
    const row = (name, status, clipped) =>
      `<span style="display:flex;align-items:center;gap:3px;padding:0 6px;height:13px;color:var(--muted);${
        clipped ? "margin-top:-5px;" : ""
      }"><span>${name}</span><span style="margin-left:auto">${status}</span></span>`
    // The thumb is short and parked below the top: a full-height or top-anchored thumb would say the
    // table fits, and a table that fits has no use for any of this.
    const scrollbar = `<span style="position:absolute;right:2px;top:17px;bottom:2px;width:2px;border-radius:1px;background:var(--line)"><span style="position:absolute;left:0;right:0;top:34%;height:38%;border-radius:1px;background:var(--muted)"></span></span>`
    return `<div style="position:relative;width:100%;border:1px solid var(--line);border-radius:7px;overflow:hidden;font-size:9px;line-height:1;background:var(--bg)">${head}${row(
      "Ada",
      "Paid",
      true
    )}${row("Bo", "Due")}${row("Cy", "Paid")}${row("Dee", "Due")}${scrollbar}</div>`
  })(),
  "column-resizer": (() => {
    // width:100%, not a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets and anything wider is clipped on the right.
    //
    // Three table cards now sit on this page and none of them may read as another: sort-header's
    // carries arrows in the headings, sticky-table-header's has a raised header with a scrollbar
    // parked below the top, and this one has to say "a column boundary is being dragged". So the
    // boundary itself is the subject — an accent line running the *whole* height of the table rather
    // than stopping at the header, a grip sitting on it at the top, and the measurement that the
    // drag is producing underneath. Nothing else here draws a vertical line through the rows.
    const grip = `<span style="position:absolute;left:50%;top:-1px;transform:translateX(-50%);display:flex;gap:1.5px;align-items:center;justify-content:center;width:9px;height:13px;border-radius:3px;background:var(--accent)">${[
      0, 1,
    ]
      .map(() => `<span style="width:1px;height:6px;border-radius:1px;background:var(--bg)"></span>`)
      .join("")}</span>`
    // Full height and above the rows: the line is the column's edge being moved, not a divider that
    // happens to be in the header.
    const guide = `<span style="position:absolute;left:52%;top:0;bottom:0;width:1.5px;background:var(--accent);z-index:1">${grip}</span>`
    const head = `<span style="display:flex;align-items:center;height:15px;background:var(--surface);color:var(--ink);font-weight:600;border-bottom:1px solid var(--line)"><span style="flex:52;padding:0 5px;overflow:hidden;white-space:nowrap">Name</span><span style="flex:48;padding:0 5px;overflow:hidden;white-space:nowrap">Status</span></span>`
    const row = (name, status) =>
      `<span style="display:flex;align-items:center;height:13px;color:var(--muted)"><span style="flex:52;padding:0 5px;overflow:hidden;white-space:nowrap">${name}</span><span style="flex:48;padding:0 5px;overflow:hidden;white-space:nowrap">${status}</span></span>`
    const table = `<span style="position:relative;display:block;width:100%;border:1px solid var(--line);border-radius:6px;overflow:hidden;font-size:9px;line-height:1;background:var(--bg)">${head}${row(
      "Ada",
      "Paid"
    )}${row("Bo", "Due")}${guide}</span>`
    // The number is what a resize produces, and it is the one thing a sort or a pin never shows.
    const caption = `<span style="display:flex;align-items:center;gap:3px;font-size:8px;color:var(--muted)"><span style="color:var(--accent)">\u2194</span><span style="font-family:ui-monospace,monospace;color:var(--ink)">180px</span></span>`
    return `<div style="display:flex;flex-direction:column;gap:4px;width:100%">${table}${caption}</div>`
  })(),
  "table-row-expander": (() => {
    // width:100%, not a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets and anything wider is clipped on the right.
    //
    // Four table cards now sit on this page and none of them may read as another. The three that
    // came before all act on the header: sort-header carries arrows in the headings,
    // sticky-table-header has a raised header with a scrollbar parked below the top, and
    // column-resizer draws a vertical accent line through the rows with a grip on it. This one is
    // the only one whose subject is horizontal — a panel inserted *between* two rows, running the
    // full width of the table, which is the colSpan the component exists to get right. So the card
    // shows one open row and one closed one: the chevron turned down above the panel and still
    // pointing right below it, which is the whole state machine in two glyphs, and the panel itself
    // shaded and inset with two short detail lines so it reads as content that was not there a
    // moment ago rather than as another row.
    const chevron = (open) =>
      `<svg width="6" height="6" viewBox="0 0 24 24" fill="none" stroke="${
        open ? "var(--accent)" : "var(--muted)"
      }" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" style="flex:none${
        open ? ";transform:rotate(90deg)" : ""
      }" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>`
    const row = (name, total, open) =>
      `<span style="display:flex;align-items:center;gap:4px;padding:0 5px;height:13px;${
        open ? "background:var(--surface);color:var(--ink)" : "color:var(--muted)"
      }">${chevron(open)}<span>${name}</span><span style="margin-left:auto;font-variant-numeric:tabular-nums">${total}</span></span>`
    // Inset on the left and shaded: the panel belongs to the row above it, and it spans everything.
    const panel = `<span style="display:block;padding:4px 5px 5px 15px;background:color-mix(in srgb,var(--accent) 10%,transparent);border-top:1px solid var(--line);border-bottom:1px solid var(--line)">${[
      "100%",
      "64%",
    ]
      .map(
        (w) =>
          `<span style="display:block;height:2px;border-radius:2px;background:var(--muted);opacity:.55;width:${w};margin-top:2px"></span>`
      )
      .join("")}</span>`
    return `<span style="display:block;width:100%;border:1px solid var(--line);border-radius:6px;overflow:hidden;font-size:9px;line-height:1;background:var(--bg)">${row(
      "#1001",
      "$42",
      true
    )}${panel}${row("#1002", "$7")}</span>`
  })(),
  "nested-checkbox": (() => {
    // width:100%, not a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets and anything wider is clipped on the right.
    //
    // The card has to show the third state and show that it is a *state*, not a dash somebody drew:
    // hence the dash on the parent, one child ticked and one not underneath it (which is the only
    // thing that makes a dash mean anything), and the attribute itself spelled out below. Without
    // that caption this reads as any checkbox list; tree-view's thumbnail is the other hierarchy
    // card here and it carries folder icons and chevrons instead, with no boxes at all.
    const box = (inner, filled) =>
      `<span style="box-sizing:border-box;width:11px;height:11px;flex:none;border-radius:3px;display:inline-flex;align-items:center;justify-content:center;${
        filled
          ? "background:var(--accent);color:var(--bg)"
          : "border:1px solid var(--line);background:var(--bg)"
      }">${inner}</span>`
    const tick = `<svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`
    const dash = `<span style="width:6px;height:2px;border-radius:1px;background:var(--bg)"></span>`
    const row = (inner, filled, label, strong) =>
      `<span style="display:flex;align-items:center;gap:5px">${box(inner, filled)}<span style="font-size:8px;line-height:1;color:var(--${
        strong ? "ink" : "muted"
      });font-weight:${strong ? 650 : 400}">${label}</span></span>`
    const children = `<span style="display:flex;flex-direction:column;gap:4px;margin-left:5px;padding-left:8px;border-left:1px solid var(--line)">${row(
      tick,
      true,
      "Read",
      false
    )}${row("", false, "Write", false)}</span>`
    return `<div style="display:flex;flex-direction:column;gap:4px;width:100%">${row(
      dash,
      true,
      "Repositories",
      true
    )}${children}<span style="font:7px ui-monospace,monospace;color:var(--muted)">aria-checked=mixed</span></div>`
  })(),
  "drag-select": (() => {
    // width:100%, not a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets and anything wider is clipped on the right. The
    // grid is 80px across (three 22px tiles, two 4px gaps, and the 6px of empty space the drag
    // starts from) for that reason.
    //
    // The geometry is doing one job: showing that a rectangle is being *drawn across* tiles rather
    // than that some tiles are lit up. So it begins in the empty margin outside the grid — which is
    // the component's actual rule, a drag may only start where no item is — and its far corner
    // stops partway into a tile instead of lining up with an edge. An earlier version inset the box
    // just inside a 2×2 block and read as four double-bordered boxes at 4× zoom. The count
    // underneath is derived from the same numbers as the highlighting, so the card cannot claim a
    // number the picture does not show, and it is what separates this card from bulk-action-bar's,
    // where the same figure appears as a badge after the fact.
    const COLS = 3
    const TILE = { w: 22, h: 17, gap: 4 }
    const PAD = 6
    const marquee = { left: 0, top: 0, width: 44, height: 32 }
    const covered = (col, row) => {
      const x = PAD + col * (TILE.w + TILE.gap)
      const y = PAD + row * (TILE.h + TILE.gap)
      return (
        x < marquee.left + marquee.width &&
        marquee.left < x + TILE.w &&
        y < marquee.top + marquee.height &&
        marquee.top < y + TILE.h
      )
    }
    const cells = [0, 1].flatMap((row) => [...Array(COLS).keys()].map((col) => covered(col, row)))
    const tiles = cells
      .map(
        (on) =>
          `<span style="box-sizing:border-box;height:${TILE.h}px;border-radius:4px;border:1px solid ${
            on ? "var(--accent)" : "var(--line)"
          };background:var(--surface)"></span>`
      )
      .join("")
    // Painted after the grid, because a rubber band is drawn over what it is selecting — put it
    // first and the tiles\u2019 opaque background hides the translucent fill entirely.
    const box = `<span style="position:absolute;box-sizing:border-box;left:${marquee.left}px;top:${marquee.top}px;width:${marquee.width}px;height:${marquee.height}px;border:1px solid var(--accent);border-radius:3px"><span style="display:block;width:100%;height:100%;background:var(--accent);opacity:.16"></span></span>`
    return `<div style="display:flex;flex-direction:column;gap:5px;width:100%"><span style="position:relative;display:block;padding:${PAD}px 0 0 ${PAD}px"><span style="display:grid;grid-template-columns:repeat(${COLS},${TILE.w}px);gap:${TILE.gap}px">${tiles}</span>${box}</span><span style="font:7px ui-monospace,monospace;color:var(--muted)">${
      cells.filter(Boolean).length
    } selected</span></div>`
  })(),
  "split-button": (() => {
    // width:100%, never a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets and anything wider is clipped on the right.
    //
    // The whole job of this card is the thing that distinguishes the component from the four other
    // button cards (share-button, loading-button, confirm-button, print-button, all single pills):
    // the divider *inside* one filled shape. So the two halves share a background and a radius and
    // are separated by one hairline in the foreground colour at low alpha — which is the same
    // decision the component makes, and the one official's button-group cannot make for it, since
    // its seam rule removes a border that a filled button never had.
    //
    // The panel below hangs off the inline-end edge rather than spanning the width, because that is
    // what `align="end"` looks like and it is the second half of the silhouette: a wide pill with a
    // narrow tab, and a smaller card tucked under the tab's side. The first row is tinted to read
    // as the item holding focus — a menu opened from the keyboard lands on its first item.
    const CHEVRON = `<svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`
    const half = "display:flex;align-items:center;justify-content:center;height:21px;background:var(--accent);color:#fff"
    const unit = `<span style="display:flex;width:100%"><span style="${half};flex:1;min-width:0;border-radius:5px 0 0 5px;font-size:9px;font-weight:600;letter-spacing:.01em">Save</span><span style="${half};flex:none;width:15px;border-radius:0 5px 5px 0;border-left:1px solid rgba(255,255,255,.5)">${CHEVRON}</span></span>`
    const row = (text, on) =>
      `<span style="display:block;font-size:7px;line-height:1.1;padding:2px 3px;border-radius:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${
        on ? "background:color-mix(in srgb,var(--accent) 20%,transparent);color:var(--ink)" : "color:var(--muted)"
      }">${text}</span>`
    const panel = `<span style="box-sizing:border-box;align-self:flex-end;width:74%;display:flex;flex-direction:column;gap:1px;padding:2px;border:1px solid var(--line);border-radius:5px;background:var(--surface)">${row(
      "Save as draft",
      true
    )}${row("Save and close", false)}</span>`
    return `<div style="display:flex;flex-direction:column;align-items:center;gap:4px;width:100%">${unit}${panel}</div>`
  })(),
  "repeatable-fields": (() => {
    // width:100%, not a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets and anything wider is clipped on the right.
    //
    // The card has to say "a row of several fields, repeated" rather than "a list of values", which
    // is what separates it from tag-input's chips and upload-list's rows: hence two fields per row,
    // a remove control beside them, two rows to show the repetition, and the add line underneath —
    // the one control that makes this a set that grows rather than a static fieldset.
    const TRASH = `<svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m6 6 1 14h10l1-14"/></svg>`
    const PLUS = `<svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>`
    const field = (text, grow) =>
      `<span style="box-sizing:border-box;flex:${grow} 1 0;min-width:0;height:11px;display:flex;align-items:center;padding:0 3px;border:1px solid var(--line);border-radius:3px;background:var(--bg);font:6.5px ui-monospace,monospace;line-height:1;color:var(--ink);white-space:nowrap;overflow:hidden">${text}</span>`
    const row = (key, value) =>
      `<span style="display:flex;align-items:center;gap:3px">${field(key, 2)}${field(
        value,
        3
      )}<span style="flex:none;display:inline-flex;color:var(--muted)">${TRASH}</span></span>`
    return `<div style="display:flex;flex-direction:column;gap:4px;width:100%">${row(
      "API_KEY",
      "sk-live…"
    )}${row("REGION", "ap-north…")}<span style="display:flex;align-items:center;gap:3px;color:var(--accent);font-size:7px;font-weight:650;line-height:1">${PLUS}Add another</span></div>`
  })(),
  "transfer-list": (() => {
    // width:100%, not a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets and anything wider is clipped on the right.
    //
    // The whole job of this card is to be unmistakably *two lists*, which is what separates the
    // component from the three other "choose several" cards here: multi-select and tag-input are
    // bordered inputs with chips in them, and nested-checkbox is a column of boxes with a dash.
    // Nothing else in the registry is a pair of panes with controls between them, so the silhouette
    // alone does the identifying — and the arrows have to sit *between* the panes rather than under
    // them, because "move between these two" is the entire idea.
    //
    // Rows are bars rather than words: at 32px a column, 8px text is a smear, and two tinted bars
    // in the left pane against one in the right reads as a selection on one side of a transfer
    // where any text would read as a skeleton loader. The caption carries the part a picture cannot
    // show — that the arrow is a named control and not an arrow — since that is the thing this
    // component is actually for.
    const row = (picked) =>
      `<span style="display:block;height:5px;border-radius:2px;background:${
        picked ? "color-mix(in srgb,var(--accent) 45%,transparent)" : "var(--line)"
      }"></span>`
    const pane = (rows) =>
      `<span style="box-sizing:border-box;flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;height:42px;padding:5px;border:1px solid var(--line);border-radius:4px;background:var(--surface)">${rows}</span>`
    const chevron = (direction, live) =>
      `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--${
        live ? "accent" : "muted"
      })" stroke-width="${live ? 3 : 2}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${
        direction === "right" ? '<path d="m9 18 6-6-6-6"/>' : '<path d="m15 18-6-6 6-6"/>'
      }</svg>`
    return `<div style="display:flex;flex-direction:column;gap:5px;width:100%"><div style="display:flex;align-items:center;gap:3px;width:100%">${pane(
      row(true) + row(false) + row(true)
    )}<span style="flex:none;display:flex;flex-direction:column;gap:1px">${chevron(
      "right",
      true
    )}${chevron("left", false)}</span>${pane(row(false))}</div><span style="font:7px ui-monospace,monospace;color:var(--muted)">Move 2 selected</span></div>`
  })(),
  "toolbar-overflow": (() => {
    // width:100%, never a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets and anything wider is clipped on the right.
    //
    // The card has to be told apart from split-button's, which is also "a control with a panel
    // hanging under its end". Three things do that, and all three are what the component actually
    // looks like: the controls are separate ghost pills rather than one filled shape split by a
    // hairline; they sit inside a bordered surface, because a toolbar is a container and a split
    // button is not; and the thing at the end carries three dots rather than a chevron, which is the
    // fastest difference to read at this size. The dots are also the only filled element, so the
    // subject of the card is the overflow trigger and not the controls.
    //
    // `margin-inline-start:auto` on the trigger is the silhouette: two controls at the start, a gap
    // where the rest used to be, and the trigger pinned at the end. The panel is narrower than
    // split-button's and tucked under that end, with its first row tinted — a menu opened from the
    // keyboard lands on its first item.
    // 2px rather than 1.5: three dots have to carry the same weight at 104px as split-button's
    // chevron does, and the chevron is a 7px path at stroke-width 3.2 — far more ink than three
    // 1.5px points. Ten pixels of dots inside a 15px block is the same proportion the chevron has.
    const dots = `<span style="display:flex;gap:2px;align-items:center">${[0, 1, 2]
      .map(() => `<span style="width:2px;height:2px;border-radius:999px;background:#fff"></span>`)
      .join("")}</span>`
    const pill = (text) =>
      `<span style="display:inline-flex;align-items:center;justify-content:center;flex:none;height:13px;padding:0 4px;border:1px solid var(--line);border-radius:4px;background:var(--bg);color:var(--ink);font-size:7.5px;font-weight:600">${text}</span>`
    const trigger = `<span style="display:inline-flex;align-items:center;justify-content:center;flex:none;height:13px;width:15px;margin-inline-start:auto;border-radius:4px;background:var(--accent)">${dots}</span>`
    const bar = `<span style="box-sizing:border-box;display:flex;align-items:center;gap:2px;width:100%;padding:2px;border:1px solid var(--line);border-radius:6px;background:var(--surface);overflow:hidden">${pill(
      "B"
    )}${pill("I")}${trigger}</span>`
    const row = (text, on) =>
      `<span style="display:block;font-size:7px;line-height:1.1;padding:2px 3px;border-radius:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${
        on ? "background:color-mix(in srgb,var(--accent) 20%,transparent);color:var(--ink)" : "color:var(--muted)"
      }">${text}</span>`
    const panel = `<span style="box-sizing:border-box;align-self:flex-end;width:62%;display:flex;flex-direction:column;gap:1px;padding:2px;border:1px solid var(--line);border-radius:5px;background:var(--surface)">${row(
      "Link",
      true
    )}${row("Quote", false)}</span>`
    return `<div style="display:flex;flex-direction:column;align-items:center;gap:4px;width:100%">${bar}${panel}</div>`
  })(),
  "overflow-tooltip": (() => {
    // width:100%, never a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets and anything wider is clipped on the right.
    //
    // The subject of the card is the relationship between two strings: one cut off, one whole. So
    // the bubble carries the full text and the cell underneath carries the same text ending in an
    // ellipsis, and the ellipsis is the only accent-coloured thing on the card — it is the pixel
    // that decides whether the bubble exists at all.
    //
    // It has to be told apart from middle-truncate's card, which is also "text with an ellipsis in
    // it". Two things do that: the cut is at the END rather than in the middle, and there is a
    // second element above it, because this component is about revealing the rest rather than about
    // choosing where to cut. The second row of cells, plain and uncut, says the other half of the
    // rule — the cells that fit get nothing.
    // 16px bubble + 4 gap + 15px cell + 4 gap + 2 rows of 9 + 3 gap = 60px, inside the 84px the
    // preview box leaves.
    const mono = (text, color, size = 7.5) =>
      `<span style="font:${size}px ui-monospace,monospace;color:${color};white-space:nowrap">${text}</span>`
    const bubble = `<span style="box-sizing:border-box;align-self:flex-start;max-width:100%;padding:3px 5px;border:1px solid var(--line);border-radius:4px;background:var(--surface);box-shadow:0 2px 5px rgba(0,0,0,.14)">${mono(
      "report-2026.xlsx",
      "var(--ink)",
      7
    )}</span>`
    // The clipped cell: a real ellipsis rather than an overflow, so the card renders the same way
    // whatever font the page falls back to.
    const cell = `<span style="box-sizing:border-box;display:flex;align-items:center;width:100%;height:15px;padding:0 4px;border:1px solid var(--accent);border-radius:4px;background:var(--bg)">${mono(
      "report-20",
      "var(--ink)"
    )}${mono("…", "var(--accent)", 9)}</span>`
    const fits = (text) =>
      `<span style="box-sizing:border-box;display:flex;align-items:center;width:100%;height:9px;padding:0 4px;border-radius:3px">${mono(
        text,
        "var(--muted)",
        6.5
      )}</span>`
    return `<div style="display:flex;flex-direction:column;align-items:flex-start;gap:4px;width:100%">${bubble}${cell}<span style="display:flex;flex-direction:column;gap:3px;width:100%;margin-top:1px">${fits(
      "notes.md"
    )}${fits("index.ts")}</span></div>`
  })(),
  "breadcrumb-overflow": (() => {
    // width:100%, never a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets. Measured in the real box: 82 x 42.94, and
    // `scrollWidth - clientWidth` is 0 on both axes in light and dark.
    //
    // The card has to be told apart from toolbar-overflow's, which is also "a control with a panel
    // under it". Three things do that, and all three are what the component actually is: the
    // separators are chevrons rather than a row of pills in a bordered bar, because this is a path
    // and not a toolbar; the control sits in the MIDDLE with a crumb surviving on either side,
    // which is the whole difference in which end gives way; and the panel is offset to sit under
    // that control rather than pinned to an edge — the arithmetic the component does to place it.
    //
    // The ellipsis is the only filled element, so the subject of the card is what folded. The last
    // crumb is the darkest text: it is the page you are on, and keeping it is half the point.
    const chev = `<svg width="4" height="7" viewBox="0 0 6 10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none;color:var(--muted)"><path d="m1 1 4 4-4 4"/></svg>`
    const dots = `<span style="display:flex;gap:1.5px;align-items:center">${[0, 1, 2]
      .map(() => `<span style="width:2px;height:2px;border-radius:999px;background:#fff"></span>`)
      .join("")}</span>`
    const more = `<span style="display:inline-flex;align-items:center;justify-content:center;flex:none;height:11px;width:14px;border-radius:3px;background:var(--accent)">${dots}</span>`
    const crumb = (text, color, weight) =>
      `<span style="flex:none;font-size:7px;font-weight:${weight};color:${color};white-space:nowrap">${text}</span>`
    const trail = `<span style="display:flex;align-items:center;gap:2.5px;width:100%;overflow:hidden">${crumb(
      "Home",
      "var(--muted)",
      500
    )}${chev}${more}${chev}${crumb("Invoice", "var(--ink)", 650)}</span>`
    const row = (text, on) =>
      `<span style="display:block;font-size:6.5px;line-height:1.15;padding:1.5px 3px;border-radius:2.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${
        on ? "background:color-mix(in srgb,var(--accent) 20%,transparent);color:var(--ink)" : "color:var(--muted)"
      }">${text}</span>`
    // 26px is where the control sits after the root and its chevron, so the panel hangs under it.
    const panel = `<span style="box-sizing:border-box;margin-inline-start:26px;width:52px;display:flex;flex-direction:column;gap:1px;padding:2px;border:1px solid var(--line);border-radius:4px;background:var(--surface)">${row(
      "Workspaces",
      true
    )}${row("Acme Corp", false)}</span>`
    return `<div style="display:flex;flex-direction:column;align-items:flex-start;gap:4px;width:100%">${trail}${panel}</div>`
  })(),
  "tab-scroller": (() => {
    // width:100%, never a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets and anything wider is clipped on the right.
    //
    // The card has to be told apart from three neighbours, and the component's own silhouette does
    // it. Against `segmented-control`, which is also a row of choices: these tabs are not pills in
    // a filled track — they sit on a baseline and the selected one is marked by an underline, which
    // is what a tab is. Against `toolbar-overflow`, which also ends in a control: the control is a
    // chevron rather than three dots, and nothing is folded into a panel, so there is no second row.
    // Against `scroll-shadow`, which also says "there is more this way": the edge is a hard button
    // rather than a soft fade, and there is a selected item at all — a fade has nothing to keep in
    // view.
    //
    // The underline is the only accent on the card, so the subject is the selection rather than the
    // arrow: this component exists to keep that underlined tab on screen. The third tab is cut by
    // the row's own `overflow:hidden` and the arrow is painted over the cut on an opaque background,
    // which is exactly how it is laid out in the component — overlaid rather than beside the strip,
    // so appearing cannot change the width that decided it was needed.
    const chev = `<svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>`
    const tab = (text, on) =>
      `<span style="position:relative;flex:none;padding:0 1px 3px;font-size:7.5px;line-height:1.1;white-space:nowrap;color:${
        on ? "var(--ink)" : "var(--muted)"
      };font-weight:${on ? 700 : 500}">${text}${
        on
          ? `<span style="position:absolute;inset-inline:0;bottom:0;height:1.5px;border-radius:999px;background:var(--accent)"></span>`
          : ""
      }</span>`
    const arrow = `<span style="position:absolute;top:0;bottom:0;right:0;display:flex;align-items:center;justify-content:center;width:12px;background:var(--bg);color:var(--ink)">${chev}</span>`
    // The labels are chosen by arithmetic rather than by eye, because getting this backwards is the
    // one way this card can lie: a thumbnail whose underlined tab vanishes under the arrow says the
    // opposite of what the component does. Measured at this font in the real 82px box — "Logs"
    // 20.23 plain, "Usage" 26.83 bold, a 5px gap — the selected tab ends at 52.06 and the chevron
    // starts at 70, so it clears by ~18px, which is the gutter the component keeps. "Members" is
    // 37.22 and starts at 57.06, so it runs under the arrow and is cut by the row at 82: the tab
    // that is sacrificed is the unselected one, which is the whole claim.
    const strip = `<span style="position:relative;display:block;width:100%;border-bottom:1px solid var(--line)"><span style="display:flex;align-items:flex-end;gap:5px;width:100%;overflow:hidden">${tab(
      "Logs",
      false
    )}${tab("Usage", true)}${tab("Members", false)}</span>${arrow}</span>`
    return `<div style="display:flex;flex-direction:column;gap:4px;width:100%">${strip}</div>`
  })(),
  "permission-matrix": (() => {
    // width:100%, not a pixel width — `.preview` is a 104px border-box with 10px of padding and a
    // 1px border, so 82px is all the content gets and anything wider is clipped on the right.
    //
    // The card has to say "two lists crossing", and then say the thing that makes this component
    // more than a table of checkboxes: that a tick can be filled or hollow. nested-checkbox's
    // thumbnail is the other card here with checkbox states on it and it is a *tree* — indented
    // rows, a dash on the parent — while this one is a square of cells with a label column and a
    // header row, which is the shape nobody confuses with a list. The hollow tick is the second
    // half: it is the cell that is granted by a requirement or by inheritance, the one a press
    // refuses, and without it this reads as any grid of checkboxes.
    //
    // 3 × 3 is the smallest grid where a column can be partly on, which is what makes the
    // header's own tri-state tick mean something rather than look like a fourth row.
    const CELL = 11
    const GAP = 4
    const box = (fill) => {
      const base = `display:block;box-sizing:border-box;width:${CELL}px;height:${CELL}px;border-radius:2px`
      if (fill === "on") return `<span style="${base};background:var(--accent)"></span>`
      // The hollow one: the component draws a derived grant as an outline over a wash rather than a
      // solid box, so the two kinds of "granted" are told apart without reading the tooltip.
      if (fill === "via")
        return `<span style="${base};border:1.5px solid var(--accent);background:color-mix(in srgb,var(--accent) 20%,transparent)"></span>`
      return `<span style="${base};border:1px solid var(--line)"></span>`
    }
    const label = (w) =>
      `<span style="display:block;width:${w}px;height:5px;border-radius:2px;background:color-mix(in srgb,var(--ink) 34%,transparent)"></span>`
    const LABEL_W = 20
    const row = (w, cells) =>
      `<span style="display:flex;align-items:center;gap:${GAP}px;width:100%"><span style="display:flex;justify-content:flex-end;width:${LABEL_W}px">${label(
        w
      )}</span>${cells.map(box).join("")}</span>`
    // The header line carries the column select-alls, and the middle one is the tri-state: its
    // column below is on, hollow, on — partly granted — so a dash is the only honest mark for it.
    const dash = `<span style="display:block;box-sizing:border-box;width:${CELL}px;height:${CELL}px;border-radius:2px;background:var(--accent);position:relative"><span style="position:absolute;left:2px;right:2px;top:50%;height:1.5px;margin-top:-0.75px;background:var(--bg)"></span></span>`
    const head = `<span style="display:flex;align-items:center;gap:${GAP}px;width:100%"><span style="width:${LABEL_W}px"></span>${box(
      "on"
    )}${dash}${box("off")}</span>`
    // 20 + 4 + 3 × 11 + 2 × 4 = 65px wide inside an 82px box, so nothing reaches the clip.
    return `<div style="display:flex;flex-direction:column;gap:${GAP}px;width:100%">${head}${row(
      18,
      ["on", "on", "off"]
    )}${row(14, ["on", "via", "off"])}${row(20, ["via", "via", "off"])}</div>`
  })(),
  // Six times in two columns under a day, one of them filled and two of them struck out.
  //
  // The card has to say "pick a time from what is left", and the time cards already on this page
  // say other things: time-input is one field with a caret in it, weekly-hours is a column of day
  // rows with a span beside each, month-picker is a grid behind arrows, date-range-preset is a
  // huddle of wrapped labels, recurrence-input opens with a sentence. Only this one is a set of
  // equal times offered as choices, and the thing none of the others can show is a time that is
  // *gone* — availability already spent, which is the whole problem the component exists for. So
  // two of the six are struck through, one is taken, and the count is legible without reading:
  // three free out of six.
  //
  // Struck through with `text-decoration` rather than an overlaid rule, because the text is really
  // there at 7px and the browser puts the line where the glyphs are. Dashed in `var(--muted)` and
  // not `var(--line)`: the roadmap records a dashed `--line` border nearly vanishing in light mode
  // on csv-column-mapper, and "this one is out" is half of what the card says.
  //
  // The caption carries the zone as well as the day, which no other card does and which is the
  // other half of this component — but as 7px monospace under a grid, not as a field, so it does
  // not read as timezone-select's silhouette.
  //
  // width:100%, not a pixel width: `.preview` is a 104px border-box with 10px of padding and a 1px
  // border, so the content gets 82px and anything wider is clipped on the right.
  "time-slot-picker": (() => {
    const chip = (time, state) => {
      const base =
        "display:flex;align-items:center;justify-content:center;flex:1;min-width:0;height:13px;border-radius:3px;box-sizing:border-box;font:7px ui-monospace,monospace;white-space:nowrap"
      const skin =
        state === "on"
          ? "background:var(--accent);border:1px solid var(--accent);color:#fff"
          : state === "gone"
            ? "border:1px dashed var(--muted);color:var(--muted);text-decoration:line-through"
            : "border:1px solid var(--line);color:var(--ink)"
      return `<span style="${base};${skin}">${time}</span>`
    }
    const row = (left, right) =>
      `<span style="display:flex;gap:4px;width:100%;box-sizing:border-box">${chip(
        ...left
      )}${chip(...right)}</span>`
    return `<div style="display:flex;flex-direction:column;gap:4px;width:100%;box-sizing:border-box"><span style="font:7px ui-monospace,monospace;color:var(--muted);white-space:nowrap">Fri 20 \u00b7 JST</span>${row(
      ["9:00", "off"],
      ["9:30", "on"]
    )}${row(["10:00", "gone"], ["10:30", "off"])}${row(["11:00", "gone"], ["11:30", "off"])}</div>`
  })(),
  // width:100%, not a pixel width: `.preview` is a 104px border-box with 10px of padding and a 1px
  // border, so only 82px is usable and a 104px child is clipped by 11px on the right.
  //
  // Japan is the country drawn here because its form is the one that makes the point: the postal
  // code comes first, the prefecture second, and there is no city field at all. A preview showing
  // street/city/state/zip would look like every other address form and say nothing about why this
  // component exists.
  "address-input": (() => {
    const field = (label, accent) =>
      `<span style="display:flex;align-items:center;width:100%;box-sizing:border-box;height:12px;padding:0 4px;border:1px solid ${
        accent ? "var(--accent)" : "var(--line)"
      };border-radius:3px;background:var(--surface)"><span style="font:7px ui-monospace,monospace;line-height:1;color:${
        accent ? "var(--ink)" : "var(--muted)"
      };white-space:nowrap">${label}</span></span>`
    const country = `<span style="display:flex;align-items:center;gap:3px;width:100%;box-sizing:border-box;height:12px;padding:0 4px;border:1px solid var(--line);border-radius:3px;background:var(--bg)"><span style="font:7px ui-monospace,monospace;line-height:1;color:var(--ink)">Japan</span><span style="margin-left:auto;width:0;height:0;border-left:3px solid transparent;border-right:3px solid transparent;border-top:3px solid var(--muted)"></span></span>`
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:3px;width:100%;box-sizing:border-box">${country}${field(
      "\u3012 150-0001",
      true
    )}${field("Prefecture", true)}${field("Address", false)}<span style="font:7px ui-monospace,monospace;line-height:1;color:var(--muted);text-align:center;white-space:nowrap">no city field</span></div>`
  })(),
  "name-input": (() => {
    // The one thing to show is that the family name comes first, so the boxes are labelled and the
    // reversed pair is the picture. Widths are 100% rather than 104px: .preview is a 104px
    // border-box carrying 10px of padding and a 1px border, so the content box is 82px and a
    // hard-coded 104 loses its right edge to overflow:hidden.
    const field = (label, value) =>
      `<span style="display:flex;align-items:center;gap:3px;width:100%;box-sizing:border-box;height:13px;padding:0 4px;border:1px solid var(--accent);border-radius:3px;background:var(--surface)"><span style="font:7px ui-monospace,monospace;line-height:1;color:var(--ink)">${label}</span><span style="font:7px ui-monospace,monospace;line-height:1;color:var(--muted);white-space:nowrap">${value}</span></span>`
    const single = `<span style="display:flex;align-items:center;gap:3px;width:100%;box-sizing:border-box"><span style="width:6px;height:6px;flex:none;border:1px solid var(--line);border-radius:2px;background:var(--bg)"></span><span style="font:7px ui-monospace,monospace;line-height:1;color:var(--muted);white-space:nowrap">one name</span></span>`
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:3px;width:100%;box-sizing:border-box">${field(
      "\u59d3",
      "Yamada"
    )}${field("\u540d", "Taro")}${single}<span style="font:7px ui-monospace,monospace;line-height:1;color:var(--muted);text-align:center;white-space:nowrap">family name first</span></div>`
  })(),
  "latlng-input": (() => {
    // Two axes and two notations are the whole component, so the picture is both: a latitude and a
    // longitude row carrying their own hemisphere letter, with the same latitude repeated
    // underneath in degrees-minutes-seconds. The crosshair is what keeps this card from reading as
    // one more pair of labelled text boxes next to address-input and name-input.
    //
    // Widths are 100% rather than 104px, for the reason name-input gives above: .preview is a
    // 104px border-box with 10px of padding and a 1px border, so the content box is 82px.
    const row = (label, value, letter) =>
      `<span style="display:flex;align-items:center;gap:2px;width:100%;box-sizing:border-box;height:13px;padding:0 3px;border:1px solid var(--accent);border-radius:3px;background:var(--surface)"><span style="font:6px ui-monospace,monospace;line-height:1;color:var(--muted);flex:none">${label}</span><span style="flex:1;min-width:0;font:7px ui-monospace,monospace;line-height:1;color:var(--ink);text-align:right;font-variant-numeric:tabular-nums">${value}</span><span style="flex:none;font:6px ui-monospace,monospace;line-height:1;color:var(--accent);font-weight:600">${letter}</span></span>`
    const crosshair = `<svg width="13" height="13" viewBox="0 0 16 16" style="flex:none;display:block"><circle cx="8" cy="8" r="5" fill="none" stroke="var(--accent)" stroke-width="1.2"/><path d="M8 0.5v3M8 12.5v3M0.5 8h3M12.5 8h3" stroke="var(--muted)" stroke-width="1.2"/><circle cx="8" cy="8" r="1.3" fill="var(--accent)"/></svg>`
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:3px;width:100%;box-sizing:border-box">${crosshair}${row(
      "lat",
      "35.6895",
      "N"
    )}${row(
      "lng",
      "139.6917",
      "E"
    )}<span style="font:6px ui-monospace,monospace;line-height:1;color:var(--muted);text-align:center;white-space:nowrap">35\u00b041'22.2"N</span></div>`
  })(),
  "ip-input": (() => {
    // The prefix is the component, so the picture is the prefix: an address with its /8 beside it,
    // and underneath it the thirty-two bits with the first eight of them filled. That bar is the
    // thing no other card on this page has \u2014 the rows of labelled boxes next to it (address-input,
    // name-input, latlng-input) all look alike from a thumbnail's distance \u2014 and it is also the
    // one fact the field exists to tell you, since /8 and /16 differ by one character and by
    // 16,711,680 hosts.
    //
    // Widths are 100% rather than 104px, for the reason latlng-input gives above: .preview is a
    // 104px border-box with 10px of padding and a 1px border, so the content box is 82px. The bar
    // is 16 segments of two bits each with flex:1, so nothing in here carries a pixel width that
    // could add up past 82.
    const SEGMENTS = 16
    const filled = 4 // /8 of 32 bits, at two bits a segment
    const bar = Array.from(
      { length: SEGMENTS },
      (_, i) =>
        `<span style="flex:1;height:7px;border-radius:1px;background:${
          i < filled ? "var(--accent)" : "var(--muted)"
        };opacity:${i < filled ? "1" : "0.3"}"></span>`
    ).join("")
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:4px;width:100%;box-sizing:border-box"><span style="display:flex;align-items:center;gap:2px;width:100%;box-sizing:border-box;height:14px;padding:0 3px;border:1px solid var(--accent);border-radius:3px;background:var(--surface)"><span style="flex:1;min-width:0;font:8px ui-monospace,monospace;line-height:1;color:var(--ink);font-variant-numeric:tabular-nums">10.0.0.0</span><span style="flex:none;font:8px ui-monospace,monospace;line-height:1;color:var(--accent);font-weight:600">/8</span></span><span style="display:flex;gap:1px;width:100%;box-sizing:border-box">${bar}</span><span style="font:6px ui-monospace,monospace;line-height:1;color:var(--muted);text-align:center;white-space:nowrap">16,777,216 addresses</span></div>`
  })(),
  "semver-input": (() => {
    // The component turns an operator into a half-open interval, so the picture is that interval:
    // the caret in a box, and under it the span it expands to — a filled cap on the left because
    // the lower bound is inclusive, and an open bracket on the right because the upper bound is
    // not. That asymmetry is the one fact `^1.2.3` does not look like it contains, and it is a
    // shape no other card on this page draws: the fields beside it (unit-input, number-range-input,
    // ip-input) are all boxes and bars with matching ends.
    //
    // Widths are 100% rather than 104px, for the reason ip-input gives above: .preview is a 104px
    // border-box with 10px of padding and a 1px border, so the content box is 82px. The only fixed
    // widths here are the two 3px caps and the 1px rule between them, all inside a flex row whose
    // middle is flex:1, so nothing adds up past 82.
    const cap = (filled) =>
      `<span style="flex:none;width:3px;height:9px;border-radius:1px;background:var(--accent);opacity:${
        filled ? "1" : "0.35"
      }"></span>`
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:4px;width:100%;box-sizing:border-box"><span style="display:flex;align-items:center;width:100%;box-sizing:border-box;height:14px;padding:0 3px;border:1px solid var(--accent);border-radius:3px;background:var(--surface)"><span style="font:8px ui-monospace,monospace;line-height:1;color:var(--accent);font-weight:600">^</span><span style="font:8px ui-monospace,monospace;line-height:1;color:var(--ink);font-variant-numeric:tabular-nums">1.2.3</span></span><span style="display:flex;align-items:center;width:100%;box-sizing:border-box">${cap(
      true
    )}<span style="flex:1;min-width:0;height:1px;background:var(--muted);opacity:0.5"></span>${cap(
      false
    )}</span><span style="display:flex;justify-content:space-between;width:100%;box-sizing:border-box;font:6px ui-monospace,monospace;line-height:1;color:var(--muted);font-variant-numeric:tabular-nums"><span>&ge;1.2.3</span><span>&lt;2.0.0</span></span></div>`
  })(),
  "focus-trap": (() => {
    // Containment is the component, so the picture is a boundary: a dashed page with a solid box
    // inside it, three tab stops in the box with the first one lit, and an arrow leaving the last
    // stop and coming back to the first instead of carrying on past the edge. The dashed outer
    // rectangle is what no other card on this page has — the rows of labelled boxes beside it all
    // read alike from a thumbnail's distance — and the returning arrow is the one fact the
    // component exists to assert.
    //
    // Widths are 100% rather than 104px, for the reason ip-input gives above: .preview is a 104px
    // border-box with 10px of padding and a 1px border, so the content box is 82px. The only fixed
    // width in here is the 11px arrow; with 6px of padding, 2px of borders and a 3px gap that is
    // 22px, and the box beside it is flex:1, so nothing adds up past 82.
    const stop = (lit) =>
      `<span style="height:5px;border-radius:1px;background:var(--${
        lit ? "accent" : "muted"
      });opacity:${lit ? "1" : "0.35"}"></span>`
    const loop = `<svg width="11" height="30" viewBox="0 0 11 30" style="flex:none;display:block"><path d="M3 5H7a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H3" fill="none" stroke="var(--accent)" stroke-width="1.2"/><path d="M5.5 2.5 3 5l2.5 2.5" fill="none" stroke="var(--accent)" stroke-width="1.2"/></svg>`
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:3px;width:100%;box-sizing:border-box"><span style="display:flex;align-items:center;gap:3px;width:100%;box-sizing:border-box;padding:3px;border:1px dashed var(--muted);border-radius:3px"><span style="flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:4px;box-sizing:border-box;height:30px;padding:0 4px;border:1px solid var(--accent);border-radius:2px;background:var(--surface)">${stop(
      true
    )}${stop(false)}${stop(false)}</span>${loop}</span><span style="font:6px ui-monospace,monospace;line-height:1;color:var(--muted);text-align:center;white-space:nowrap">Tab stays inside</span></div>`
  })(),
  "undo-redo": (() => {
    // The component is a position on a line of states, so the picture is that line: the steps
    // already taken as filled dots, the present as a ring, and the undone steps ahead of it as
    // faint dots on a dashed stretch — the redo side, which the next edit throws away. Above it
    // the two buttons, so the card reads as undo and redo from a thumbnail's distance; no other
    // card on this page draws a timeline of states.
    //
    // Widths are 100% rather than 104px, for the reason ip-input gives above: .preview is a 104px
    // border-box with 10px of padding and a 1px border, so the content box is 82px. The buttons
    // are two 20px boxes and a 4px gap (44px); the line is dots of at most 7px between flex:1
    // connectors, so nothing in here adds up past 82.
    const arrow = (flip) =>
      `<svg width="10" height="10" viewBox="0 0 24 24" style="display:block${
        flip ? ";transform:scaleX(-1)" : ""
      }"><path d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
    const button = (flip) =>
      `<span style="display:flex;align-items:center;justify-content:center;width:20px;height:16px;box-sizing:border-box;border:1px solid var(--accent);border-radius:3px;background:var(--surface)">${arrow(
        flip
      )}</span>`
    const dot = (kind) =>
      kind === "present"
        ? `<span style="flex:none;width:7px;height:7px;box-sizing:border-box;border:2px solid var(--accent);border-radius:50%;background:var(--surface)"></span>`
        : `<span style="flex:none;width:5px;height:5px;border-radius:50%;background:var(--${
            kind === "past" ? "accent" : "muted"
          });opacity:${kind === "past" ? "1" : "0.35"}"></span>`
    const link = (ahead) =>
      `<span style="flex:1;min-width:0;height:0;border-top:1px ${ahead ? "dashed" : "solid"} var(--${
        ahead ? "muted" : "accent"
      });opacity:${ahead ? "0.5" : "1"}"></span>`
    const line = `${dot("past")}${link(false)}${dot("past")}${link(false)}${dot("past")}${link(false)}${dot(
      "present"
    )}${link(true)}${dot("future")}${link(true)}${dot("future")}`
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:5px;width:100%;box-sizing:border-box"><span style="display:flex;justify-content:center;gap:4px">${button(
      false
    )}${button(
      true
    )}</span><span style="display:flex;align-items:center;width:100%;box-sizing:border-box">${line}</span><span style="font:6px ui-monospace,monospace;line-height:1;color:var(--muted);text-align:center;white-space:nowrap">⌘Z · ⇧⌘Z</span></div>`
  })(),
  "url-input": (() => {
    // The component is the difference between what was typed and what is posted, so the picture is
    // that difference: a bare host in the box, and under it the URL the field stands behind with
    // the parts it supplied — the scheme in front and the slash behind — in the accent colour.
    // `https://` is also the one string that reads as "a URL" from a thumbnail's distance, which
    // the rows of labelled boxes beside it (ip-input, semver-input, name-input) do not.
    //
    // Widths are 100% rather than 104px, for the reason ip-input gives above: .preview is a 104px
    // border-box with 10px of padding and a 1px border, so the content box is 82px. The longest
    // line is "https://shop.io/" at 7px monospace, 16 characters of about 4.2px each (67px), and
    // nothing in here carries a pixel width at all.
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:4px;width:100%;box-sizing:border-box"><span style="display:flex;align-items:center;width:100%;box-sizing:border-box;height:14px;padding:0 3px;border:1px solid var(--accent);border-radius:3px;background:var(--surface)"><span style="font:8px ui-monospace,monospace;line-height:1;color:var(--ink)">shop.io</span></span><span style="display:flex;justify-content:center;width:100%;box-sizing:border-box;font:7px ui-monospace,monospace;line-height:1;white-space:nowrap"><span style="color:var(--accent);font-weight:600">https://</span><span style="color:var(--ink)">shop.io</span><span style="color:var(--accent);font-weight:600">/</span></span><span style="font:6px ui-monospace,monospace;line-height:1;color:var(--muted);text-align:center;white-space:nowrap">https assumed</span></div>`
  })(),
  "email-input": (() => {
    // The component's most visible move is the offer it makes beside a slip, so the picture is that
    // offer: a typed address with the misspelt provider, and under it the corrected domain in the
    // accent colour as the button the field shows. The @ is what reads as "email" from a
    // thumbnail's distance, and it sits in both lines.
    //
    // Widths are 100% rather than 104px, for the reason ip-input gives above: the content box is
    // 82px. The longest line is "taro@gmial.com" at 8px monospace, 14 characters of about 4.8px
    // each (67px) plus 6px of padding and 2px of border, and nothing in here carries a pixel width.
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:4px;width:100%;box-sizing:border-box"><span style="display:flex;align-items:center;width:100%;box-sizing:border-box;height:14px;padding:0 3px;border:1px solid var(--accent);border-radius:3px;background:var(--surface)"><span style="font:8px ui-monospace,monospace;line-height:1;color:var(--ink);white-space:nowrap">taro@gm<span style="text-decoration:underline wavy var(--muted)">ia</span>l.com</span></span><span style="font:6px ui-monospace,monospace;line-height:1;color:var(--muted);text-align:center;white-space:nowrap">did you mean</span><span style="display:flex;justify-content:center;width:100%;box-sizing:border-box"><span style="font:7px ui-monospace,monospace;line-height:1;white-space:nowrap;padding:2px 4px;border:1px solid var(--line);border-radius:3px;background:var(--surface)"><span style="color:var(--ink)">taro@</span><span style="color:var(--accent);font-weight:600">gmail.com</span></span></span></div>`
  })(),
  "username-input": (() => {
    // The two verdicts that make the component: a handle with the @ prefix inside the box and "available"
    // under it, then a look-alike refused by the name of its alphabet. The @ reads as "handle" from a
    // thumbnail's distance; the second line is the part a regex field never says.
    //
    // Widths are 100% for the reason ip-input gives: the content box is 82px. The longest line is
    // "а is Cyrillic" at 6px monospace, 13 characters of about 3.6px each (47px), and nothing in here
    // carries a pixel width.
    const line = (mark, color, text) =>
      `<span style="display:flex;align-items:center;gap:3px;font:6px ui-monospace,monospace;line-height:1;white-space:nowrap;color:${color}"><span style="font-weight:700">${mark}</span><span style="color:var(--muted)">${text}</span></span>`
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:4px;width:100%;box-sizing:border-box"><span style="display:flex;align-items:center;gap:1px;width:100%;box-sizing:border-box;height:14px;padding:0 3px;border:1px solid var(--accent);border-radius:3px;background:var(--surface)"><span style="font:8px ui-monospace,monospace;line-height:1;color:var(--muted)">@</span><span style="font:8px ui-monospace,monospace;line-height:1;color:var(--ink)">taro</span></span>${line(
      "✓",
      "var(--accent)",
      "available"
    )}<span style="height:1px;background:var(--line)"></span><span style="display:flex;align-items:center;gap:1px;width:100%;box-sizing:border-box;height:14px;padding:0 3px;border:1px solid var(--line);border-radius:3px;background:var(--surface)"><span style="font:8px ui-monospace,monospace;line-height:1;color:var(--muted)">@</span><span style="font:8px ui-monospace,monospace;line-height:1;color:var(--ink)"><span style="text-decoration:underline wavy var(--muted)">а</span>dmin</span></span>${line(
      "✕",
      "var(--ink)",
      "а is Cyrillic"
    )}</div>`
  })(),
  "key-value-editor": (() => {
    // Three rows of name and value, which is what makes it read as an env/headers screen from a
    // thumbnail's distance: a secret masked by default, a plain value in clear, and the same name
    // again outlined in the accent colour with the verdict under it — the check that two inputs in
    // a row never make.
    //
    // Widths are 100% for the reason ip-input gives: the content box is 82px. The cells share it
    // 5:4 after two 2px gaps, so the name cell is about 44px; "API_KEY" at 6px monospace is 7
    // characters of about 3.6px (25px) plus 4px of padding and 2px of border, and nothing in here
    // carries a pixel width.
    const cell = (text, flex, border) =>
      `<span style="flex:${flex} 1 0;min-width:0;display:flex;align-items:center;height:12px;padding:0 2px;box-sizing:border-box;border:1px solid ${border};border-radius:2px;background:var(--surface);font:6px ui-monospace,monospace;line-height:1;white-space:nowrap;overflow:hidden;color:var(--ink)">${text}</span>`
    const row = (name, value, border = "var(--line)") =>
      `<span style="display:flex;gap:2px;width:100%;box-sizing:border-box">${cell(name, 5, border)}${cell(value, 4, "var(--line)")}</span>`
    return `<div style="display:flex;flex-direction:column;align-items:stretch;gap:3px;width:100%;box-sizing:border-box">${row(
      "API_KEY",
      "••••••"
    )}${row("PORT", "3000")}${row(
      "PORT",
      "8080",
      "var(--accent)"
    )}<span style="font:6px ui-monospace,monospace;line-height:1;color:var(--muted);text-align:center;white-space:nowrap">set twice</span></div>`
  })(),
  "install-command": (() => {
    // The four manager names as a tab strip with one underlined, over the command already translated
    // for it — "pnpm add -D" rather than "npm install -D" is the thing a thumbnail can say about this
    // component that it cannot say about code-block.
    //
    // Widths are 100% for the reason ip-input gives: the content box is 82px. The tab strip is the
    // widest line: 14 characters at 6px monospace (about 3.6px each, 50px) plus 1.5px of padding on
    // each side of four tabs (12px) and three 2px gaps (6px), 68px in all. The command line is
    // "pnpm add -D zod" at 6.5px, 15 characters of about 3.9px (59px) plus 6px of padding and 2px of
    // border. Nothing in here carries a pixel width.
    const tab = (name, on) =>
      `<span style="padding:0 1.5px 2px;font:6px ui-monospace,monospace;line-height:1;white-space:nowrap;border-bottom:1px solid ${on ? "var(--accent)" : "transparent"};color:${on ? "var(--ink)" : "var(--muted)"}">${name}</span>`
    return `<div style="display:flex;flex-direction:column;align-items:stretch;width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:3px;background:var(--surface);overflow:hidden"><span style="display:flex;gap:2px;padding:3px 2px 0;border-bottom:1px solid var(--line)">${tab(
      "npm",
      false
    )}${tab("pnpm", true)}${tab("yarn", false)}${tab(
      "bun",
      false
    )}</span><span style="display:flex;align-items:center;padding:5px 3px;font:6.5px ui-monospace,monospace;line-height:1;white-space:nowrap;color:var(--ink)">pnpm add -D zod</span></div>`
  })(),
}
// A component with no PREVIEWS entry still gets a card; it gets the generic box. That fallback is
// what makes the omission invisible, so the two strings it is built from are shared with
// scripts/verify-registry.mjs, which reads them back off the generated page and warns.
const preview = (name) =>
  `${PREVIEW_OPEN}${PREVIEWS[name] || `${PREVIEW_PLACEHOLDER}${ICON.box}</span>`}</div>`

const cards = items
  .map((it) => {
    const cmd = `npx shadcn@latest add ${BASE}/r/${it.name}.json`
    const composes =
      Array.isArray(it.registryDependencies) && it.registryDependencies.length
        ? `<span class="dep">composes ${it.registryDependencies.map(esc).join(", ")}</span>`
        : ""
    return `      <article class="card" id="${cardId(it.name)}">
        ${preview(it.name)}
        <div class="card-body">
          <div class="card-head">
            <h3>${esc(it.title || it.name)}</h3>
            ${composes}
          </div>
          <div class="desc-wrap">
            <p class="desc">${esc(it.description || "")}</p>
            <button type="button" class="desc-more" aria-label="Read the full description of ${esc(it.title || it.name)}">… more</button>
          </div>
          <div class="cmd">
            <code>${esc(cmd)}</code>
            <button type="button" class="copy" data-cmd="${esc(cmd)}" aria-label="Copy install command">copy</button>
          </div>
        </div>
      </article>`
  })
  .join("\n")

const first = items[0]?.name || "copy-button"
const heroCmd = `npx shadcn@latest add ${BASE}/r/${first}.json`
const nsConfig = `{ "registries": { "@pulld": "${BASE}/r/{name}.json" } }`

// Buy buttons point at our own /go/* redirect, never at buy.polar.sh directly: the click is
// logged there before the hop, and crawlers stop at it instead of opening a Polar checkout
// session. rel="nofollow" keeps well-behaved crawlers from following it at all. The Polar URLs
// themselves live in wrangler.toml [vars], read by functions/go/[target].js.
const PRO_PRICE = process.env.PRO_PRICE || "$39"
const PRO_CHECKOUT = "/go/pro"

const SEARCH_PRICE = process.env.SEARCH_PRICE || "$19"
const SEARCH_CHECKOUT = "/go/search"
const searchSection = `
    <h2>Hosted service</h2>
    <div class="grid">
      <article class="card search">
        <div class="preview"><span class="pv-search">${ICON.search}</span></div>
        <div class="card-body">
          <div class="card-head"><h3>pulld Search <span class="badge">${esc(SEARCH_PRICE)}/mo</span></h3></div>
          <p>Hosted semantic search — index your content and get typo-tolerant, meaning-based results. Drop it into the command palette's <code>source</code>; nothing to run.</p>
          <a class="buy" rel="nofollow" href="${esc(SEARCH_CHECKOUT)}">Subscribe — ${esc(SEARCH_PRICE)}/mo</a>
          <p class="note" style="margin:10px 0 0;font-size:13px">Already subscribed? <a href="${BASE}/account">Get your keys →</a></p>
        </div>
      </article>
    </div>
`
let proSection = ""
const proRegPath = join(ROOT, "pro", "registry.json")
if (existsSync(proRegPath)) {
  const proItems = JSON.parse(readFileSync(proRegPath, "utf8")).items ?? []
  if (proItems.length) {
    const proCards = proItems
      .map((it) => {
        const cmd = `npx shadcn@latest add "${BASE}/r/pro/${it.name}.json?key=YOUR_KEY"`
        const deps =
          Array.isArray(it.registryDependencies) && it.registryDependencies.length
            ? `<span class="dep">composes ${it.registryDependencies.map(esc).join(", ")}</span>`
            : ""
        return `      <article class="card pro">
        ${preview(it.name)}
        <div class="card-body">
          <div class="card-head">
            <h3>${esc(it.title || it.name)} <span class="badge">PRO</span></h3>
            ${deps}
          </div>
          <div class="desc-wrap">
            <p class="desc">${esc(it.description || "")}</p>
            <button type="button" class="desc-more" aria-label="Read the full description of ${esc(it.title || it.name)}">… more</button>
          </div>
          <div class="cmd"><code>${esc(cmd)}</code></div>
          <a class="buy" rel="nofollow" href="${esc(PRO_CHECKOUT)}">Get a license — ${esc(PRO_PRICE)} one-time</a>
        </div>
      </article>`
      })
      .join("\n")
    // `id="pro"` is the anchor functions/_pro-gate.js's 402 body links to — the one call to action
    // somebody who just hit the Pro paywall is given. Without it the link lands at the top of a
    // 692 KB catalogue page rather than on the offer. The two sides are held together by
    // test/pro-license-link.test.mjs; the comment there explains why they cannot share a constant.
    proSection = `
    <h2 id="pro">Pro blocks</h2>
    <p class="lede" style="font-size:15px;margin-bottom:16px">Composed, opinionated blocks built from the free atoms — a license unlocks install. One-time, ${esc(PRO_PRICE)}.</p>
    <div class="grid">
${proCards}
    </div>
`
  }
}

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>pulld — components your AI coding agent installs by itself</title>
<meta name="description" content="An open shadcn-compatible component registry. Point any AI coding agent (Claude Code, Cursor, v0) at a component and it pulls it in." />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<style>
  :root{
    --bg:#fbfbfa; --surface:#ffffff; --ink:#1a1a1a; --muted:#6b6b6b;
    --line:#e7e7e4; --accent:#6d5efc; --code-bg:#f4f4f2;
  }
  @media (prefers-color-scheme:dark){
    :root{ --bg:#0f0f11; --surface:#17171a; --ink:#ececef; --muted:#9a9aa2;
      --line:#27272c; --accent:#8b7dff; --code-bg:#1e1e22; }
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);
    font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
    -webkit-font-smoothing:antialiased}
  .wrap{max-width:760px;margin:0 auto;padding:64px 24px 96px}
  .brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:20px;letter-spacing:-.02em}
  .dot{width:12px;height:12px;border-radius:3px;background:var(--accent)}
  h1{font-size:34px;line-height:1.15;letter-spacing:-.03em;margin:40px 0 12px}
  .lede{color:var(--muted);font-size:18px;margin:0 0 28px;max-width:60ch}
  code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13.5px}
  .hero-cmd{display:flex;align-items:center;gap:8px;background:var(--code-bg);
    border:1px solid var(--line);border-radius:10px;padding:12px 14px;overflow:auto}
  .hero-cmd code{white-space:nowrap}
  .note{color:var(--muted);font-size:14px;margin:14px 0 0}
  h2{font-size:14px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);
    margin:56px 0 16px;font-weight:600}
  .grid{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
  .card{display:flex;gap:16px;align-items:center;background:var(--surface);
    border:1px solid var(--line);border-radius:14px;padding:16px}
  .card-body{flex:1;min-width:0}
  .card-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;flex-wrap:wrap}
  .card h3{margin:0;font-size:17px;letter-spacing:-.01em}
  .dep{color:var(--accent);font-size:12px;font-weight:500;white-space:nowrap}
  .card p{color:var(--muted);font-size:14.5px;margin:6px 0 12px}
  /* Descriptions are written long on purpose — they are what an agent matches against — but at
     ~1400 characters each they made every card 4-7x taller than its 104px preview. Clamp to two
     lines so the row settles just above the preview, and open the full text in a dialog. The clamp
     is CSS only: the whole description stays in the DOM, so nothing an agent or crawler reads is
     lost. The height is fixed rather than capped so a short description leaves the row the same
     height as every other one. */
  .desc-wrap{position:relative;margin:6px 0 12px}
  .card p.desc{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;
    height:calc(2 * 1.6 * 14.5px);margin:0}
  /* Sits on the end of the clamped second line rather than on a row of its own — a row would cost
     another 31px on every card, which is most of the breathing room the clamp just bought. The
     gradient is the card's own background, so the trigger never lands on top of a word. */
  .desc-more{position:absolute;right:0;bottom:0;border:0;cursor:pointer;
    padding:0 0 0 30px;color:var(--accent);font:inherit;font-size:14.5px;line-height:1.6;
    background:linear-gradient(90deg,transparent,var(--surface) 26%)}
  .desc-more:hover{text-decoration:underline;text-underline-offset:2px}
  /* Hidden, not removed: a description short enough to need no dialog must not shift its card. */
  .desc-more.off{visibility:hidden}
  .cmd{display:flex;align-items:center;gap:8px;background:var(--code-bg);
    border:1px solid var(--line);border-radius:9px;padding:8px 10px;overflow:auto}
  .cmd code{white-space:nowrap;flex:1}
  .copy{flex:none;border:1px solid var(--line);background:transparent;color:var(--muted);
    border-radius:7px;padding:4px 10px;font-size:12px;cursor:pointer}
  .copy:hover{color:var(--ink);border-color:var(--accent)}
  .card.pro{border-color:color-mix(in srgb,var(--accent) 40%,var(--line))}
  .badge{display:inline-block;vertical-align:middle;background:var(--accent);color:#fff;
    font-size:10px;font-weight:700;letter-spacing:.06em;border-radius:5px;padding:2px 6px;margin-left:6px}
  .buy{display:inline-block;margin-top:12px;background:var(--accent);color:#fff;text-decoration:none;
    font-size:13.5px;font-weight:500;border-radius:8px;padding:8px 14px}
  .buy:hover{filter:brightness(1.08)}
  .preview{flex:none;width:104px;height:104px;display:flex;align-items:center;justify-content:center;
    gap:6px;flex-wrap:wrap;background:var(--bg);border:1px solid var(--line);border-radius:10px;
    padding:10px;overflow:hidden}
  .pv-ph{color:var(--muted);opacity:.55}
  .pv-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;
    border-radius:8px;border:1px solid var(--line);background:var(--surface);color:var(--muted)}
  .pv-btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:8px;
    border:1px solid var(--line);background:var(--surface);color:var(--ink);font-size:12.5px;font-weight:500}
  .pv-primary{background:var(--accent);color:#fff;border-color:transparent}
  .pv-danger{color:#dc2626;border-color:#dc2626}
  .pv-rec{width:7px;height:7px;border-radius:50%;background:#dc2626;flex:none}
  .pv-warn{color:#d97706}
  .pv-kbd{display:inline-flex;align-items:center;height:24px;padding:0 8px;border-radius:6px;
    border:1px solid var(--line);border-bottom-width:2px;background:var(--surface);font:12px ui-monospace,monospace;color:var(--muted)}
  .pv-spin{width:20px;height:20px;border:2px solid var(--line);border-top-color:var(--accent);border-radius:50%;
    display:inline-block;animation:pvspin .7s linear infinite}
  .pv-spin-on-primary{width:13px;height:13px;border-color:rgba(255,255,255,.45);border-top-color:#fff}
  @keyframes pvspin{to{transform:rotate(360deg)}}
  @media (prefers-reduced-motion:reduce){ .pv-spin{animation:none} }
  .pv-card{background:var(--surface);border:1px solid var(--line);border-radius:9px;padding:8px 10px}
  .pv-muted{color:var(--muted);font-size:10.5px}
  .pv-big{font-size:16px;font-weight:600;color:var(--ink);line-height:1.2}
  .pv-up{color:#16a34a;font-size:10.5px;font-weight:600}
  .pv-avs{display:flex}
  .pv-av{width:26px;height:26px;border-radius:50%;border:2px solid var(--surface);background:var(--accent);
    color:#fff;display:flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:600;margin-left:-9px}
  .pv-av:first-child{margin-left:0}
  .pv-more{background:var(--line);color:var(--muted)}
  .pv-input{display:flex;align-items:center;gap:6px;height:30px;padding:0 9px;border-radius:8px;
    border:1px solid var(--line);background:var(--surface);width:100%}
  .pv-dots{letter-spacing:2px;color:var(--ink);font-size:13px}
  .pv-hl{background:color-mix(in srgb,var(--accent) 26%,transparent);color:inherit;border-radius:3px}
  .pv-empty{display:flex;flex-direction:column;align-items:center;gap:4px;color:var(--muted);font-size:11px;
    border:1px dashed var(--line);border-radius:8px;padding:8px 12px}
  .pv-code{position:relative;font:11px ui-monospace,monospace;color:var(--ink);background:var(--surface);
    border:1px solid var(--line);border-radius:8px;padding:8px 26px 8px 9px}
  .pv-codecopy{position:absolute;top:6px;right:7px;color:var(--muted);display:inline-flex}
  .pv-dash{display:flex;flex-direction:column;gap:6px;width:100%}
  .pv-dbar{height:14px;border-radius:4px;background:var(--surface);border:1px solid var(--line)}
  .pv-drow{display:flex;gap:5px}
  .pv-drow span{flex:1;height:30px;border-radius:5px;background:var(--surface);border:1px solid var(--line)}
  .pv-drow span:first-child{border-color:color-mix(in srgb,var(--accent) 45%,var(--line))}
  .pv-toast{display:flex;align-items:center;gap:7px;width:100%;background:var(--surface);border:1px solid var(--line);
    border-radius:9px;padding:8px 10px;box-shadow:0 4px 14px rgba(0,0,0,.10);font-size:11.5px;color:var(--ink)}
  .pv-tok{color:#16a34a;display:inline-flex;flex:none}
  .pv-diff{width:96px;border:1px solid var(--line);border-radius:7px;overflow:hidden;
    font:9.5px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace}
  .pv-diff span{display:flex;gap:3px;padding:0 5px;color:var(--ink);white-space:nowrap}
  .pv-diff i{font-style:normal;width:5px;flex:none;color:var(--muted)}
  .pv-dif-del{background:color-mix(in srgb,#dc2626 13%,transparent)}
  .pv-dif-del i{color:#dc2626}
  .pv-dif-ins{background:color-mix(in srgb,#16a34a 15%,transparent)}
  .pv-dif-ins i{color:#16a34a}
  .pv-log{width:96px;border:1px solid var(--line);border-radius:7px;overflow:hidden;background:var(--code-bg);
    padding:5px 0;font:9.5px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace}
  .pv-log span{display:flex;gap:3px;padding:0 6px;color:var(--ink);white-space:nowrap}
  .pv-log i{font-style:normal;color:var(--muted)}
  .pv-log-g{color:#16a34a}
  .pv-log-r{color:#dc2626}
  .pv-log-d{color:var(--muted)}
  .pv-cron{width:96px;display:flex;flex-direction:column;align-items:flex-start;gap:5px}
  .pv-cron code{font:9.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--ink);
    background:var(--surface);border:1px solid var(--line);border-radius:5px;padding:1px 4px}
  .pv-cron b{font-size:10px;line-height:1.3;font-weight:600;color:var(--ink)}
  .pv-cron span{font:9px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--muted)}
  .pv-json{width:96px;display:flex;flex-direction:column;gap:2px;
    font:9px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
  .pv-json>span{display:flex;align-items:center;gap:3px;white-space:nowrap;color:var(--muted)}
  .pv-json b{font-weight:400;color:var(--ink)}
  .pv-json i{font-style:normal}
  .pv-json em{font-style:normal;opacity:.65}
  .pv-json-s{color:#16a34a}
  .pv-json-n{color:#2563eb}
  .pv-jsonin{width:100%;display:flex;flex-direction:column;gap:3px;
    font:9px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
  .pv-jsonin-f{display:flex;flex-direction:column;gap:1px;border:1px solid #dc2626;
    border-radius:5px;padding:3px 4px;background:var(--surface)}
  .pv-jsonin-f>span{display:flex;align-items:center;white-space:nowrap;color:var(--muted)}
  .pv-jsonin b{font-weight:400;color:var(--ink)}
  .pv-jsonin i{font-style:normal;color:#16a34a}
  .pv-jsonin em{font-style:normal;color:#2563eb}
  .pv-jsonin u{text-decoration:none;color:#dc2626;border-radius:1px;
    background:color-mix(in srgb,#dc2626 22%,transparent)}
  .pv-jsonin-car{width:1px;height:8px;margin-left:1px;background:var(--accent)}
  .pv-jsonin-e{color:#dc2626;font-size:8px;line-height:1.2}
  @media (prefers-color-scheme:dark){ .pv-rec{background:#f87171} .pv-danger{color:#f87171;border-color:#f87171} .pv-warn{color:#fbbf24} .pv-up{color:#4ade80} .pv-tok{color:#4ade80} .pv-net .i{color:#f87171} .pv-leave .h{color:#fbbf24} .pv-leave .go{background:#f87171;color:#1c1917} .pv-dif-del i{color:#f87171} .pv-dif-ins i{color:#4ade80} .pv-log-g{color:#4ade80} .pv-log-r{color:#f87171} .pv-json-s{color:#4ade80} .pv-json-n{color:#60a5fa} .pv-jsonin i{color:#4ade80} .pv-jsonin em{color:#60a5fa} .pv-jsonin u{color:#f87171;background:color-mix(in srgb,#f87171 26%,transparent)} .pv-jsonin-f{border-color:#f87171} .pv-jsonin-e{color:#f87171} }
  .pv-numbtn{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:6px;border:1px solid var(--line);color:var(--muted);font-size:13px}
  .pv-leave{width:104px;border:1px solid var(--line);border-radius:8px;background:var(--surface);
    padding:7px 8px 6px;display:flex;flex-direction:column;gap:4px}
  .pv-leave .h{display:flex;align-items:center;gap:4px;color:#d97706}
  .pv-leave b{font-size:9px;line-height:1.25;font-weight:600;color:var(--ink)}
  .pv-leave .b{font-size:8.5px;line-height:1.3;color:var(--muted)}
  .pv-leave .f{display:flex;gap:4px;justify-content:flex-end;margin-top:1px}
  .pv-leave .f span{font-size:8px;padding:2px 5px;border-radius:4px;white-space:nowrap}
  .pv-leave .keep{border:1px solid var(--line);color:var(--ink)}
  .pv-leave .go{background:#dc2626;color:#fff}
  .pv-idle{width:104px;border:1px solid var(--line);border-radius:8px;background:var(--surface);
    padding:6px 8px 5px;display:flex;flex-direction:column;gap:2px}
  .pv-idle .h{display:flex;align-items:center;gap:4px;color:var(--muted)}
  .pv-idle b{font-size:9px;line-height:1.25;font-weight:600;color:var(--ink)}
  .pv-idle .t{font:600 20px/1.1 ui-monospace,monospace;font-variant-numeric:tabular-nums;
    letter-spacing:-.02em;color:var(--ink)}
  .pv-idle .f{display:flex;gap:4px;justify-content:flex-end;margin-top:2px}
  .pv-idle .f span{font-size:8px;padding:2px 5px;border-radius:4px;white-space:nowrap}
  .pv-idle .out{border:1px solid var(--line);color:var(--muted)}
  .pv-idle .stay{background:var(--accent);color:var(--bg);font-weight:600}
  .pv-rc{display:grid;grid-template-columns:repeat(2,1fr);gap:2px 6px;width:104px}
  .pv-rc span{font:8.5px ui-monospace,monospace;letter-spacing:.02em;color:var(--ink);border-bottom:1px dashed var(--line);padding-bottom:1px}
  .pv-rc span.u{color:var(--muted);text-decoration:line-through}
  .pv-otp{display:flex;gap:5px}
  .pv-otp span{width:18px;height:24px;border:1px solid var(--line);border-radius:6px;display:flex;align-items:center;justify-content:center;font:13px ui-monospace,monospace;color:var(--ink);background:var(--surface)}
  .pv-date{gap:0;padding:0 7px;font:11px ui-monospace,monospace;color:var(--ink)}
  .pv-date i{color:var(--muted);font-style:normal;padding:0 1px}
  .pv-date .on{background:var(--accent);color:#fff;border-radius:3px;padding:0 2px}
  .pv-ampm{color:var(--muted);font-size:9.5px;letter-spacing:.03em;padding-left:4px}
  .pv-tag{display:inline-flex;align-items:center;height:18px;padding:0 7px;border-radius:5px;background:var(--accent);color:#fff;font-size:11px;font-weight:500}
  .pv-seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;background:var(--surface);padding:2px}
  .pv-seg span{font-size:11.5px;padding:3px 9px;border-radius:6px;color:var(--muted)}
  .pv-seg .on{background:var(--accent);color:#fff}
  .pv-steps{display:flex;align-items:center}
  .pv-steps .d{width:20px;height:20px;border-radius:50%;display:flex;align-items:center;justify-content:center;
    font-size:10.5px;font-weight:600;border:1px solid var(--line);color:var(--muted);background:var(--surface)}
  .pv-steps .d.on{background:var(--accent);border-color:transparent}
  .pv-steps .d.cur{border-color:var(--accent);color:var(--accent)}
  .pv-steps i{width:12px;height:2px;background:var(--line)}
  .pv-timeline{display:grid;grid-template-columns:auto 1fr;gap:7px}
  .pv-timeline .d{width:9px;height:9px;border-radius:50%;border:2px solid var(--line);background:var(--surface)}
  .pv-timeline .d.on{background:var(--accent);border-color:var(--accent)}
  .pv-timeline .b{height:6px;border-radius:3px;background:var(--line)}
  .pv-annc{display:flex;align-items:center;gap:6px;width:100%;border-radius:8px;padding:6px 8px;font-size:11px;color:var(--ink);
    background:color-mix(in srgb,var(--accent) 12%,var(--surface));border:1px solid color-mix(in srgb,var(--accent) 30%,var(--line))}
  .pv-annc .x{margin-left:auto;color:var(--muted)}
  .pv-net{display:flex;align-items:center;gap:5px;width:100px;box-sizing:border-box;border-radius:8px;padding:7px;
    font-size:9.5px;line-height:1.2;color:var(--ink);white-space:nowrap;
    background:color-mix(in srgb,#dc2626 10%,var(--surface));border:1px solid color-mix(in srgb,#dc2626 30%,var(--line))}
  .pv-net .i{color:#dc2626;display:inline-flex;flex:none}
  .pv-net .r{margin-left:auto;color:var(--muted);text-decoration:underline;text-underline-offset:2px}
  .card.search{border-color:color-mix(in srgb,var(--accent) 40%,var(--line));
    background:color-mix(in srgb,var(--accent) 6%,var(--surface))}
  .pv-search{color:var(--accent);display:inline-flex}
  .pv-search svg{width:30px;height:30px}
  footer{margin-top:64px;color:var(--muted);font-size:13px;border-top:1px solid var(--line);padding-top:20px}
  a{color:var(--accent)}
  .pp-trigger{display:inline-flex;align-items:center;gap:8px;margin-top:22px;background:var(--surface);
    border:1px solid var(--line);color:var(--muted);border-radius:10px;padding:11px 15px;font-size:14px;cursor:pointer}
  .pp-trigger:hover{border-color:var(--accent);color:var(--ink)}
  .pp-kbd2{border:1px solid var(--line);border-bottom-width:2px;border-radius:6px;padding:1px 6px;font:12px ui-monospace,monospace}
  .pp-overlay{position:fixed;inset:0;z-index:200;background:rgba(0,0,0,.45);display:flex;align-items:flex-start;
    justify-content:center;padding:12vh 16px}
  .pp-overlay[hidden]{display:none}
  .pp-modal{position:relative;width:100%;max-width:560px;background:var(--surface);border:1px solid var(--line);
    border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.3);overflow:hidden}
  .pp-close{position:absolute;top:9px;right:9px;width:28px;height:28px;border:none;background:transparent;
    color:var(--muted);font-size:15px;line-height:1;border-radius:7px;cursor:pointer;z-index:1}
  .pp-close:hover{background:var(--code-bg);color:var(--ink)}
  .pp-input2{width:100%;border:none;border-bottom:1px solid var(--line);background:transparent;color:var(--ink);
    font-size:16px;padding:16px 18px;outline:none}
  .pp-results{list-style:none;margin:0;padding:6px;max-height:48vh;overflow:auto}
  .pp-item{padding:10px 12px;border-radius:9px;cursor:pointer}
  .pp-item.on{background:var(--accent);color:#fff}
  .pp-item.on .pp-s{color:rgba(255,255,255,.82)}
  .pp-l{font-size:14.5px;font-weight:500}
  .pp-s{font-size:12.5px;color:var(--muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .pp-empty{padding:14px 12px;color:var(--muted);font-size:13.5px}
  .pp-foot{border-top:1px solid var(--line);padding:8px 14px;font-size:11.5px;color:var(--muted)}
  .card.flash{outline:2px solid var(--accent);outline-offset:3px}
  /* Full-description dialog. Shares the palette's overlay so both modals feel like one thing;
     wider and scrollable, because this one is here to be read. Declared after .pp-modal so the
     scroll override wins. */
  .dd-modal{max-width:640px;max-height:78vh;overflow:auto;padding:24px 26px 26px}
  /* The page's h2 is an uppercase muted section label; this heading is a component name, so every
     one of those inherited properties has to be undone. */
  .dd-title{margin:0 34px 12px 0;font-size:19px;letter-spacing:-.01em;text-transform:none;
    color:var(--ink);font-weight:600}
  .dd-body{margin:0;color:var(--muted);font-size:15px;line-height:1.75}
</style>
</head>
<body>
  <main class="wrap">
    <div class="brand"><span class="dot" aria-hidden="true"></span> pulld</div>
    <h1>Components your AI coding agent installs by itself.</h1>
    <p class="lede">An open, shadcn-compatible component registry. Point Claude Code, Cursor, or v0 at a component and it pulls it straight into your project — typed, accessible, theme-aware.</p>
    <div class="hero-cmd">
      <code>${esc(heroCmd)}</code>
      <button type="button" class="copy" data-cmd="${esc(heroCmd)}" aria-label="Copy install command">copy</button>
    </div>
    <p class="note">Works with the shadcn CLI &amp; MCP. ${items.length} free components, growing.</p>
    <p class="note" style="margin-top:18px">Or add the <code>@pulld</code> namespace once in <code>components.json</code>, then install by name (<code>@pulld/${esc(first)}</code>):</p>
    <div class="hero-cmd" style="margin-top:8px">
      <code>${esc(nsConfig)}</code>
      <button type="button" class="copy" data-cmd="${esc(nsConfig)}" aria-label="Copy registry config">copy</button>
    </div>

    <button type="button" id="pp-open" class="pp-trigger">Search components by meaning <span class="pp-kbd2">⌘K</span></button>
    <p class="note" style="margin-top:8px;font-size:13px">This search is <a href="${BASE}/account">pulld Search</a> running on this page — try “let users switch to dark mode” or “copy text to clipboard”.</p>

    <h2>Components</h2>
    <div class="grid">
${cards}
    </div>
${searchSection}
${proSection}
    <footer>
      MIT-licensed · every component is type-checked, built, and verified before it ships.
    </footer>
  </main>
  <div id="pp-overlay" class="pp-overlay" hidden>
    <div class="pp-modal" role="dialog" aria-modal="true" aria-label="Search components">
      <button type="button" id="pp-close" class="pp-close" aria-label="Close search">✕</button>
      <input id="pp-input" class="pp-input2" type="text" autocomplete="off" autocapitalize="off" spellcheck="false"
        placeholder="Search components by meaning…" aria-label="Search components by meaning" />
      <ul id="pp-results" class="pp-results"></ul>
      <div class="pp-foot">powered by <strong>pulld Search</strong> · ↑↓ navigate · ↵ jump · esc close</div>
    </div>
  </div>
  <div id="dd-overlay" class="pp-overlay" hidden>
    <div class="pp-modal dd-modal" role="dialog" aria-modal="true" aria-labelledby="dd-title">
      <button type="button" id="dd-close" class="pp-close" aria-label="Close description">✕</button>
      <h2 id="dd-title" class="dd-title"></h2>
      <p id="dd-body" class="dd-body"></p>
    </div>
  </div>
  <script>
    document.querySelectorAll(".copy").forEach(function(b){
      b.addEventListener("click", function(){
        navigator.clipboard.writeText(b.getAttribute("data-cmd")).then(function(){
          var t=b.textContent; b.textContent="copied"; setTimeout(function(){b.textContent=t},1200);
        }).catch(function(){});
      });
    });
    // Full-description dialog. The card shows two clamped lines; this opens the rest.
    // The text is read out of the card's own <p>, so the description is stored once, in the DOM,
    // where crawlers and agents still see all of it.
    (function(){
      var overlay=document.getElementById("dd-overlay"), title=document.getElementById("dd-title"), body=document.getElementById("dd-body");
      if(!overlay||!title||!body) return;
      var opener=null;
      function show(card){
        var p=card.querySelector(".desc"), h=card.querySelector("h3");
        if(!p) return;
        title.textContent = h ? h.textContent.trim() : "";
        body.textContent = p.textContent;
        overlay.hidden=false; document.body.style.overflow="hidden";
        var c=document.getElementById("dd-close"); if(c) c.focus();
      }
      function hide(){
        if(overlay.hidden) return;
        overlay.hidden=true; document.body.style.overflow="";
        if(opener){ opener.focus(); opener=null; }
      }
      document.addEventListener("click", function(e){
        var b=e.target.closest(".desc-more"); if(!b) return;
        var card=b.closest(".card"); if(!card) return;
        opener=b; show(card);
      });
      var cb=document.getElementById("dd-close"); if(cb) cb.addEventListener("click", hide);
      overlay.addEventListener("click", function(e){ if(e.target===overlay) hide(); });
      document.addEventListener("keydown", function(e){
        // ⌘K belongs to the palette; step out of its way rather than stacking two dialogs.
        if(e.key==="Escape" || ((e.metaKey||e.ctrlKey) && String(e.key).toLowerCase()==="k")) hide();
      });
      // Offer the dialog only where there is actually more to read, but keep the button's space so
      // a card with a short description stays the same height as the rest of the row.
      document.querySelectorAll(".card .desc").forEach(function(p){
        var b=p.parentNode.querySelector(".desc-more");
        if(b && p.scrollHeight <= p.clientHeight + 1) b.classList.add("off");
      });
    })();
    // Live ⌘K demo: search this page's own components via pulld Search, jump to the matched card.
    (function(){
      var KEY="${DEMO_QUERY_KEY}", ENDPOINT="${BASE}/api/search/query";
      var overlay=document.getElementById("pp-overlay"), input=document.getElementById("pp-input"), results=document.getElementById("pp-results");
      if(!overlay||!input||!results) return;
      var open=false, items=[], active=-1, timer=null, seq=0;
      function esc(s){ return String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]; }); }
      function render(){
        results.innerHTML = items.length
          ? items.map(function(r,i){ return '<li class="pp-item'+(i===active?" on":"")+'" data-i="'+i+'"><div class="pp-l">'+esc(r.label)+'</div>'+(r.snippet?'<div class="pp-s">'+esc(r.snippet)+'</div>':"")+'</li>'; }).join("")
          : '<li class="pp-empty">'+(input.value.trim()?"No matches":"Type to search by meaning…")+'</li>';
      }
      function show(){ overlay.hidden=false; open=true; input.value=""; items=[]; active=-1; render(); document.body.style.overflow="hidden"; setTimeout(function(){input.focus();},0); }
      function hide(){ overlay.hidden=true; open=false; document.body.style.overflow=""; }
      function run(q){ var my=++seq; fetch(ENDPOINT+"?key="+encodeURIComponent(KEY)+"&q="+encodeURIComponent(q)+"&limit=8").then(function(r){return r.json();}).then(function(j){ if(my!==seq)return; items=(j&&j.results)||[]; active=items.length?0:-1; render(); }).catch(function(){ if(my!==seq)return; items=[]; active=-1; render(); }); }
      function move(d){ if(!items.length)return; active=(active+d+items.length)%items.length; render(); var el=results.querySelector(".pp-item.on"); if(el)el.scrollIntoView({block:"nearest"}); }
      function choose(i){ var r=items[i]; if(!r)return; hide(); var card=document.getElementById("c-"+r.id); if(card){ card.scrollIntoView({behavior:"smooth",block:"center"}); card.classList.add("flash"); setTimeout(function(){card.classList.remove("flash");},1500); } else if(r.url){ location.href=r.url; } }
      input.addEventListener("input", function(){ var q=input.value.trim(); clearTimeout(timer); if(!q){ items=[]; active=-1; render(); return; } timer=setTimeout(function(){ run(q); }, 180); });
      results.addEventListener("click", function(e){ var li=e.target.closest(".pp-item"); if(li)choose(+li.getAttribute("data-i")); });
      overlay.addEventListener("click", function(e){ if(e.target===overlay)hide(); });
      var ob=document.getElementById("pp-open"); if(ob)ob.addEventListener("click", show);
      var cb=document.getElementById("pp-close"); if(cb)cb.addEventListener("click", hide);
      document.addEventListener("keydown", function(e){
        if((e.metaKey||e.ctrlKey) && String(e.key).toLowerCase()==="k"){ e.preventDefault(); open?hide():show(); return; }
        if(!open)return;
        if(e.key==="Escape"){ hide(); }
        else if(e.key==="ArrowDown"){ e.preventDefault(); move(1); }
        else if(e.key==="ArrowUp"){ e.preventDefault(); move(-1); }
        else if(e.key==="Enter"){ e.preventDefault(); choose(active); }
      });
    })();
  </script>
</body>
</html>
`

writeFileSync(join(ROOT, "public", "index.html"), html)
console.log(`OK\tpublic/index.html generated: ${items.length} components (base ${BASE})`)
