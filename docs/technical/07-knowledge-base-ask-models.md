# 07. Knowledge base, Ask Saarthi, Model Hub and local-only mode

## 1. Knowledge base (IRC codes, clauses, rules)

### 1.1 Standards ingestion paths
| Path | Entry | Notes | Source |
|---|---|---|---|
| CLI (first target IRC:37-2018) | `cli ingest-standard <pdf> --source-url ... --edition IRC:37-2018` → `standards.ingest_standard` | Edition read from the printed identity, never the URL filename. A clause is accepted only if it continues the sequence. Equations missing from the text layer are flagged `formula_text_layer_ok=false` | `sidecar/hyperion_extract/standards.py:1-11`, `124`; `cli.py:20`, `80-81` |
| Workbench / tool `dpr_kb_import` | `POST /kb {action:'import', issuer:'IRC'\|'MoRTH', edition, pdf}` → `kb_import.ingest` | PDF must be inside `HYPERION_IMPORT_ROOT` (default `/data/home/saarthi`). Issuer must be IRC or MoRTH. The **edition you enter must match** the one identified from the first 12 pages, or it is refused. A duplicate SHA is a no-op. A scanned PDF with no numbered clauses is refused | `sidecar/hyperion_extract/kb_import.py:30-41`, `96-153`; `ui/workbench/server/kb.mjs:1-27` |

Identity: IRC by regex on the first 12 pages (`IRC:SP:nn-YYYY` or `IRC:nn-YYYY`). MoRTH needs "Ministry of Road Transport" plus a revision or year (`kb_import.py:43-66`).

Chunks: one `clause_text` chunk per clause, split at 1 500 characters with the heading `"<edition> cl. <no> <heading>"` repeated (`kb_import.py:134-139`, `standards.py:184-189`). The parse report (clauses, tables, equations in the text layer or needing extraction, pages with text, figure pages, passages, embedder name and whether it is the mock) is stored in `standards.editions.parse_report` (`kb_import.py:140-151`, `0009_kb_import.sql:2`). Licence note: "All rights reserved; local processing only, no redistribution" (`kb_import.py:117-119`).

### 1.2 Rules in the KB
* Rule cards and their loading are covered in section 04.
* Expert Confirm or Reject: `POST /kb {action:'rule', rule_id, version, decision:'accept'|'reject', reason}`. The reviewer name and, since #29, `reviewer_id` are added by the bridge, never the page (`kb.mjs:4`, `14-21`). `kb_import.rule_review` sets `approval_status` and writes an append-only `review_decisions` row with target `rule` and id `<id>@<version>` (`kb_import.py:154-177`). Changing a rule does not re-run checks: "Re-run checks for the change to reach findings" (`kb_import.py:176`).
* `GET /kb` → `dpr_kb_overview`: parse reports and codes cited by the project that are missing from the library (`kb.mjs:2`, `10`, `kb_import.py:179`).
* Roles: a non-GET to `/kb` is **Admin-only** when sign-in is on (`ui/workbench/server/auth.mjs:229-237`).

### 1.3 Dynamic requirements
`dynreq.draft_clause()` asks the LLM (temperature 0, JSON mode, 90 s timeout) to turn one clause into requirement specs. Code validates each draft: the verbatim sentence must be in the clause, and expressions must pass the AST whitelist (`dynreq.py:178-226`, `39-85`). Values are read by `extract_value()` and kept only if the quote appears on the cited page (`dynreq.py:234-255`). An expert confirms each spec once per edition (`dynreq.py:15`).

## 2. Retrieval (`rag.py`)

`search(conn, corpus, query, project_id|edition, embedder, top_k=5, floor=0.0)` (`sidecar/hyperion_extract/rag.py:34-109`):

1. **Scope is mandatory:** evidence search needs `project_id`, standards search needs `edition`. Editions are never mixed (`rag.py:36-39`).
2. **Normalisation:** collapse whitespace and append expansions for msa, vdf, ldf, cvpd, cbr, ctb (`rag.py:16-23`).
3. **Exact clause route:** for standards, a query naming a clause (`cl. 4.5.1`, `IRC:37 4.6`) returns that clause's chunks with `fused = 1.0` (`rag.py:15`, `44-51`).
4. **Hybrid route:** lexical `ts_rank` over `plainto_tsquery('simple', q)`, with an OR fallback over up to 24 terms, plus dense `1 − cosine` over the embedder's own `model_id` vectors. Each takes `top_k*4` candidates and they are fused with **RRF, k = 60** (`rag.py:53-90`).
5. **Floors:** dense-only rows must exceed `max(floor, embedder.dense_floor)`. The default is 0.40 for real models (`HYPERION_EMBED_DENSE_FLOOR`) and 0.15 for the mock. With a real embedder, the search abstains unless some row's dense score clears the floor ("A13"), so stop-word lexical matches cannot answer off-topic questions (`rag.py:91-99`, `embed.py:76`).
6. **Logging:** every call writes `validation.retrieval_runs`. Results are "leads, not evidence" (`rag.py:6-7`, `101-109`).

