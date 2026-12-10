# Spec 02: Project Overview, Evaluation Centre, Run history

Status: done (dev/p0, 10 Dec) · Owner feedback 10 Dec 2026 (t6)

## Goal
An officer opening a project sees in one glance what the DPR is, which documents it was read from, what the main results are, and what they need to do. Evaluation Centre is the single work list. Every screen's purpose is obvious.

## Acceptance criteria
### Project Overview (the summary)
- AC2.1 Two sentences on what the DPR is (scope, NH number, from–to, design chainage, state), built from extracted facts with a source chip, e.g. "Upgrading the existing 2-lane highway to 4 lanes on NH-753B from the Gujarat–Maharashtra border (Sagbara) to Netrang, design chainage km 116+670 to km 172+900, in Gujarat." A value that wasn't extracted is shown as "not found in the DPR", never guessed.
- AC2.2 Sources: the registered documents grouped by type (Main report, Traffic, Pavement, Schedules A–D, Drawings, Cost), with pages and status. Each opens the document.
- AC2.3 Main results: counts (failed, needs review, passed, not checked) plus the top 3 failed checks. Each links into Evaluation Centre already filtered to it.
- AC2.4 Your actions: a numbered to-do list computed from state (e.g. "Decide 28 failed checks", "Confirm 10 draft IRC rules", "Add IRC:58-2015 and 16 other cited standards to the Knowledge Base", "Fix the model key"), each with a button to the right screen. No "Coming soon" buttons anywhere.
### Evaluation Centre (the work list)
- AC2.5 No "Overview" tab inside Evaluation Centre; tabs are By check, By document, By chainage (Corridor becomes this tab; the old /corridor route opens it).
- AC2.6 Every check row names its sides as "DPR" and "Standard" (never A/B).
- AC2.7 A check whose clause cites a code not in the Knowledge Base shows "Standard not in library: IRC:xx" inline, with a link to add it (Spec 04).
- AC2.8 A one-line purpose under each screen title (Evaluation Centre, Report › Observations, Report › Letter, By chainage).
### Report
- AC2.9 Observations export: Excel (tracking). Letter export: Word (.docx) and PDF, with its own buttons; the letter tab doesn't show the register's buttons.
### Run history
- AC2.10 Two views: "Activity" (friendly timeline: imports, check runs, officer decisions, Ask questions and answers with their sources) and "Telemetry" (DSH-style rows: tool, duration, status, model, tokens when known).
- AC2.11 Ask chats are saved to the review log (question, answer summary, sources, time, reviewer) and appear in Activity.

## Out of scope
New project flow (03), KB import (04), auth (05).

## Tests
Summary builder from facts (AC2.1, missing values), to-do builder (AC2.4), Evaluation filter links (AC2.3), Ask log append + read (AC2.11), route alias /corridor → Evaluation Centre by-chainage (AC2.5), screenshot check at 390/768/1440.

## Result (10 Dec 2026)
Status: built on dev/p0 (local commits only). Screens checked with headless Chromium at 390 / 768 / 1440 px: no page scrolls sideways on Overview, Evaluation Centre (all three tabs, filtered link, finding opened from a link), Report › Observations, Report › Letter, Run history (Activity, Telemetry). Screenshots: /data/home/saarthi/work/screens/spec02/final/.
- AC2.1 Sidecar `project_facts.py` reads the main report's text layer (no model) and stores 12 `project.*` facts with page and quote; the Overview builds two sentences from them with source chips. Missing values read "<what>: not found in the DPR".
- AC2.2 Sources from the engine catalogue, grouped Main report / Traffic / Pavement / Schedules A–D / Drawings / Cost (Cost: none registered), pages and status; each opens the PDF.
- AC2.3 Failed / Needs review / Couldn't confirm / Passed / Not checked counts and the top 3 failed checks, each a link into the Evaluation Centre with the filter in the URL (`#/p/<id>/evaluation-centre/by-check?result=Failed&check=<id>`).
- AC2.4 Numbered to-dos from state (undecided failed checks, couldn't-confirm checks, unconfirmed IRC rules, cited standards missing from the library, model key, letter ready), each with a button to its screen.
- AC2.5 Tabs By check / By document / By chainage; no Overview tab; Corridor is no longer a nav item and `#/p/<id>/corridor` opens By chainage.
- AC2.6 Rows show "DPR" (values with page chips) and "Standard" (clause, governing code, or "No code clause").
- AC2.7 Codes cited by a check (clause, title, message, or the rule's governing-code line) that the library lacks show "Standard not in library: IRC:xx" with a link to the Knowledge Base. Live today: T2P-02/03 → IRC:108-2015.
- AC2.8 One-line purpose under Overview, Evaluation Centre, By document, By chainage, Report › Observations, Report › Letter, Run history.
- AC2.9 Observations: Export Excel only. Letter: Export Word (.docx) and Export PDF (real PDF file, `register/pdf.ts`), its own buttons.
- AC2.10 Run history: Activity (IST timeline of imports, extraction, check runs, officer and IRC-rule decisions, Ask Q&A with sources) and Telemetry (tool, target, duration, status, model, tokens; "—" when not recorded), from sidecar `dpr_activity`.
- AC2.11 Each finished Ask turn is POSTed to `/api/dpr/ask-log` → `dpr_ask_log` → `validation.review_decisions` (target_type 'ask', migration 0007), reviewer from the bridge; shown in Activity.
- Tests: tests/spec02.test.ts (15) — workbench 129/129 (114 before + 15), tsc clean; sidecar tests/test_spec02.py (5) + test_spec02_db.py (1, Postgres) — sidecar 84/84.
