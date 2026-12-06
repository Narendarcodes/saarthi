<p align="center"><img src="docs/brand/saarthi-logo.png" alt="SAARTHI" width="480"></p>

# SAARTHI

**Evidence-first, local-first review of highway Detailed Project Reports (DPRs) for NHAI officers.**
Built for the NHAI Innovation Hackathon 8.0.

Saarthi reads a project's DPR documents on the reviewer's own machine, extracts the key engineering facts with their page and position, runs deterministic consistency and standards checks, and shows every finding with its evidence (document · revision · page · value · rule · clause) for a human to accept, modify or reject. It is a review workbench, not a chatbot: the AI assistant sits in a sidebar and only answers from cited tool results.

- Project data stays on the reviewer's machine and never enters this repository. The optional GPU extraction step runs in a notebook environment the reviewer controls, and only its outputs are imported.
- The PDF text layer is the source of truth for values; every model output is reconciled against it.
- Deterministic Python rules decide pass / fail; a model never approves a rule.
- Anything without a source is shown as UNVERIFIED.

---

## The DPR pipeline

1. **Register** each document (SHA-256, type, revision).
2. **Text layer** with word coordinates and PDF health checks (PyMuPDF): hidden text, junk layers, lost superscripts, image-only pages.
3. **Route** pages by class (report, table/schedule, drawing, …).
4. **Extract** hard pages and drawings with GPU models in an offline notebook (Docling + Qwen2.5-VL), then **import** the outputs.
5. **Reconcile** every fact against the local text layer: verified, OCR-sourced, conflict or unextracted.
6. **Index** narrative evidence and standards clauses for cited search (PostgreSQL + pgvector, EmbeddingGemma-300m).
7. **Validate** with 22 rule cards: Traffic ↔ Pavement (T2P), TCS schedule integrity (TCS), cross-document (XDOC).
8. **Gate**: every finding must carry full lineage; the repo is scanned for project data.
9. **Review** in the workbench: Coverage → Checklist → Finding → Register → Letter.

Architecture (rev 6): [plugins/dsh-dpr-extract/docs/ARCHITECTURE.md](plugins/dsh-dpr-extract/docs/ARCHITECTURE.md) · Preliminary findings: [docs/FINDINGS.md](docs/FINDINGS.md) · Evaluation: [plugins/dsh-dpr-extract/docs/EVALS.md](plugins/dsh-dpr-extract/docs/EVALS.md)

---

## Quick start (local-first)

### Prerequisites
- PostgreSQL 17 with the pgvector extension (CI uses the `pgvector/pgvector:pg17` image)
- Python 3.10+ (CI uses 3.11)
- Node.js 24 and npm (workbench); pnpm 10+ for the DSH plugin and runtime
- Your own copies of the project PDFs and of the standards PDF (not distributed here)

### 1. Database
```bash
docker run -d --name saarthi-pg -e POSTGRES_PASSWORD=change-me -p 127.0.0.1:5432:5432 pgvector/pgvector:pg17
createdb -h 127.0.0.1 -U postgres saarthi
psql -h 127.0.0.1 -U postgres -d saarthi -c "create extension if not exists vector"
export HYPERION_DSN="host=127.0.0.1 user=postgres password=change-me dbname=saarthi"   # non-local hosts are refused
```

### 2. Sidecar
```bash
cd plugins/dsh-dpr-extract/sidecar
python -m pip install -e '.[test]'          # add ,embed for real EmbeddingGemma on CPU
python -m pytest -q                          # synthetic fixtures only
C="python -m hyperion_extract.cli"
$C migrate
$C ingest-standard /path/to/IRC37-2018.pdf --source-url <where you obtained it> --edition IRC:37-2018
$C load-rules
$C register <PROJECT> "/path/to/Traffic Survey Report.pdf" traffic_report --ingest
#   repeat for: pavement_report, main_report, schedule_a, schedule_b, schedule_c,
#   schedule_d, tcs_drawing, tcs_schedule, plan_profile
$C import-live <PROJECT> /path/to/gpu-run-output      # optional: outputs of pipeline/ notebooks
$C embed-backfill                                     # optional: needs HYPERION_EMBED_MODEL
$C validate <PROJECT>
$C gate <PROJECT> /tmp/saarthi-gate --repo-root ../../..
$C export-workbench <PROJECT> ../../../ui/workbench/public/data/hyperion-workbench.json   # git-ignored
```
To start over, drop and recreate the database and run the steps again (a partial re-validate duplicates findings).
`ops/reset-db.sh` automates this but is written for one development environment. It is not yet portable; follow the manual steps above.