## 3. Ask Saarthi

### 3.1 Routing
`POST /p/:project/ask` (`ui/workbench/server/dpr-bridge.mjs:360-384`):
1. `llmState()` → `llmFor('ask')`. If the model is blocked, the route answers **403 `REMOTE_LLM_BLOCKED`**. If none is configured, **404** (`dpr-bridge.mjs:361-362`, `server/llm-ask.mjs:13-27`).
2. Context: `{project: <path project>, edition: HYPERION_STD_EDITION || 'IRC:37-2018'}` (`dpr-bridge.mjs:368`).
3. `askAnswer()`: tries the **DSH headless runtime** with the `saarthi` preset (`dsh --profile headless --json`), unless `SAARTHI_DSH=0`. On any error it falls back to the **direct tool loop** (`dpr-bridge.mjs:74-82`, `server/dsh-ask.mjs:1-5`, `23-24`).
4. Streaming: with `Accept: application/x-ndjson`, AG-UI-named events are streamed (RUN_STARTED, STEP_STARTED/FINISHED, TOOL_CALL_START/RESULT, RUN_FINISHED, RUN_ERROR) (`dpr-bridge.mjs:369-378`).

When no model is configured at all, the front end can answer from tools with a deterministic router (mode `tools` or `offline` in the Ask log) (`ui/workbench/server/asklog.mjs:5`; the router itself is in `ui/workbench/src/ask/toolAnswer.ts:1-4`).

### 3.2 Tools Ask may use
`ASK_TOOLS = ['dpr_findings', 'dpr_standards_search', 'dpr_evidence_search', 'dpr_facts', 'dpr_boq_findings', 'dpr_boq_items']`, all read-only (`dpr-bridge.mjs:27`). The direct loop's `LLM_TOOLS` declaration is at `llm-ask.mjs:49`. The DSH preset registers the read-only `dpr_*` tools and disables bash, pwsh, jobs, fs, fs-search, web, todo and goal tools (`plugins/dsh-dpr-extract/preset/saarthi.patch.yml:44-60`).

### 3.3 Direct tool loop guardrails (`llm-ask.mjs`)
* **System prompt** (verbatim in code): answer only from tool results with no outside knowledge, a fixed tool-routing order (`dpr_findings` first for checks, `dpr_facts` for values, `dpr_standards_search` for clauses, `dpr_evidence_search` last), JSON reply `{"answer":[{"text","sources":["S1"]}]}`, every sentence must list its source ids, copy numbers exactly, and abstain with "No source found in the project or standards corpus." (`llm-ask.mjs:60-73`).
* **Scope forced by the server:** `scopedArgs()` overwrites `project` and `edition` from the context. The model cannot choose another project (`llm-ask.mjs:75-82`).
* **Tool allow-list:** a tool name outside `LLM_TOOLS` gets `ERROR: tool not allowed.` (`llm-ask.mjs:200-201`).
* **Source minting:** tool results become numbered sources `S1..Sn`, each with document, 1-based page, printed page, cell or rule, and bbox. Searches that abstain mint nothing. At most 5 search hits, 12 findings and 20 facts are minted per call (`llm-ask.mjs:85-108`).
* **Parsing:** sentences citing unknown ids become unsourced parts, which render UNVERIFIED. An unparseable reply becomes one "Model reply (unparsed)" card (`llm-ask.mjs:153-163`).
* **Components from tool output only:** FindingCards (non-pass first, at most 6) and ValueCompare cards are built from `dpr_findings` results, never from model text. Findings with a lineage problem are dropped (`llm-ask.mjs:110-138`).
* **Parameters:** `temperature: 0`, `tool_choice: 'auto'`, `maxRounds = 4` (the last round sends no tools), `redirect: 'error'`. A non-2xx reply throws, and the loop throws "LLM did not finish" after the last round (`llm-ask.mjs:169-216`).
* **Probe:** `GET <base>/models` with an 8 s timeout, cached 5 minutes. It never logs the key (`llm-ask.mjs:29-46`).

### 3.4 DSH path parameters
The preset's provider uses `retryPolicy {mode: normal, maxRetries: 1}`, `contextWindow: 128000` and `maxTokens: 1024` (`preset/saarthi.patch.yml:15-37`). The bridge passes the resolved `cfg` (base URL, model, key as `SAARTHI_LLM_API_KEY`) in the child environment (`dsh-ask.mjs:129`). The timeout is `SAARTHI_DSH_TIMEOUT_MS`, default 90 000 ms (`dsh-ask.mjs:29`).

