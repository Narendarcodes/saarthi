# Workbench UI guide: what each screen shows and how to read it

Start: `bash bin/start-all.sh`, open the workbench, pick project NH753B. Data comes from the live engine (`HYPERION_MODE=live`).

## Workspace screens
- **Projects**: one card per DPR package. Shows documents, pages, findings by state.
- **Knowledge Base**: the standards (IRC:37-2018 etc.) split into clauses. Search is hybrid: keywords + 768-d EmbeddingGemma vectors. A clause hit below the dense floor 0.40 is not shown, so off-topic questions return nothing instead of a wrong clause.
- **Model Hub**: models and their stage (check the stage labels on screen). In this build: Qwen2.5-VL-7B (page reading), EmbeddingGemma-300m (search), Mistral medium (Ask answers). `is_mock=false` means real vectors.
- **Settings**, **Help**.

## Project screens
- **Overview**: totals for the run: pages, facts, findings by state, gate result.
- **Evaluation Centre** (the main review screen): one row per check (finding).
  - **Passed**: both sources agree, or the rule holds.
  - **Failed**: values disagree or a rule broke. Read the message: "A = x vs B = y" with both page numbers.
  - **Inconclusive**: not enough data to judge (value in only one report, or owner decision pending).
  - **Not evaluated**: the rule had no input facts in this run.
  - **Severity** says how much it matters; **pending expert verification** means no engineer has signed it yet.
  - **Evidence chips**: click to open the PDF page with the value highlighted (bbox). Every finding traces to document, revision SHA-256, page, value and rule id/version (lineage; the gate requires 100%).
  - Decide each Failed one: Accept (real issue), Reject (false alarm) or Needs check. Accepted ones feed the Register and Letter.
- **Corridor**: the road as a timeline by chainage (116+670 to 172+900): TCS stretches, pavement, structures, junctions. Click a band to see its rows and sources.
- **Register**: accepted observations with their clauses.
- **Observation letter**: draft letter to NHAI built from the Register. Empty until findings are accepted (accept both VDF rows, LCV and Bus).
- **Run history**: each pipeline run with model ids, input hashes, time and gate checks.
- **Ask (side panel, Saarthi)**: question in plain words, answer from Mistral with citations (document, clause, page). It abstains when nothing relevant is found.

## Readings in this run (6 Dec live)
41 findings: 28 Failed, 9 Passed, 4 Inconclusive. About 12 of the Failed look like real DPR issues and 16 like extraction gaps (see EVALS.md section 7.4). Gate PASS, 0 lineage violations.
