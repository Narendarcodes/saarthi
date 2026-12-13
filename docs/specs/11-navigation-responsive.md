# Spec 11 — Navigation and responsive, remaining gaps (W3.1 + W3.2)

Tier **C2** (UI only). Status: DRAFT 11 Dec 2026. Base: dev/p0 `9abbfeab4b`.

## Already done (do not redo)
- Project-only nav: inside a project the side nav shows "← All projects" + project screens only (`AppNav.tsx`, routes.ts `PROJECT_SCREENS`), owner t5.
- Register and Letter already live under Report; Corridor under Evaluation Centre (routes.ts lines 22, 27-28).
- 390/768/1440 screenshots with no page overflow (shoot.mjs, spec 01 AC1.1; re-run 11 Dec on the token branch).

## Gaps found (11 Dec 2026)
| # | Gap | Evidence |
|---|---|---|
| N1 | Eight different breakpoints across CSS: 639, 640, 700, 767, 900, 1023, 1100 px (max) and 640 (min). Layouts flip at different widths on the same screen. | grep `@media` in src/**.css |
| N2 | No Documents screen: the 10 registered volumes are only reachable from Overview › Sources. | routes.ts has no documents id |
| N3 | Evidence, Lineage, Processing are not screens; Run history holds part of lineage. | routes.ts |
| N4 | Ask button and Settings sit in different places on mobile vs desktop (header vs nav foot). | screenshots 390 vs 1440 |

## Proposal
1. **Three breakpoints only**, as tokens in `tokens.css` comments and a `bp` helper: phone < 640, tablet 640–1023, desktop ≥ 1024. Replace the seven others (700, 767, 900, 1100 map to the nearest). `useNarrow` takes only 640 or 1024.
2. **Project tabs** (side nav order): Overview · Documents · Evaluation Centre · IRC checks · Report · Run history. Documents = table of volumes (name, type, revision, pages, status, open). Evidence/Lineage/Processing wait for W1 jobs and W3.6/W3.9; not in this spec.
3. **One place for Ask and Settings**: header right on every width; nav foot keeps only engine status.

## Acceptance criteria
- **AC11.1** `@media` queries use only 639/640 and 1023/1024 px; a test greps CSS and fails on any other width.
- **AC11.2** Documents tab lists every registered revision for the project with page count and opens it in the evidence viewer; deep link `#/p/<id>/documents` works after reload.
- **AC11.3** No workspace screen appears in project nav (existing test kept).
- **AC11.4** Ask and Settings are in the header at 390, 768 and 1440; screenshots light and dark, no page overflow.
- **AC11.5** Gates: typecheck, workbench tests, screenshots, independent review.

## Tickets
T11.1 breakpoint sweep + test (C2) · T11.2 Documents screen (C2, reads existing `dpr_catalog`) · T11.3 header actions (C2).
