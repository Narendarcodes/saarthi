# 09. Configuration

Environment variables are listed **by name only**, never with values. The "Read at" column gives the first code reference. `.env.example` at the repo root belongs to the DSH monorepo and mentions only one Saarthi/Hyperion name (by grep count). Saarthi has no `.env` file of its own in git.

## 1. Sidecar (Python)

| Variable | Purpose | Read at |
|---|---|---|
| `HYPERION_DSN` | Local Postgres DSN for the sidecar and CLI. Required | `sidecar/hyperion_extract/db.py:15-18`, `tools.py:31` |
| `HYPERION_ALLOW_REMOTE_DB` | `=1` disables the local-only DSN check (not for NHAI data) | `tools.py:32` |
| `HYPERION_TEST_DSN` | Enables DB tests (pytest). Tests are skipped when unset | `sidecar/tests/test_db_e2e.py:18-19` |
| `HYPERION_EMBED_MODEL` | HF repo id or local snapshot path for the real embedder. Unset = mock | `embed.py:113-119` |
| `HYPERION_EMBED_REVISION` | Pinned revision, part of `model_id` | `embed.py:119` |
| `HYPERION_EMBED_DEVICE` | Embedder device (default `cpu`) | `embed.py:119` |
| `HYPERION_EMBED_DENSE_FLOOR` | Dense cosine floor for real embedders (code default 0.40) | `embed.py:76` |
| `HYPERION_EMBED_AT_INGEST` | `=0` skips embedding during `register`/`ingest-standard` | `cli.py:58` |
| `HYPERION_ALLOW_LIVE` | `=1` permits the live engine adapters (still not implemented) | `adapters.py:67` |
| `HYPERION_XIAOMI_MODEL`, `HYPERION_GRANITE_MODEL` | Model ids for the live adapters | `adapters.py:104`, `114` |
| `HYPERION_IMPORT_ROOT` | Root that KB imports and setup imports must stay inside (default `/data/home/saarthi`) | `kb_import.py:31`, `project_setup.py:22` |
| `HYPERION_BOQ_DIR` | BOQ snapshot and render directory (default `~/.saarthi/boq`) | `boq.py:9`, `378` |
| `HYPERION_DSOFFICE_DIR` | DSH office-kit directory (engine 2 and cell renders). Unset = engine 2 not run | `tools.py:423-441` |
| `SAARTHI_DSH_NODE` | Node binary put first on PATH for `npx dsoffice`, also used by DSH Ask | `tools.py:428`, `server/dsh-ask.mjs:29` |
| `HYPERION_LLM_BASE_URL`, `HYPERION_LLM_MODEL`, `HYPERION_LLM_API_KEY` | OpenAI-compatible model for `dynreq` (and the workbench's base layer) | `dynreq.py:179` |
| `SAARTHI_ALLOW_REMOTE_LLM` | `=1` allows a non-local model (sidecar: alone; workbench: together with `llm.allowRemote`) | `dynreq.py:182`, `server/llm-providers.mjs:58` |
| `GITHUB_SHA` | Commit recorded in gate provenance | `gate.py:91` |
| `HYPERION_EXPORT_PATH` | Test-only export path | `sidecar/tests/test_db_e2e.py:287` |
| `HYP_DATA` | Private data folder for `scripts/eval_live_accuracy.py` | `sidecar/scripts/eval_live_accuracy.py:5`, `13` |

## 2. GPU pipeline

| Variable | Purpose | Read at |
|---|---|---|
| `HYP_INPUT_ROOT` | Input root (default `/kaggle/input`) | `pipeline/hyperion_gpu_pipeline.py:24` |
| `HYP_OUT_DIR` | Output directory (default `/kaggle/working/out`) | `:25` |
| `HYP_DRY` | `=1` CPU smoke test | `:26` |
| `HYP_VLM` | Force a Qwen2.5-VL id | `:27` |
| `HYP_MAX_PIXELS` | VLM processor max_pixels | `:28` |
| `HYP_DRAWING_LIMIT` | Max pages per drawing document | `:29` |
| `HYP_STAGES` | Comma list of stages | `:30` |
| `HYP_SHARD` | `i/n` VLM job sharding | `:31` |
| `HYP_EMBED_DIR` | EmbeddingGemma folder | `:33` |
| `HYP_SPLIT_MODEL_MB` | Split the saved embedder into parts of N MB | `:34` |
| `KAGGLE_KERNEL_RUN_TYPE`, `COLAB_GPU` | Host detection for the manifest | `:495` |

## 3. Workbench server (Node)

| Variable | Purpose | Read at |
|---|---|---|
| `HYPERION_SIDECAR_DIR` | Sidecar folder. Unset = API disabled (404) | `server/dpr-bridge.mjs:192`, `204` |
| `HYPERION_PYTHON` | Python executable (default `python3`) | `dpr-bridge.mjs:58`, `server/toolWorker.mjs:10` |
| `HYPERION_PROJECT` | Project for the deprecated unscoped routes | `dpr-bridge.mjs:199-200` |
| `HYPERION_STD_EDITION` | Standards edition for Ask (default `IRC:37-2018`) | `dpr-bridge.mjs:368` |
| `HYPERION_REVIEWER` | Reviewer name when sign-in is off | `dpr-bridge.mjs:179` |
| `HYPERION_USERS_FILE` | Accounts file (default `~/.saarthi-users.json`) | `server/auth.mjs:21` |
| `HYPERION_SETTINGS_FILE` | Settings file (default `~/.saarthi-settings.json`) | `server/settings.mjs:5`, `26` |
| `HYPERION_CREDENTIALS_FILE` | Credentials file (default `~/.saarthi-credentials.json`) | `server/credentials.mjs:11` |
| `HYPERION_UPLOAD_DIR` | Upload folder (default `<HYPERION_IMPORT_ROOT or /data/home/saarthi>/src/inputs/uploads`) | `server/upload.mjs:12-13` |
| `HYPERION_BOQ_WORKBOOK` | Workbook path for `POST /boq-run` and cell renders | `server/boq.mjs:3`, `18` |
| `HYPERION_LLM_BASE_URL`, `HYPERION_LLM_MODEL`, `HYPERION_LLM_API_KEY` | Base-layer model (provider `deployment`) | `server/llm-providers.mjs:26-34` |
| `SAARTHI_ALLOW_REMOTE_LLM` | Server half of the remote-model opt-in | `llm-providers.mjs:58` |
| `SAARTHI_HOST` | Bind address (default `127.0.0.1`), also allowed in `Host` | `server/main.mjs:52`, `dpr-bridge.mjs:166` |
| `SAARTHI_PORT` | Port (default `5180`) | `main.mjs:53` |
| `SAARTHI_ALLOWED_HOSTS` | Extra `Host` names (comma list) | `dpr-bridge.mjs:168` |
| `SAARTHI_WORKER` | `=0` disables the long-lived tool servers | `dpr-bridge.mjs:52` |
| `SAARTHI_DSH` | `=0` disables the DSH Ask runtime | `server/dsh-ask.mjs:24` |
| `SAARTHI_DSH_ROOT` | Repo root for the DSH runtime | `dsh-ask.mjs:25` |
| `SAARTHI_DSH_TIMEOUT_MS` | DSH Ask timeout (default 90 000) | `dsh-ask.mjs:29` |
| `SAARTHI_LLM_API_KEY` | Set **by the bridge** for the DSH child (the resolved Ask key). Not an operator setting | `dsh-ask.mjs:129`, `preset/saarthi.patch.yml:10` |
| `SAARTHI_NEW_PASSWORD` | Password for `node server/auth.mjs add` | `auth.mjs:263-268` |
| `NODE_USE_ENV_PROXY` | `=1` makes Node `fetch` honour `HTTPS_PROXY` | `plugins/dsh-dpr-extract/README.md` (variables table) |

Test-only: `T85_SIDECAR_DIR` (`ui/workbench/tests/t85-project.test.mjs:49`), `SAARTHI_T27_KEY` (`tests/t86-discover-gate.test.mjs:17`), `HYPERION_TEST_TOOL_DSN` (`plugins/dsh-dpr-extract/plugin/tests/sidecar.test.ts:10`).

Dev scripts only: `HYPERION_MODE` (`ops/reset-db.sh:29`), plus machine paths sourced from `/workspace/hyp-live/bin/env.sh` (`ops/reset-db.sh:5`).

## 4. Settings namespaces (file-backed, not env)

| Namespace | Admin | Shape | Source |
|---|---|---|---|
| `llm` | yes | `providers.<id> {name, api, baseUrl, apiKeyEnv?, models[]}`, `routes {ask, letter}`, `allowRemote?` | `server/llm-providers.mjs:12-22`, `43` |
| `theme` | no | `appearance` (light, dark, system), `fontSize` 12-20 (default 14) | `server/settings.mjs:23` |
| `ask` | no | `transcriptView` (normal, compact) | `server/settings.mjs:24` |

## 5. Ports

| Port | What | Source |
|---|---|---|
| 5180 | Saarthi server and dev server | `server/main.mjs:53`, `ui/workbench/README.md:19` |
| 5181 | `vite preview` | `ui/workbench/README.md:21` |
| 5432 | Postgres in CI | `.github/workflows/hyperion-ci.yml:80` |
| 5433 | Postgres in the dev reset script | `ops/reset-db.sh:6-9` |
| 11434 / 1234 / 8000 | Ollama / LM Studio / vLLM probes | `server/models.mjs:3-7` |

## 6. Scripts and Makefile targets

**Workbench `npm` scripts** (`ui/workbench/package.json:7-14`): `dev` (vite), `build` (`tsc --noEmit && vite build`), `typecheck`, `preview`, `test` (Node `--test` over 55 listed files; `tests/` holds 56), `serve` (`node server/main.mjs`).

**Root `Makefile`** (DSH monorepo, not Saarthi-specific) (`Makefile:1-35`): `help`, `build` (`pnpm run build`), `clean`, `web` (`pnpm run start:web`), `desktop`, `dev-web`, `dev-desktop`. `ARGS` forwards flags. **None of these build or run Saarthi's workbench or sidecar.**

**Ops scripts** (`plugins/dsh-dpr-extract/ops/`): `reset-db.sh` drops and rebuilds the dev database end to end (migrate, IRC:37, rules, 9-10 PDFs, optional replay or import-live, embed-backfill, validate, gate, export, corridor). It is written for one machine (`/workspace/hyp-live`, port 5433) (`ops/reset-db.sh:1-36`). `env-embed.sh` sets the embedder variables for that machine (`ops/env-embed.sh:1-4`).

**Workbench script**: `ui/workbench/scripts/extract_corridor.py` writes `public/data/corridor.json` from the Schedule B PDF (`ops/reset-db.sh:33`).
