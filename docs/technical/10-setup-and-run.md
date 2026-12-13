# 10. Setup and run

These are step-by-step instructions taken from the code and READMEs at `bf1a2dec78`. NHAI PDFs, standards PDFs and run outputs must stay **outside git** (`plugins/dsh-dpr-extract/README.md`, Rules paragraph).

## 1. Prerequisites
* Python ≥ 3.10 (CI uses 3.11 for the sidecar) (`sidecar/pyproject.toml:5`, `.github/workflows/hyperion-ci.yml:91-93`).
* PostgreSQL 16+ with the `vector` and `pgcrypto` extensions (`schemas/migrations/0001_core.sql:1-3`). CI uses `pgvector/pgvector:pg17`.
* Node ≥ 20.19 for the workbench (README; tested on 22.23). CI uses Node 24 (`ui/workbench/README.md:15`, `hyperion-ci.yml:31-32`).
* Optional: the DSH office-kit (BOQ engine 2), a local OpenAI-compatible model server, a GPU runtime (Kaggle or Colab).

## 2. Database
```bash
createdb hyperion                       # any local database
psql -d hyperion -c "create extension if not exists vector"
export HYPERION_DSN=postgresql://<user>@127.0.0.1/hyperion   # must be local (tools.ensure_local_dsn)
```
The migrations create `pgcrypto` themselves (`0001_core.sql:2`). The dev script also creates `vector` first (`ops/reset-db.sh:9`).

## 3. Sidecar
```bash
cd plugins/dsh-dpr-extract/sidecar
python -m pip install -e '.[test]'            # add ,office for BOQ (openpyxl), ,embed for the real embedder
python -m hyperion_extract.cli migrate        # applies 0001..0011 once each
python -m hyperion_extract.cli ingest-standard <IRC37-2018.pdf> --source-url <url> --edition IRC:37-2018
python -m hyperion_extract.cli load-rules     # rule cards; clause rules need the standard ingested first
python -m hyperion_extract.cli register <PROJECT> "<file.pdf>" <doc_type> --ingest   # repeat per document
python -m hyperion_extract.cli validate <PROJECT> [--coverage <from> <to>]
python -m hyperion_extract.cli gate <PROJECT> /tmp/gate --repo-root ../../..
python -m hyperion_extract.cli export-workbench <PROJECT> <out.json>   # optional static snapshot
```
* Document types used by the dev script: `traffic_report`, `pavement_report`, `main_report`, `schedule_a`..`schedule_d`, `tcs_drawing`, `tcs_schedule`, `plan_profile` (`ops/reset-db.sh:19-28`).
* `load-rules` raises if a clause rule's clause or evidence phrase is missing from the ingested edition (`rules.py:27-39`). Ingest the standard **before** loading rules.
* `dpr_validate` (workbench and tools) requires a complete project setup (`tools.py:102-103`). The CLI `validate` does not.
* Real embeddings on CPU: install `.[embed]`, set `HYPERION_EMBED_MODEL` (plus `HYPERION_EMBED_REVISION`), then run `python -m hyperion_extract.cli embed-backfill` (`cli.py:28`, `100-101`, `embed.py:113-138`).
* Benchmark replay: `python -m hyperion_extract.cli replay <PROJECT> <package.zip|dir> --map <replay-map.json>`. Package and map stay outside git (`cli.py:29-30`).

## 4. Pipeline locally (CPU)
```bash
cd plugins/dsh-dpr-extract/pipeline
HYP_INPUT_ROOT=<folder with PDFs and aux/targets.json, aux/chunks.jsonl> HYP_OUT_DIR=<out> HYP_DRY=1 python hyperion_gpu_pipeline.py
```
`HYP_DRY=1` runs classification only (no Docling, VLM or embeddings) (`hyperion_gpu_pipeline.py:26`, `74-77`). A non-dry CPU run loads Qwen2.5-VL in float32 and limits Plan & Profile to 12 pages (`:229-233`, `406`). Expect it to be very slow; no CPU timing is recorded in code. A dry run cannot be imported (`live_import.py:72-73`).

## 5. Pipeline on Colab
1. Put `hyperion-inputs.zip` and `NH 753B - Plan & Profile.pdf` in Drive `My Drive/Agent Workspace/hyperion/inputs/` (notebook cell 1). Optionally add an `embeddinggemma-300m` folder there (Colab A, cell 3).
2. Open `pipeline/colab/hyperion_colab_A_embeddings.ipynb`, set the runtime to **T4 GPU**, and Run all. Results go to Drive `.../hyperion/live/colab-embed`.
3. Open `pipeline/colab/hyperion_colab_B_extraction.ipynb`, set the runtime to T4 (or L4/A100 for the 7B model), optionally set `SHARD` and `STAGES` in cell 5, and Run all. Results go to `.../hyperion/live/colab-extract`.
4. Copy each run folder next to the database and run:
```bash
python -m hyperion_extract.cli import-live <PROJECT> <run_dir>
python -m hyperion_extract.cli validate <PROJECT>
```
The project's documents must already be **registered and ingested with the same bytes** (SHA-256 match). Facts on pages that were never ingested are skipped (`live_import.py:97-103`, `136-138`).

## 6. Workbench
```bash
cd ui/workbench
npm ci
export HYPERION_SIDECAR_DIR=$PWD/../../plugins/dsh-dpr-extract/sidecar HYPERION_DSN=... [HYPERION_PYTHON=python3]
npm run dev            # dev server with the /api/dpr bridge
# or
npm run build && npm run serve    # standalone server on 127.0.0.1:5180
```
* Without `HYPERION_SIDECAR_DIR` the API answers 404 "bridge disabled" (`server/dpr-bridge.mjs:204`).
* Add the first Admin to turn sign-in on: `SAARTHI_NEW_PASSWORD=... node server/auth.mjs add --username <u> --email <e> --name "<Name>" --role admin` (`server/auth.mjs:263-268`). You can also use Settings → Accounts while sign-in is off (`dpr-bridge.mjs:254-269`).
* Ask: configure a model under Settings → Models (Admin) or with `HYPERION_LLM_BASE_URL` and `HYPERION_LLM_MODEL`. A non-local model needs both `llm.allowRemote` and `SAARTHI_ALLOW_REMOTE_LLM=1` (section 07).
* BOQ: install the `office` extra and set `HYPERION_BOQ_WORKBOOK`, plus `HYPERION_DSOFFICE_DIR` for engine 2 (sections 05 and 09).

## 7. Resetting a dev database
`plugins/dsh-dpr-extract/ops/reset-db.sh` is the end-to-end reference sequence. It is machine-specific (`/workspace/hyp-live`, port 5433) and **not portable** as written (`ops/reset-db.sh:1-36`).
