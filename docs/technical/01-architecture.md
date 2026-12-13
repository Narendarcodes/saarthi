# 01. System overview and architecture

All file references are pinned to `dev/p0` at commit `bf1a2dec78` (full SHA `bf1a2dec789d557c81adf5da40fd8c9cb481ed29`) and are written as `path:line`. If a claim could not be confirmed in the code, it is marked **UNVERIFIED**.

> Naming: the product is called SAARTHI. Code identifiers, paths and environment variables still say `hyperion` (`hyperion_extract`, `HYPERION_*`), on purpose (`plugins/dsh-dpr-extract/docs/ARCHITECTURE.md:3-5`).

## 1. What the system does

Saarthi reviews highway Detailed Project Reports (DPRs) on the reviewer's own machine. It reads PDFs and cost workbooks, pulls out engineering facts and records where each one is printed, runs deterministic checks, and shows each finding with its evidence so an officer can accept, reject or comment on it. The officer's decisions feed an observation register and a letter (`README.md:5-9`).

The repository is a fork of a large TypeScript monorepo, the DeepSeek Harness ("DSH"). Saarthi's own code is a small part of it:

| Component | Path | Language / runtime | Role |
|---|---|---|---|
| Sidecar (`hyperion-extract` 0.1.0) | `plugins/dsh-dpr-extract/sidecar/` | Python ≥ 3.10 (`pyproject.toml:5`) | Ingestion, text layer, routing, reconciliation, facts, rules, findings, RAG, BOQ, release gate, the `dpr_*` tool layer, CLI, tool server, job runner |
| Schemas | `plugins/dsh-dpr-extract/schemas/` | SQL, JSON | Postgres migrations `0001`–`0011`, rule cards, IRC requirement specs |
| GPU pipeline | `plugins/dsh-dpr-extract/pipeline/` | Python script plus two Colab notebooks | Optional batch extraction on Kaggle or Colab GPUs: Docling, Qwen2.5-VL, EmbeddingGemma |
| DSH plugin | `plugins/dsh-dpr-extract/plugin/` | TypeScript (Cordis plugin) | Registers `dpr_*` tools inside a DSH agent host and shells out to the sidecar (`plugin/src/index.ts:1-16`) |
| Agent preset | `plugins/dsh-dpr-extract/preset/` | YAML, TS | `saarthi` preset for headless DSH Ask runs (`preset/saarthi.patch.yml:1-12`) |
| Workbench | `ui/workbench/` | React 19 + Vite 8 front end, Node `node:http` server | The reviewer's app plus the `/api/dpr` bridge to the sidecar (`ui/workbench/package.json:1-30`) |
| Database | external | PostgreSQL 16+ with `pgvector` and `pgcrypto` | Every stored fact, finding, decision, chunk and vector (`schemas/migrations/0001_core.sql:1-3`) |

The workbench is **outside** the pnpm workspace. It has its own `package-lock.json` (`ui/workbench/package.json:6`). The sidecar folder is also outside the pnpm workspace globs (`plugins/dsh-dpr-extract/README.md:9-10`).

## 2. How the components talk

```mermaid
flowchart LR
  subgraph Inputs["Inputs (never in git)"]
    PDF["DPR PDFs<br/>(reports, Schedules A–D,<br/>TCS, Plan & Profile)"]
    XLSX["Cost workbook (.xlsx)"]
    STD["IRC / MoRTH standard PDFs"]
  end
  subgraph GPU["Optional GPU batch (Kaggle / Colab)"]
    GP["hyperion_gpu_pipeline.py<br/>classify → Docling → Qwen2.5-VL<br/>→ EmbeddingGemma-300m"]
  end
  subgraph Sidecar["Python sidecar (CPU, local)"]
    REG["registry: register + ingest<br/>(text layer, health, router, chunks)"]
    LIVE["live_import: import-live"]
    REC["reconcile: verified / ocr_sourced /<br/>conflict / unextracted"]
    RULES["t2p / tcs / xdoc + findings.record"]
    RAG["rag.search (FTS + pgvector, RRF)"]
    BOQ["boq.py engine 1 (Decimal)<br/>+ office-kit engine 2"]
    GATE["gate.py release gate"]
    TOOLS["tools.py dpr_* (JSON in/out)"]
  end
  DB[("PostgreSQL + pgvector<br/>core / standards / validation")]
  subgraph WB["Workbench (ui/workbench)"]
    SRV["server/main.mjs + dpr-bridge.mjs<br/>/api/dpr (createApi)"]
    TW["toolWorker → toolserver.py<br/>(fast + heavy lanes)"]
    UI["React app: Overview, Evaluation Centre,<br/>IRC checks, Report (register + letter), Ask"]
  end
  LLM["OpenAI-compatible model<br/>(local by default)"]
  PDF --> REG --> DB
  PDF -. mounted .-> GP -- "facts.jsonl, embeddings.npz,<br/>run_manifest.json" --> LIVE --> REC --> DB
  STD --> REG
  DB --> RULES --> DB
  DB --> RAG
  XLSX --> BOQ --> SNAP["BOQ snapshot JSON<br/>(HYPERION_BOQ_DIR)"]
  DB --> GATE
  UI <--> SRV <--> TW <--> TOOLS <--> DB
  TOOLS --> BOQ
  SRV <--> LLM
  UI -- "accept / not applicable / disagree / comment" --> SRV
```

