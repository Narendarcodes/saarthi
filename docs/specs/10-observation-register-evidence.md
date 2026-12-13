# Spec 10 — Observation register: row ⇄ PDF and reason codes (W3.7, demo slice)

Tier **C2** (UI only; no schema, no new dependency, no LLM surface). Needs this spec signed off, then tests first.
Status: DRAFT 11 Dec 2026. Base: dev/p0 `9abbfeab4b`. Built on spec 07 tokens.

## Today
- Report › Observations (`RegisterW5.tsx`, 125 lines) is a read-only table: No., Observation, Where (source chips), Proposed severity, Status, Officer decision. Decisions are made one finding at a time on a separate screen (`FindingDecision.tsx`), so a reviewer leaves the register for every row.
- Decisions already map to the append-only `validation.review_decisions` through `server/review.mjs`: accept_observation → accept; not_applicable and disagree → reject with a required note; needs_site_verification and unlock → comment. Notes are free text, so "why rejected" cannot be counted.
- The evidence viewer already draws a page highlight box (`.hy-viewer__box`).

## What changes
1. **Split view** at ≥1024 px: register left (min 560 px), evidence right. Selecting a row (click, or ↑/↓ then Enter) opens the row's primary source at its page with the highlight; Tab moves to the secondary source for cross-document clashes. Below 1024 px the evidence opens as a full-screen sheet with Back.
2. **Decide in the row**: three buttons per row — Confirm, Needs correction, Dismiss. Confirm = accept_observation. Needs correction = needs_site_verification with a note. Dismiss opens a reason picker; the note becomes required only for "Other".
3. **Reason codes** (stored inside the existing note as a leading tag, e.g. `[RC:EXTRACTION_ERROR] page 154 read 0.017 not 0.17`, so no schema change):
   | Code | Label | Maps to |
   |---|---|---|
   | NOT_APPLICABLE | Clause doesn't apply to this stretch | not_applicable |
   | VALUE_ELSEWHERE | Correct value is given elsewhere in the DPR | disagree |
   | EXTRACTION_ERROR | Saarthi read the value wrong | disagree |
   | RULE_OUTDATED | Rule or edition is wrong | disagree |
   | DUPLICATE | Same as another observation | not_applicable |
   | OTHER | Other (note required) | disagree |
4. **Columns** (compact density from spec 07): No., Severity (word + colour), Observation, Location (doc · page · chainage), Rule / clause, Status, Decision. Severity uses `--sa-sev-*`, never colour alone.
5. **Counts by reason** shown above the table when any row is dismissed ("3 dismissed: 2 extraction error, 1 duplicate"), the seed of the quality view (W3.10).
6. Unlock keeps its required note; every decision still shows who and when (IST).

## Acceptance criteria
- **AC10.1** Selecting a row shows its primary source page with the highlight within 1.5 s on the replay project; ↑/↓ moves selection and the viewer follows; Esc returns focus to the table.
- **AC10.2** Confirm, Needs correction and Dismiss work from the row without leaving the register; the row's Decision cell updates and the entry appears in the append-only log with reviewer and time.
- **AC10.3** Dismiss cannot be saved without a reason code; OTHER also needs a note of at least 5 characters. Tests cover each code's mapping to the server decision.
- **AC10.4** Reason tags round-trip: a saved `[RC:…]` note renders as its label, not the raw tag; old notes without a tag render unchanged.
- **AC10.5** At 390 px the register shows one card per row with the three buttons, and evidence opens as a sheet; no horizontal page scroll (shoot.mjs at 390/768/1440, light and dark).
- **AC10.6** Keyboard only: every action reachable, visible focus ring in amber (`--sa-accent`, 3:1 non-text), aria-live announces "Decision saved".
- **AC10.7** No server change except reading the tag; `review.mjs` tests unchanged and passing.
- **AC10.8** Gates: typecheck, workbench tests, spec10 tests, screenshots, independent review.

## Tickets
T10.1 reason-code helper + tests (C1, ≤80 lines) · T10.2 row decisions (C2) · T10.3 split view + keyboard (C2) · T10.4 mobile cards + sheet (C2) · T10.5 dismissed-by-reason summary (C1).

## Open for owner
- Labels for the three buttons (Confirm / Needs correction / Dismiss) and the six reasons.
- Should Dismiss need a Lead's countersign later (W2 roles)? Not before 14 Dec.
