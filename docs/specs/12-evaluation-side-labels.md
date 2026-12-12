# Spec 12 — Evaluation Centre side labels, remaining renames (W3.5, demo slice)

Tier **C2** (several screens, visible text only; no schema, no server, no new dependency, no LLM surface). Needs this spec signed off, then tests first.
Status: DRAFT 12 Dec 2026. Base: dev/p0 `9abbfeab4b`. Kernel v0.2 @ae2b010. Packs: frontend, UI/UX, testing.

## Today (read on dev/p0 `9abbfeab4b`, 12 Dec)
- The owner's 10 Dec ask ("rename Source A/B to DPR and Standard") is already met on the check list: `review/standards.ts` `checkSides()` labels every row "DPR" and "Standard", and `tests/spec02.test.ts` pins AC2.6 ("never A/B"). No "Source A" / "Source B" string is left in `ui/workbench/src`.
- Gaps that remain:

| # | Gap | Evidence |
|---|---|---|
| L1 | A consistency check (no clause; two DPR values that must agree) still shows its second column as **Standard: No code clause**, though nothing is judged against a standard. | `standards.ts` lines 78-83 |
| L2 | The decision screen captions each source pane "Standard" or "DPR" by guessing from the file name (`/\bIRC\b\|standard/i`). A DPR volume with "Standard" in its name would be captioned Standard; two DPR documents in a cross-document clash are both captioned just "DPR". | `FindingDecision.tsx` line 78; `paneSources()` in `review/decisions.ts` takes panes from `finding.evidence` |
| L3 | IRC checks names the standard side "Rule" and the page column "Source"; the Evaluation Centre calls the same things "Standard" and a page chip. | `IrcChecks.tsx` line 72 |
| L4 | The labels are string literals in three files, so the next screen can drift again. | grep above |

## What changes
1. **One labels module** (`review/sideLabels.ts`): `DPR`, `STANDARD`, `COMPARED_WITH` and a `paneCaption()` helper. Every screen above imports from it.
2. **Consistency checks (L1)**: when a check has no clause and no governing code, the second column is **Compared with** and shows the other DPR value with its page chip; the note reads "these DPR values must agree". With a clause or a governing code, it stays **Standard** as today.
3. **Pane captions from data (L2)**: a pane built from `finding.evidence` is a DPR page, captioned `DPR · <short doc> <revision> · p. N`. The standard pane (when `finding.clause.page` is set) is captioned `Standard · <edition> cl. <no> · p. N`. No file-name guessing.
4. **IRC checks (L3)**: columns become **DPR value · Standard requires · Result · DPR page**.
5. Out of scope: the full check card (inputs, formula, "needs / breaks when") from plan W3.5. The snapshot has no formula or input list per rule (`SnapshotFinding`: rule_id, message, clause, evidence). It waits for versioned check cards (W5.3).

## Acceptance criteria
- **AC12.1** Every side label comes from `sideLabels.ts`. A test fails on `Source A`, `Source B`, `Side A`, `Side B` (any case) anywhere in `src/`. The AC2.6 test stays and passes.
- **AC12.2** A check with no clause and no governing code shows "Compared with" plus the second DPR value and page. It never shows "Standard: No code clause". A check with a clause or code still shows "Standard". Unit tests cover all three shapes.
- **AC12.3** `paneCaption()` uses only the evidence/clause data. Tests: a DPR file named "Standard Drawings" is captioned DPR; two DPR documents get two different captions (doc and revision); a clause pane is captioned Standard with its edition.
- **AC12.4** IRC checks shows the four new column names, and the narrow-screen stacked rows (`data-label`) use the same words.
- **AC12.5** Screenshots on the replay project at 390/768/1440, light and dark: Evaluation Centre (one clause check, one consistency check), one finding decision with two DPR panes, IRC checks. No page overflow.
- **AC12.6** No CSS change expected. If one is needed, it uses only `--sa-*` tokens (spec 07) and waits for #18.
- **AC12.7** Gates: typecheck, workbench tests, spec12 tests, screenshots, independent review (spec + diff only).

## Tickets
T12.1 labels module + grep test (C1) · T12.2 consistency-check side (C1) · T12.3 pane captions from data (C1) · T12.4 IRC checks headers + screenshots (C1). About 120 lines plus tests in total; one PR.

## Open for owner
- Wording: keep "DPR" / "Standard" (your 10 Dec words, live today) or use the plan's longer "DPR value" / "Standard requirement" in headings? Suggest keeping yours; the longer forms only in IRC checks columns.
- "Compared with" for consistency checks: OK, or another word?
- Assumption to verify in T12.3: `finding.evidence` holds DPR facts only (it carries `fact_status` and extraction fields). If a standard page can appear there, T12.3 reads the role from the catalogue instead.