### 2.1 Workbench to sidecar

* The browser calls `/api/dpr/...` on the same origin. `server/main.mjs` hands any `/api/dpr` path to `createApi()` after a DNS-rebinding host check (`ui/workbench/server/main.mjs:34-40`). In development, the Vite plugin mounts the same handler (`ui/workbench/server/dpr-bridge.mjs:475`).
* `createApi()` serves project-scoped routes `/p/:project/<route>` and older unscoped routes that read `HYPERION_PROJECT` and return a `Deprecation` header (`dpr-bridge.mjs:192-212`, `server/projectPath.mjs:1-21`).
* Every request must come from a loopback socket and carry an allowed `Host` header. Any non-GET request also needs `x-saarthi-client: workbench` and a matching `Origin` (`dpr-bridge.mjs:161-178`, `213-219`).
* A tool call reaches Python in one of two ways:
  1. Through a long-lived **tool server** (`python -m hyperion_extract.toolserver`), which reads one JSON request per line on stdin and writes one JSON reply per line (`sidecar/hyperion_extract/toolserver.py:1-6`). There are two lanes: `heavy` for embedding searches and the snapshot export, and `fast` for everything else. Each tool has its own timeout (`dpr-bridge.mjs:30-54`).
  2. Through a one-off process, `python -m hyperion_extract.cli tool <name> '<json>'`, when `SAARTHI_WORKER=0` is set or a call needs a longer timeout than its lane allows (`dpr-bridge.mjs:50-60`).
* Both paths go through `tools.run_tool()`. It commits for tools listed in `WRITES` and rolls back otherwise (`sidecar/hyperion_extract/tools.py:537-560`).

### 2.2 DSH plugin to sidecar

The DSH plugin (`name = 'dsh-dpr-extract'`, `inject = ['tools']`) wraps each `dpr_*` tool with `defineTool` and runs the sidecar CLI through `src/sidecar.ts` (`plugin/src/index.ts:8-16`, `51-89`). Its config fields are `python`, `sidecarDir`, `dsn`, `timeoutMs` (default 300 000 ms), `tools` (an allow-list) and `omitKeys` (`plugin/src/index.ts:18-37`).

### 2.3 Ask (assistant)

`POST /ask` first resolves the model through `llmState()`. If the model is remote and not allowed, the route answers `403 REMOTE_LLM_BLOCKED`. If no model is configured, it answers 404 (`dpr-bridge.mjs:360-362`). Otherwise `askAnswer()` tries the DSH headless runtime with the `saarthi` preset and falls back to the direct OpenAI-compatible tool loop in `llm-ask.mjs` (`dpr-bridge.mjs:74-82`). Section 07 has the full details.

## 3. Data flow: from uploaded documents to findings, the letter and the gate

