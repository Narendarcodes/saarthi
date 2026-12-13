# Spec 03 — New project + document classification (t7)

## Goal
An officer creates a project from the dashboard, imports its DPR documents, and Saarthi says what each document is. A project counts as complete only when every imported document is classified (by Saarthi with enough confidence, or confirmed by the officer). Classification must cope with varied document sets: different file names, merged volumes, scanned PDFs, documents Saarthi does not know.

## Acceptance criteria
### Classifier (sidecar, deterministic, no model)
- AC3.1 `doc_classify.classify(pdf)` returns `{doc_type, confidence, basis, evidence:[{page, quote}], alternatives}` for the known types: main_report, traffic_report, pavement_report, schedule_a, schedule_b, schedule_c, schedule_d, plan_profile, tcs_drawing, tcs_schedule, cost_estimate, other.
- AC3.2 It reads the text layer of the first pages (title block, cover, contents) and the file name; title text outweighs the file name. Every decision quotes the words it was made on, with the page.
- AC3.3 Below the confidence floor (0.6), or when two types are close (margin < 0.15), the result is `needs_officer` with the candidates. A scanned PDF with no text layer is classified from the file name only and is always `needs_officer`.
- AC3.4 On the 10 NH753B documents already registered, the classifier agrees with the stored doc_type 10/10 (regression test against the live DB, skipped without Postgres).
- AC3.5 Unit tests cover renamed files (generic names like `vol1.pdf`), a title that contradicts the file name, a scanned PDF, and an unknown document (→ other / needs_officer).

### New project flow (workbench)
- AC3.6 Dashboard "New project" opens a form: name, NH number, state, design chainage from/to (optional; filled from the main report once it is imported).
- AC3.7 Import: pick or drop PDFs (or a folder path on the box). Each file is registered and classified; a table shows File, Pages, Saarthi's type, Confidence, Basis (quote + page chip), and a type picker.
- AC3.8 The officer can change any type; the change is logged to the review log (who, when, from → to) and the stored doc_type is updated.
- AC3.9 Completeness: the project shows "Incomplete" with the reason ("2 documents need your check", "No main report") until every document has a type and a main report exists. Checks cannot be run on an incomplete project.
- AC3.10 Responsive at 390 / 768 / 1440 px, no horizontal overflow. No "Coming soon" anywhere.

## Out of scope
KB import (04), auth/roles (05). Officer type changes are logged with the reviewer name the bridge has today.

## Result (10 Dec 2026)
- AC3.1-3.5: `hyperion_extract/doc_classify.py` + `tests/test_doc_classify.py`. Live NH753B 10/10 agree with stored types.
- AC3.6-3.9: `project_setup.py` (create, import folder under HYPERION_IMPORT_ROOT, officer type change -> review log target_type 'document', completeness), tools `dpr_setup_*`, migration 0008 (source_documents.classification; target_type 'document'), `dpr_validate` refuses an incomplete project created through this flow (engine/CLI projects are not gated). Bridge `/api/dpr/setup` (server/setup.mjs; reviewer from the bridge). Screen `#/new-project`; Projects shows New project + created projects with Complete/Incomplete.
- A file already imported into another project is refused with a clear message (sha256 is unique across projects).
- Tests: sidecar 92/92 (test_spec03.py against Postgres), workbench 144/144, tsc clean. Screens 390/768/1440: no overflow (work/screens/spec03/). Live demo project NH999X "Spec 03 demo (temporary)" with 4 synthetic PDFs: 3 classified at 100%, minutes -> needs check; officer confirm -> Complete.
- Not built: browser file upload (import is a folder path on the box, as AC3.7 allows).
