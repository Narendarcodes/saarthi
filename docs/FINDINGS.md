# SAARTHI: findings on the reference project (aggregate)

Status: DRAFT. Aggregate results only. No NHAI project values are reproduced here; the full findings report, CSV and JSON stay private (outside the repository).

## Run

- Engine rebuilt locally on 2026-12-06 from the live-run outputs (see `plugins/dsh-dpr-extract/docs/ARCHITECTURE.md` §4.1), with the hybrid Plan & Profile import included. A control run without the hybrid import produced identical findings.
- Rule set: 22 rule cards (T2P-01…12, TCS-01…06, TCS-08, TCS-C7, XDOC-01, XDOC-02).
- Not yet verified: commit SHA of the sidecar used for this run (session notes give the engine state only).

## Totals

| Outcome | Count |
|---|---|
| Failed | 66 |
| Passed | 10 |
| Inconclusive | 2 |
| **Findings total** | **78** |
| Rules not evaluated (missing inputs) | 9 |
| Release gate | **PASS** |
| Lineage violations | **0** |

Earlier figures in `plugins/dsh-dpr-extract/docs/EVALS.md` §7.4 (41 findings) predate the XDOC rules and the latest import; the table above supersedes them for the submission.

## Where the findings come from

| Rule | Findings | Reading |
|---|---|---|
| TCS-C7 (tables citing a TCS id match the TCS schedule chainages) | 40 | **Parse noise**: header rows of cited tables are read as data rows. Not DPR issues. Fix the row filter before relying on this rule. |
| XDOC-02 (a summary count equals the rows it summarises) | 19 | Mostly extraction gaps: summary counts were extracted, the rows behind them often were not. Not yet verified: per-finding triage. |
| Others (T2P, TCS, XDOC-01) | 19 (remainder of 78) | See spot checks below. Not yet verified: Failed/Passed/Inconclusive split per rule. |

## Spot checks (AI-assisted triage, not human-verified)

| Rule | Finding (generic) | Assessment |
|---|---|---|
| T2P-01 | Vehicle damage factors for two vehicle classes (bus and LCV) appear swapped between the Traffic report and the Pavement design report | **Likely real** DPR inconsistency |
| XDOC-01 | Proposed box-culvert totals differ by a small number between documents (Schedule B is the reference) | **Possibly real** |
| TCS-02 | One row's stated length vs To − From | **False alarm** |
| T2P (multi-axle class) | A pass on the multi-axle class | **Accidental pass**: the engine read the wrong number; the check passed for the wrong reason |

These are triage notes for the reviewer, not conclusions. Every finding in the workbench carries its evidence (document, revision, page, value, rule, clause) and needs a reviewer's accept / modify / reject.

## Caveats

- Extraction accuracy figures are AI-reviewed (Fable as evaluation judge only), not human-labelled.
- Findings depend on extraction coverage; known gaps are listed in `EVALS.md` §7.3.
- Human review of findings (`docs/HUMAN-REVIEW.md`) is pending.
