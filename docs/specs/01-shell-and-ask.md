# Spec 01 — Shell and Ask Saarthi

Status: done (dev/p0, 10 Dec) · Owner feedback 10 Dec 2026 (t5) · Method: spec → build → tests mapped to AC → screenshots 390 / 768 / 1440 px

## Goal
The workbench works properly on a phone, a tablet and a desktop, and the Ask Saarthi assistant is honest, resizable, and gives answers that are easy to read, with every source clickable.

## Users
Review officer (desktop mainly, sometimes a tablet on site); admin (desktop).

## Acceptance criteria

### Responsive shell
- AC1.1 At 390 px no page scrolls sideways (document width = viewport width) on: Projects, Project overview, Evaluation Centre, IRC checks, Report, Run history, Knowledge Base, Model Hub, Settings, Help.
- AC1.2 Below 1024 px the side navigation is a menu behind a button; the header shows only the current screen title (with a back link inside a project), the Ask button (icon only below 640 px) and nothing else. The theme switch moves to Settings (Spec 05) and is not in the header.
- AC1.3 Below 640 px wide data tables (Report observations, IRC checks values) turn into stacked cards: one card per row, label above value. Nothing is cut off.
- AC1.4 Evidence chips are rounded rectangles that wrap text inside; they never become ovals or overflow their cell.
- AC1.5 Content padding scales: 12 px below 640 px, 16 px below 1024 px, 24 px above.

### Ask panel
- AC1.6 Desktop (≥1024 px): the Ask panel has a drag handle on its left edge. Width is 320–720 px, persists across reloads, and can also be changed with the keyboard (arrow keys on the focused handle). Double-click resets to 380 px.
- AC1.7 Below 1024 px Ask opens as a full-height sheet over the page with a close button; the page behind doesn't scroll.
- AC1.8 Ask is not shown on Model Hub (Model Hub is configuration, not review).
- AC1.9 Status is honest: "Connected" only when the bridge is up AND the model answered a live check within the last 5 minutes. Otherwise "Model offline: <reason>" (e.g. key rejected), and questions use the deterministic tool router and say so on the answer.
- AC1.10 Follow-up suggestions are generated from the latest answer: they name the check ids, clauses or values that answer actually returned (e.g. "Which IRC clause covers T2P-01?"). No fixed list after the first answer. The three starters on the empty panel may stay fixed.
- AC1.11 Every evidence chip in an answer opens the source page. A chip whose source has no document id is resolved by document name on the server; if it still can't be resolved, it shows "Source not in library" instead of looking clickable.
- AC1.12 Answer layout (Gemini-style): a one-line direct answer first; then sections with a short heading; tags under the heading (check id, severity, IRC clause, document) as small labelled pills; sources gathered at the end of each section; the "how I got this" trace collapsed at the bottom.
- AC1.13 Small Saarthi figure (the assistant mascot, 20–24 px) on the Ask button and in the panel header.

## Out of scope (later specs)
Theme/language controls (05), accounts (05), Model Hub detection (05), Overview content (02).

## Tests
- Unit: follow-up generator from tool results (AC1.10); chip resolution (AC1.11); answer section builder (AC1.12); width clamp/persist (AC1.6); status reducer (AC1.9).
- Screenshot check: no horizontal overflow at 390 px on the listed routes (AC1.1), via headless Chromium measuring `scrollWidth`.

## Result (10 Dec 2026)
- AC1.1–1.5: compact header + drawer nav below 1024 px, stacked cards for Report and IRC check tables below 640 px, wide grids scroll in their own box; checked with headless Chromium at 390 / 768 / 1440 px (no element wider than the viewport outside a scroll box).
- AC1.6–1.8: drag/keyboard resizable panel (320–720 px, remembered), full-height sheet below 1024 px, no Ask on Model Hub.
- AC1.9: health runs a live model check (cached 5 min). Today it reports "Model offline" (key rejected, 401) and Ask answers from the review tools, saying so.
- AC1.10–1.12: follow-ups from the latest answer; register and Ask chips resolve to registered documents by name and open; answers are a counted one-line answer + titled sections with tags.
- Tests: tests/spec01.test.ts (6) + updated ask.test.ts; workbench 114/114, tsc clean.