### 3. Workbench
```bash
cd ui/workbench
npm ci
HYPERION_SIDECAR_DIR=../../plugins/dsh-dpr-extract/sidecar HYPERION_PROJECT=<PROJECT> \
HYPERION_STD_EDITION=IRC:37-2018 npm run dev          # http://127.0.0.1:5180
```
The Ask sidebar works without a model (deterministic routing over the read-only `dpr_*` tools). To use an LLM, set `HYPERION_LLM_BASE_URL`, `HYPERION_LLM_MODEL` and, if needed, `HYPERION_LLM_API_KEY` for any OpenAI-compatible server, for example a local Ollama at `http://127.0.0.1:11434/v1`.
Run it in a shell where `HYPERION_DSN` is exported: the bridge starts the sidecar, which reads the database from that variable.

### GPU extraction (optional)
`plugins/dsh-dpr-extract/pipeline/` holds the Kaggle/Colab notebooks and script for the GPU stages. Attach your data privately at run time; bring back only the output folder and import it with `import-live`.

---

## Repository layout

| Path | What it is |
|---|---|
| `plugins/dsh-dpr-extract/sidecar/` | Python sidecar `hyperion_extract`: ingestion, text layer, router, reconciliation, RAG, rules, gate, CLI |
| `plugins/dsh-dpr-extract/plugin/` | DSH (Cordis) plugin exposing the `dpr_*` tools |
| `plugins/dsh-dpr-extract/schemas/` | SQL migrations and rule cards (`rules/*.json`) |
| `plugins/dsh-dpr-extract/pipeline/` | GPU notebooks and pipeline script |
| `plugins/dsh-dpr-extract/docs/` | Design of record, evaluation, CI gates, human-review protocol |
| `ui/workbench/` | Reviewer workbench (React 19 + Vite + TypeScript, own npm lockfile) |
| `.github/workflows/hyperion-ci.yml` | Saarthi CI (Node static + plugin, Python SDK, sidecar on Postgres 17 + pgvector) |
| everything else (`apps/`, `packages/`, `vendor/`, `python/`, …) | DeepSeek Harness runtime this project is forked from |

Code identifiers keep the earlier project name (`hyperion_extract`, `HYPERION_*`) on purpose.

---

## Evaluation, honestly labelled

Testing is not complete. Early extraction accuracy was measured against a 20-page, 473-fact reference that was **AI-reviewed, not human-labelled**; these figures are preliminary. The reviewer model (Fable) is used only as an evaluation judge and is never part of the Saarthi pipeline. See [EVALS.md](plugins/dsh-dpr-extract/docs/EVALS.md) §3 and §7. Human review is set up and pending.

---

## Credits

- **DeepSeek Harness** (MIT, © 2026 DeepSeek) — the agent runtime this repository is forked from: <https://github.com/deepseek-ai/deepseek-harness>. See [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Cordis framework (MIT), vendored by DeepSeek Harness under `vendor/`.
- PyMuPDF, Docling, Qwen2.5-VL, EmbeddingGemma, PostgreSQL and pgvector — used under their own licences; models are downloaded at run time, not redistributed.
- SAARTHI logo and mark: the owner's own artwork, used as given.
- Built by Golla Narendar for the NHAI Innovation Hackathon 8.0.

## Licence

MIT — see [LICENSE](LICENSE). Project data from NHAI and IRC/MoRTH standards texts are not part of this repository and are not covered by this licence.
