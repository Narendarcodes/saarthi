# Saarthi technical reference

This is a technical reference for **SAARTHI**, the DPR review workbench built for NHAI Innovation Hackathon 8.0. It is written for a new engineer who needs to understand, run and extend the system.

* **Pinned to:** `dev/p0` @ `bf1a2dec78` (`bf1a2dec789d557c81adf5da40fd8c9cb481ed29`). Every `path:line` reference points to that commit.
* **Written from:** a read-only reading of the code. Nothing was run. Where the code could not confirm a claim, the text says **UNVERIFIED**.
* **Not from:** the default branch (`submission` @ `88c2297482`, 117 commits older), except in section 14.
* No secrets, keys or `.env` values appear anywhere. Environment variables are listed by name only.

| # | Document | What it covers |
|---|---|---|
| 01 | [Architecture](01-architecture.md) | Components, how they talk, data flow, Mermaid diagram, enforced principles, process map |
| 02 | [Extraction pipeline](02-extraction-pipeline.md) | CPU path, GPU pipeline, Colab A and B, `import-live`, page lineage, "the LLM never calculates", failure handling, versions |
| 03 | [Data model](03-data-model.md) | Migrations 0001–0011, tables, triggers, views, indexes, data kept outside Postgres |
| 04 | [Rules and checks](04-rules-and-checks.md) | Rule cards, T2P / TCS / XDOC, applicability, statuses, areas, coverage, MoRTH checklist |
| 05 | [BOQ](05-boq.md) | Workbook parsing, checks, `#REF!` detection, the two engines, cell lineage |
| 06 | [Release gate](06-release-gate.md) | Blocking checks, lineage verification, leak scan, exit codes |
| 07 | [Knowledge base, Ask, models](07-knowledge-base-ask-models.md) | Standards import, RAG, Ask guardrails, letter guard, Model Hub, local-only mode |
| 08 | [Workbench and API](08-workbench-api.md) | Screens, `createApi` routes, sidecar interfaces, auth, decisions, exports, DSH plugin |
| 09 | [Configuration](09-configuration.md) | Every environment variable, settings namespaces, ports, scripts |
| 10 | [Setup and run](10-setup-and-run.md) | Database, sidecar, pipeline (local and Colab), workbench |
| 11 | [Testing and CI](11-testing-ci.md) | Suites, skips and why, the CI workflow |
| 12 | [Known gaps and risks](12-known-gaps.md) | Gaps stated in code, plus 24 review findings |
| 13 | [Glossary](13-glossary.md) | DPR, TCS, VDF, MSA, LCV, chainage, Schedules and the rest |
| 14 | [Changes since submission](14-changes-since-submission.md) | `submission..dev/p0` diff summary and doc corrections |

A Word version of the full reference (`Saarthi-Technical-Reference.docx`) is in this folder.

## Five things to know first
1. Models only **read**. Every number that decides a check is computed in Python, or in LibreOffice for BOQ engine 2. Values a model reads are re-found in the PDF text layer before they count (section 02 §7).
2. Every finding must link back to a fact (document → revision SHA-256 → page → value), and clause rules also to a clause. A database trigger enforces this, and the release gate checks it again (sections 03 and 06).
3. Clause-based rules stay **"Review required"** until an Admin confirms the rule card (section 04).
4. The system is **local-only by default**: database, model (both opt-ins needed for a remote model), file paths and network bind (section 07 §5).
5. The GPU pipeline is an **offline batch job**. Its output folder is imported with `import-live` (section 02 §5).