1. **Register.** `register_document()` hashes the file (SHA-256). If the hash already exists, it does nothing. Otherwise it creates `core.source_documents` and `core.document_revisions` rows, supersedes the previous revision of the same filename, and deactivates that revision's evidence chunks. `.xlsx` and `.pptx` files are accepted, and macro, binary and encrypted Office files are rejected (`sidecar/hyperion_extract/registry.py:28-86`).
2. **Ingest (CPU baseline).** For each PDF page, the sidecar loads the PyMuPDF text layer, runs health checks and routes the page to a class. It stores `core.page_classifications` with the printed page label, then splits usable text into narrative chunks of at most 1 200 characters. Chunks are embedded only if an embedder is passed (`registry.py:89-99`, `141-188`).
3. **Optional GPU extraction.** The GPU pipeline produces `facts.jsonl`, `page_classes.jsonl`, `drawings.jsonl`, `vlm_calls.jsonl`, `docling/*.json`, `embeddings.npz` and `run_manifest.json` (`pipeline/hyperion_gpu_pipeline.py:1-13`). `import-live` matches each document by SHA-256 and re-checks every fact against the local text layer (`sidecar/hyperion_extract/live_import.py:1-14`, `69-192`).
4. **Replay (benchmark data).** `replay` loads reviewed facts from a benchmark package through a replay map (`sidecar/hyperion_extract/cli.py:29-30`, `replay.py:152`).
5. **Validate.** The T2P, TCS and XDOC modules read `core.fact_current` and write `validation.validation_runs`, `validation.findings` and `validation.evidence_links` through `findings.record()`. A database trigger enforces the lineage contract (`findings.py:1-48`, `schemas/migrations/0003_validation.sql:71-86`).
6. **Review.** Officer decisions go to the append-only `validation.review_decisions` table (`0003_validation.sql:51-54`, `65-69`). See section 08.
7. **Register and letter.** The front end builds the observation register (exported as `.xlsx`) and the observation letter (exported as `.docx`) from stored findings and decisions (`ui/workbench/src/review/register.ts:1-12`, `src/review/letterDoc.ts:1-12`, `src/screens/RegisterW5.tsx:97-98`, `src/screens/LetterW6.tsx:116-117`). An LLM may draft the letter's narrative, but only under the "No source, no claim" guard (`server/letter-llm.mjs:1-6`).
8. **Release gate.** `cli gate <project> <outdir>` runs read-only SQL checks and an optional data-leak scan. It writes `metrics.json` and `report.md` and exits with code 1 when any blocking check fails (`cli.py:60-68`, `gate.py:41-93`).
9. **BOQ.** `dpr_boq_check` runs engine 1 (Python `Decimal`) and engine 2 (a LibreOffice recalculation through the DSH office-kit) on a cost workbook. It saves a JSON snapshot under `HYPERION_BOQ_DIR`, not in Postgres (`tools.py:451-474`, `boq.py:1-10`, `377-392`).

## 4. Architectural principles enforced in code

| Principle | Where it is enforced |
|---|---|
| Local-only database | `ensure_local_dsn()` refuses non-local hosts unless `HYPERION_ALLOW_REMOTE_DB=1` (`tools.py:22`, `30-37`) |
| Source files stay local | `storage_uri NOT LIKE 'http%'` constraint (`0001_core.sql:20`, `0002_standards.sql:16`) |
| Local LLM by default | `llmFor()` blocks a non-local base URL unless both `llm.allowRemote` and `SAARTHI_ALLOW_REMOTE_LLM=1` are set (`server/llm-providers.mjs:7-8`, `32-44`). The sidecar's `dynreq._llm` checks only the environment variable (`dynreq.py:178-183`); see section 12 |
| Lineage contract | A deferred constraint trigger on `validation.findings` (`0003_validation.sql:71-86`), plus the gate (`gate.py:26-38`) |
| Unconfirmed clause rules never pass or fail | `findings.record()` downgrades `Passed`/`Failed` to `Review required` (`findings.py:22-25`) |
| Append-only audit | A trigger rejects UPDATE and DELETE on `review_decisions` and `lineage_events` (`0003_validation.sql:65-69`), and `UPDATE` is revoked from `hyperion_app` (`0004_views_grants.sql:33`) |
| Models never decide numbers | VLM prompts say "Never compute or guess" (`hyperion_gpu_pipeline.py:322-324`). Reconciliation re-checks values against the text layer (`reconcile.py:63-96`). Dynamic requirements are evaluated in code (`dynreq.py:8-15`). Ask numbers come from tool output (`llm-ask.mjs:60-73`, `110-118`) |
| No NHAI or standards data in git | Gate leak scan patterns (`gate.py:17-19`, `103-109`) |

## 5. Process and port map

| Process | Started by | Default bind | Source |
|---|---|---|---|
| Saarthi server (`npm run serve`) | `node server/main.mjs` | `127.0.0.1:5180` (`SAARTHI_HOST`, `SAARTHI_PORT`) | `server/main.mjs:52-58`, `package.json:13` |
| Vite dev server (`npm run dev`) | `vite` | `127.0.0.1:5180` per the workbench README (`vite.config.ts` not read) | `package.json:8`, `ui/workbench/README.md:19` |
| Tool servers (fast, heavy) | `toolWorker.mjs` on first call | stdin/stdout pipes | `server/toolWorker.mjs:1-12` |
| Job runner | `jobs.mjs` → `python -m hyperion_extract.jobs <id>` | none | `server/jobs.mjs:1-15` |
| PostgreSQL | operator | any local host. The dev script uses `127.0.0.1:5433` | `ops/reset-db.sh:6-9` |
| Local model servers probed by Model Hub | operator | Ollama 11434, LM Studio 1234, vLLM/llama.cpp 8000 on 127.0.0.1 | `server/models.mjs:3-7` |
