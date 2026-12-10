# Spec 04 — Knowledge Base: import IRC / MoRTH standards + expert actions (t8)

## Goal
An expert adds the standards a DPR cites, sees honestly what Saarthi could and could not read from each, and confirms or rejects the rules that use them. EPC Schedules A–D are DPR documents and stay with the project.

## Acceptance criteria
- AC4.1 Import: PDF path on this machine (under HYPERION_IMPORT_ROOT), issuer IRC or MoRTH chosen at import, and the edition the expert expects. The edition printed in the document must match, or the import is refused with what the document says. Re-importing the same file is a no-op.
- AC4.2 Read report per edition: clauses, tables, equations in the text layer, equations flagged for extraction, pages with figures/images (not read), scanned pages (not read), and whether search vectors are real or mock. Shown on the Knowledge Base for every edition.
- AC4.3 Rules awaiting an expert have Confirm and Reject (reject needs a reason). Each decision is appended to the review log with the reviewer from the bridge; the screen says changes reach findings at the next check run. The "last result" field is not shown.
- AC4.4 MoRTH: identity from the title pages (Ministry of Road Transport, Specifications for Road and Bridge Works, revision, year → `MoRTH:SRBW-<year>`); 3-4 digit section/clause numbering (101, 101.1).
- AC4.5 "Cited by the DPR, not in the library": every IRC code the project's DPR text cites that has no edition in the library, with the first document and page; one tap fills the import form.
- AC4.6 Responsive at 390 / 768 / 1440 px, no horizontal overflow.

## Out of scope
Admin-only for expert actions (Spec 05 roles). LLM drafting of clause requirements from a new standard (dynreq prototype; needs a working model key). Figure and chart reading.

## Result (10 Dec 2026)
- Sidecar `kb_import.py` (identify / parse / ingest / rule_review / overview), tools `dpr_kb_import`, `dpr_kb_rule_review`, `dpr_kb_overview`, migration 0009 (`standards.editions.parse_report`). Live IRC:37-2018 report backfilled: 105 clauses, 6 tables, 5 equations readable, 15 flagged, 26 figure pages, 4 scanned pages, vectors EmbeddingGemma (real).
- Bridge `/api/dpr/kb` (server/kb.mjs). Knowledge Base screen rebuilt: import form, read report, 17 cited codes missing from the library (live NH753B), Confirm/Reject on the 22 rules.
- Tests: sidecar 96/96 (test_spec04.py: IRC + MoRTH identity and parsing, edition mismatch, path guard, ingest + report, accept/reject with reason), workbench 147/147, tsc clean. Screens 390/768/1440 in work/screens/spec04/. No real rule was confirmed or rejected: that is the expert's call.
- Not verified on a real MoRTH PDF or a second real IRC PDF (none on the box); synthetic PDFs only.
