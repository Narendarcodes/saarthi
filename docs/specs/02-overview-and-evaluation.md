# Spec 02: Project Overview, Evaluation Centre, Run history

Status: specified, not started · Owner feedback 10 Dec 2026 (t6)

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