### 3.5 Ask log
`POST /ask-log` → `dpr_ask_log`: question (max 2 000 characters), mode (`model`, `tools`, `offline`) and what the answer showed. It is appended to `review_decisions` with target `ask` and target id = project. The reviewer comes from the bridge (`asklog.mjs:1-31`, `0007_ask_log.sql:1-5`).

### 3.6 Letter narrative (also an LLM job)
`POST /letter-draft` → `draftLetter()` (`letter-llm.mjs:74-89`). The model sees only observation ids `O1..` and fact ids `F1..` (at most 80 items) built from stored findings (`letter-llm.mjs:9-30`). `guardDraft()` keeps a sentence only if it cites ids, every id exists, and every number in it appears in the cited items. Sentences in an observation's paragraph must cite that observation (`letter-llm.mjs:38-71`). Failed sentences stay on screen as UNVERIFIED and are **never exported** (`letter-llm.mjs:5`, `ui/workbench/src/review/letterDoc.ts:63`). Settings: temperature 0, JSON mode, 90 s timeout (`letter-llm.mjs:74-81`). The model never writes the facts block (values, pages, clauses, actions) (`letter-llm.mjs:6`).

## 4. Model Hub and model settings

* **Auto-detect** (`GET /models/detect`): probes loopback only, Ollama `127.0.0.1:11434/api/tags`, LM Studio `127.0.0.1:1234/v1/models`, vLLM/llama.cpp `127.0.0.1:8000/v1/models`, with an 800 ms timeout and at most 50 models each (`ui/workbench/server/models.mjs:1-14`).
* **Provider directory** (`GET /llm/providers`, Admin): providers are rows of the Admin-only `llm` settings namespace, each an OpenAI-compatible endpoint with a credential **reference** and a model list. `routes.ask` and `routes.letter` choose the model per job (`server/llm-providers.mjs:1-5`, `22`, `43`). The `HYPERION_LLM_*` environment is the read-only base layer, provider id `deployment` (`llm-providers.mjs:26-34`).
* **Discover** (`POST /llm/discover`) and **credentials** (`POST /credentials/set|unset`): credential values live in the environment or in `HYPERION_CREDENTIALS_FILE` (mode 600) and are **never sent to the browser**. An environment value wins and is read-only (`server/credentials.mjs:1-14`).
* **Settings document** (`GET /settings`, `POST /settings/mutate`): namespaces `llm` (Admin), `theme` and `ask`. Writes are path operations fenced by revision, and a stale write gets 409 (`server/settings.mjs:1-5`, `15-24`). The Settings → Models screen has an "Allow models outside this network" checkbox that sets or unsets `llm.allowRemote`. Its hint says whether the server half (`SAARTHI_ALLOW_REMOTE_LLM=1`) is set, using the `allowRemote` and `remoteEnv` fields that `directory()` returns (`ui/workbench/src/settings/ModelsSection.tsx:14`, `144-145`, `server/llm-providers.mjs:95`).

## 5. "No-cloud" / sovereign mode
There is no setting named "sovereign mode" or "no-cloud" in the code at `bf1a2dec78` (searching `ui/workbench/server` and `ui/workbench/src/settings` for "sovereign", "no-cloud" and "cloud" finds nothing): **UNVERIFIED as a named feature**. The behaviour that implements "no cloud" is:

| Layer | Rule | Source |
|---|---|---|
| Workbench LLM | `isLocal(baseUrl)`: exact `localhost`, `::1`, 127/8, 10/8, 172.16/12, 192.168/16, IPv6 ULA fc00::/7 and link-local fe80::/10. Anything else needs **both** `llm.allowRemote === true` (Admin setting) **and** `SAARTHI_ALLOW_REMOTE_LLM === '1'` (launch env), else `RemoteLlmBlocked` | `llm-providers.mjs:46-58`, `62-74` |
| Sidecar LLM (`dynreq`) | Same `_is_local` rule, but only `SAARTHI_ALLOW_REMOTE_LLM=1` is checked (no Admin half) | `sidecar/hyperion_extract/dynreq.py:160-183` |
| Database | non-local hosts refused unless `HYPERION_ALLOW_REMOTE_DB=1` | `tools.py:30-37` |
| Storage | `storage_uri NOT LIKE 'http%'` | `0001_core.sql:20`, `0002_standards.sql:16` |
| Network bind | loopback by default; `SAARTHI_HOST` opts in; Host allow-list | `server/main.mjs:52`, `dpr-bridge.mjs:161-170` |
| GPU pipeline | runs on Kaggle or Colab, so documents leave the machine for that step. The notebooks mount the owner's private Drive | `pipeline/README.md`, notebook cell 1 |
