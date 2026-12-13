# Spec 06 — Observation letter (Report › Letter)

Owner, 10 Dec 2026: "the letter PDF should be made in detail correctly with the LLM, not a print of the screen."
Builds on Spec 02 AC2.9 (real DOCX/PDF writers). Numbered 06 so specs 03–05 keep the numbers the owner gave them.

## What it is
A formal observation letter from the reviewing officer to the DPR consultant, built as a **document model** from the stored
findings (`src/review/letterDoc.ts`), never from the screen. The model drafts only the narrative; every value, page, clause and
action in the letter is copied from stored data.

## Acceptance criteria
- **AC6.1 Detail per observation.** Each observation has: severity (engine row severity when the rule engine gives one, else the
  rule-family default from the register) with its basis; the basis (IRC clause reference + verbatim clause text, or "Internal
  consistency check: <rule>. No IRC clause is cited"); the DPR evidence (document · page · printed page · table/row in words, no raw
  JSON or row ids); the stated vs computed values (both sides of a comparison, every count per table, summary vs rows counted,
  overlapping TCS ids); a required action (fixed wording per rule family).
- **AC6.2 Scope.** "Full draft" = every Failed / Needs-review observation the officer has not set aside, each tagged with its status
  (Pending officer decision / Needs site verification / For officer judgement); "Accepted only" = locked Accepts. Disagree and Not
  applicable are always left out and counted.
- **AC6.3 Structure.** Ref, date, addressee (labelled placeholders), subject from project facts, project particulars (each with its
  page), summary, observations numbered continuously and grouped by document, worst severity first, compliance request, signatory
  placeholders, machine-assistance note.
- **AC6.4 IRC requirements.** Dynamic requirement results that failed, deviate or need the officer's judgement join with the clause
  verbatim and DPR-vs-IRC values; passed, not-applicable and expert-rejected requirements are left out; none in "Accepted only".
- **AC6.5 LLM draft + guard.** "Draft with <model>" sends the structured observations (ids O1.., facts F1.., counts C1; never the
  PDFs) to `POST /api/dpr/letter-draft` → HYPERION_LLM_* chat completions, temperature 0, JSON mode. No source, no claim: a sentence
  is kept only when it cites ids, every id exists, every number in it appears in the cited items, and (for an observation) it cites
  that observation. Failing sentences are shown UNVERIFIED on screen and never exported. The draft is logged to the review log
  (model, ms, tokens → Run history › Telemetry).
- **AC6.6 Fallback.** When no model is configured, the probe fails, or the call fails, the deterministic template narrative is used
  and labelled "Template draft – LLM offline (<reason>)" on screen and in the exported files.
- **AC6.7 Real files.** Word (.docx) and PDF (A4, Helvetica, bold field labels, page x of y footer) are written from the document
  model's paragraphs, not printed from the screen.
- **AC6.8 Responsive.** No horizontal overflow at 390 / 768 / 1440 px.

## Result (10 Dec 2026)
- Tests: `tests/spec06.test.ts` (AC6.1–6.4, 6.6, 6.7) + `tests/letter-llm.test.mjs` (AC6.5 guard + call) — workbench 140/140, tsc clean.
- Live NH753B: 28 observations (1 critical, 15 major, 11 minor, 1 advisory), 9-page PDF. Screens at 390/768/1440: no overflow.
- AC6.5 live call NOT verified: the configured Mistral key is still rejected (401), so the bridge falls back to the template.
  Verified offline path: `/api/dpr/letter-draft` answers `{ok:false, offline:true, error:"key rejected (401)"}`.
- Open: NHAI letter template, reference number and addressee are placeholders until an NHAI user confirms the format.
