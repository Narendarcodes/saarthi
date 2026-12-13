# SAARTHI: preliminary findings on the reference project

Status: **preliminary, testing not complete.** These are early outputs of the rule engine on one reference project. Findings have not been human-reviewed and are not conclusions about the DPR. A small set of sample findings, with their document, page and value, is published in the README under Sample outputs with source references; the full findings stay outside the repository.

## Run

- Engine run locally on 6 December 2026 on outputs of the primary extraction path (`plugins/dsh-dpr-extract/docs/ARCHITECTURE.md` §4).
- Rule set: 22 rule cards (T2P-01…12, TCS-01…06, TCS-08, TCS-C7, XDOC-01, XDOC-02).

## Totals (engine output, before human review)

| Outcome | Count |
|---|---|
| Failed | 66 |
| Passed | 10 |
| Inconclusive | 2 |
| **Findings total** | **78** |
| Rules not evaluated (missing inputs) | 9 |
| Release gate (lineage and data-leak checks) | PASS |
| Lineage violations | 0 |

The release gate checks that every finding carries full evidence lineage and that no project data is in the repository. It does not mean the findings are correct. Earlier figures in `plugins/dsh-dpr-extract/docs/EVALS.md` §7.4 (41 findings) come from an earlier run with fewer rules.

## Where the findings come from

| Rule | Findings | Preliminary note |
|---|---|---|
| TCS-C7 | 40 | Early triage suggests most come from table header rows being read as data rows; the row filter is being fixed. |
| XDOC-02 | 19 | Early triage suggests many reflect extraction gaps (summary counts found, underlying rows not yet extracted). |
| Others (T2P, TCS, XDOC-01) | 19 | Under review. |

## Under review

Several findings are being checked by hand against the source documents, including a possible vehicle-damage-factor mismatch between the Traffic and Pavement design reports (T2P-01) and a small difference in proposed box-culvert totals between documents (XDOC-01). Results will be added after human review.

Every finding in the workbench carries its evidence (document, revision, page, value, rule, clause) and needs a reviewer's accept, modify or reject.

## Caveats

- Extraction accuracy figures are preliminary and AI-reviewed (Fable as evaluation judge only), not human-labelled.
- Findings depend on extraction coverage; known gaps are listed in `plugins/dsh-dpr-extract/docs/EVALS.md` §7.3.
- Human review of findings (`plugins/dsh-dpr-extract/docs/HUMAN-REVIEW.md`) is pending.
