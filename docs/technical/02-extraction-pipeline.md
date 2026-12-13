# 02. The hybrid extraction pipeline

Code: `plugins/dsh-dpr-extract/` at `bf1a2dec78`. Paths below are relative to that folder unless they start with `ui/` or a top-level directory.

Extraction has two halves that meet in one database:

* a **CPU path** that runs inside the sidecar on every registered PDF, with deterministic code only, and
* an optional **GPU batch path** (Kaggle or Colab) that runs models and writes files, which the sidecar then imports and re-checks.

The handoff is a folder of files (`facts.jsonl`, `run_manifest.json` and the rest). The sidecar never calls a model during ingestion. The GPU job never writes to the database.

## 1. Deterministic vs model steps

| Step | Deterministic or model | Code |
|---|---|---|
| File hash, registration, revision supersession | Deterministic | `sidecar/hyperion_extract/registry.py:58-86` |
| Office file validation (`.xlsx` sheets, `.pptx` slides; macro, binary and encrypted files rejected) | Deterministic | `registry.py:28-55` |
| Text layer: words with bbox, font, size, colour, flags, render mode; 300 dpi render | Deterministic (PyMuPDF) | `sidecar/hyperion_extract/textlayer.py:1-32`, `121` |
| Text-layer health: junk layer, hidden text, microtext, superscript loss, image-only page and regions | Deterministic | `textlayer.py:16-31`, `254` |
| Page class and engine route (CPU) | Deterministic rules | `sidecar/hyperion_extract/router.py:22-140` |
| Printed page label (`/PageLabels`, else footer number) | Deterministic | `registry.py:101-138` |
| Narrative chunking (≤ 1 200 characters on paragraph breaks) | Deterministic | `registry.py:89-99` |
| Standards clause parsing and chunking (≤ 1 500 characters per chunk, heading repeated) | Deterministic | `sidecar/hyperion_extract/standards.py:1-11`, `184-189` |
| Validators (length = To − From, totals, cumulative MSA, VDF swap, year ranges, duplicates, labels) | Deterministic | `sidecar/hyperion_extract/validators.py:38-193` |
| Reconciliation against the text layer | Deterministic | `sidecar/hyperion_extract/reconcile.py:63-96` |
| Rules, findings, gate | Deterministic | sections 04 and 06 |
| GPU page classification | Deterministic heuristics, refined by Docling table counts and VLM drawing results | `pipeline/hyperion_gpu_pipeline.py:133-174`, `209-213`, `418-420` |
| OCR, layout and tables | **Model**: Docling (layout model, TableFormer, EasyOCR) | `hyperion_gpu_pipeline.py:176-213`, `pipeline/README.md:6` |
| Targeted facts and drawing reads | **Model**: Qwen2.5-VL 7B or 3B | `hyperion_gpu_pipeline.py:215-428` |
| Embeddings | **Model**: EmbeddingGemma-300m (768-d), on GPU or on CPU via `embed-backfill` | `hyperion_gpu_pipeline.py:430-462`, `sidecar/hyperion_extract/embed.py:48-119` |
| Region OCR / page OCR / layout adapters (Xiaomi OCR-0, Granite Docling 2B) | **Model**, live mode **not implemented**. Only `mock` and `replay` work | `sidecar/hyperion_extract/adapters.py:1-117` |
| Clause-to-requirement drafting, DPR value reading (dynamic requirements) | **LLM** drafts and reads only; code verifies and evaluates | `sidecar/hyperion_extract/dynreq.py:1-15`, `178-255` |

## 2. CPU path in detail

### 2.1 Text layer and health checks (M1)
`load_pdf_page(pdf_path, page_index, dpi=300, ...)` builds a `PageLayer` of tokens whose bbox is normalised to 0..1 in render space (y grows downward, page rotation already applied) (`textlayer.py:12-14`, `121`). Health flags (`textlayer.py:16-31`):

* `junk_layer`: more than 50% of non-empty lines are a single character, with at least 200 lines.
* `hidden_text`: a visible-size token with no ink under it, text render mode 3, zero opacity, white on light, or a bbox off the page.
* `microtext`: render box under 1 px. Kept out of evidence and reported separately.
* `superscript_loss`: flattened exponents are re-joined as `^` in `tokens[].norm`.
* `image_only`: no usable text, or images covering ≥ 60% of the page with fewer than 20 words. OCR lines that no text-layer token overlaps are listed as `image_only_regions`.

During ingestion, pages are rendered at **100 dpi**, not 300 (`registry.py:141`, `162`). `import-live` re-checks values at **72 dpi** (`live_import.py:146`).

### 2.2 Router (M2)
`classify()` assigns one of: `scanned`, `plan_profile`, `tcs_drawing`, `schedule_bc`, `tcs_schedule`, `formula`, `pavement`, `traffic`, `other`. It uses signals computed from visible tokens only: drawing-number regex `/(TCS|P&P)/\d+`, TCS id counts, chainage counts, vocabulary counts, report headers, clause numbers, formula marks, and rows carrying 4 or more numbers (`router.py:41-121`). Each class maps to a (primary, fallback, always-review) engine route, for example `traffic: (xiaomi-region, granite-2b, False)` and `plan_profile: (text-layer, human, True)` (`router.py:27-38`). The router also adds escalation notes for formulas, junk layers, hidden text, image-only regions and table geometry (`router.py:124-140`). The rules were tuned on a 20-page NH-753B sample and are "a starting point rather than a validated classifier" (`router.py:10-12`).

`ingest_revision()` stores `needs_engine = []` only for usable `other` pages. Every other page records its primary engine (`registry.py:166-172`). **No code runs those engines at ingestion.** The live adapters raise `LiveInferenceUnavailable` (`adapters.py:63-76`, `97-98`).

### 2.3 Evidence chunks
Only usable, non-scanned pages are chunked. Each chunk records `pdf_page_index`, `char_start` and `char_end` (`registry.py:175-183`). `HYPERION_EMBED_AT_INGEST=0` disables embedding at registration so vectors can come later from `import-live` or `embed-backfill` (`cli.py:57-59`).

## 3. GPU batch path (`pipeline/hyperion_gpu_pipeline.py`)

`PIPELINE_VERSION = "hyperion-gpu-pipeline/2"` (`hyperion_gpu_pipeline.py:35`).

### 3.1 Inputs, configuration and installation
* PDFs: every `*.pdf` under `HYP_INPUT_ROOT` (default `/kaggle/input`). Dataset files named `<folder>__<file>` keep the part after `__` as the original filename (`hyperion_gpu_pipeline.py:24`, `91`, `119-124`).
* `aux/targets.json`: which parameter codes to read on which pages, with no values. `aux/chunks.jsonl`: chunk texts to embed, keyed by SHA-256 (`:8-12`, `92-93`).
* Document role is guessed from the filename, for example "plan & profile" → `plan_profile`, "tcs schedule" → `tcs_schedule` (`:104-116`).
* Environment knobs: `HYP_OUT_DIR`, `HYP_DRY` (CPU smoke test, skips Docling, VLM and embeddings), `HYP_VLM`, `HYP_MAX_PIXELS`, `HYP_DRAWING_LIMIT`, `HYP_STAGES` (default `docling,vlm_targets,vlm_drawings,embeddings`; classification always runs), `HYP_SHARD` (`i/n` splits VLM jobs across machines), `HYP_EMBED_DIR`, `HYP_SPLIT_MODEL_MB` (`:24-34`).
* When not a dry run, the script installs `pymupdf>=1.24,<2`, `docling`, `qwen-vl-utils`, `sentence-transformers>=5.1` and `accelerate` at run time, **unpinned except where shown** (`:74-77`).
* Device: `cuda` if torch sees a GPU, else `cpu`. `MAX_PIXELS` defaults to `1280*28*28` on CUDA and `640*28*28` on CPU (`:81-88`).

### 3.2 Stage 1: page classification (always runs)
Heuristics per page (`:133-160`):
* `scanned` if fewer than 50 characters and images cover more than 50% of the page.
* `drawing` if the role is `tcs_drawing` or `plan_profile`, or the page is landscape with more than 400 vector paths and fewer than 4 000 characters.
* `table` if more than 35% of words are numeric and there are more than 60 words.
* `cover_or_blank` under 200 characters, else `text`.

`text_layer_usable = chars >= 50`. Each record carries `source_sha256`, `page_index`, a `page_sha256` of the rawdict repr, and `classifier_version` (`:163-173`). After Docling runs, a `text` page that has Docling tables becomes `table` (`:209-213`).

### 3.3 Stage 2: Docling (OCR, layout, tables)
`PdfPipelineOptions(do_ocr=True, do_table_structure=True)` with `AcceleratorOptions(device=DEVICE, num_threads=4)`. Every document except `plan_profile` is converted. The full Docling dict goes to `docling/<sha256[:16]>.json`, and each table's grid, bottom-left bbox and page height is kept in memory (`:179-206`). Docling table grids are **not exported** as facts, and `live_import` uses only per-page table counts (`live_import.py:113-114`). On any exception, the stage logs and continues (`:207-208`).

### 3.4 Stage 3: Qwen2.5-VL
* Model choice: `HYP_VLM`, else `Qwen/Qwen2.5-VL-7B-Instruct` when total CUDA memory is at least 28 GiB, else `Qwen/Qwen2.5-VL-3B-Instruct`. It loads in float16 with `device_map="auto"` on CUDA and float32 on CPU. The processor gets `max_pixels=MAX_PIXELS`. The revision comes from `huggingface_hub.model_info(...).sha`, else `"unknown"` (`:220-240`).
* Rendering: long side 1 800 px for targets. Drawings use 2 000 px (TCS, P&P) or 1 600 px (Schedules C and D) on CUDA, and 1 400 px on CPU (`:243-247`, `415`).
* Generation: greedy (`do_sample=False`, so there is no temperature), `max_new_tokens` of 256 for scalars, 3 072 for tables and 1 536 for drawings (`:250-260`, `357`, `374-375`, `415`). **No retries:** each target or page is tried once, and a failure is logged and skipped (`:396-397`, `421-422`).
* JSON parsing: strip code fences, then try the outermost `{...}`, then `[...]` (`:263-275`).
* Prompts (verbatim in code):
  * `SCALAR_PROMPT`: return `{"value","quote","found"}` exactly as printed. "Never compute or guess; if it is not on this page, found=false" (`:322-324`).
  * `TABLE_PROMPT`: transcribe every data row of the table with the given printed columns. "Copy values exactly as printed … Do not invent rows" (`:325-327`).
  * `DRAWING_PROMPTS` for `tcs_drawing`, `plan_profile`, `schedule_c` and `schedule_d`, each a fixed JSON schema with "Copy numbers/values exactly as printed" (`:328-339`).
* 3a, targeted facts: a scalar becomes `{kind:"scalar", code, fact_key, raw_value, quote, bbox, ...}`. A table row becomes `{kind:"table_row", fact_key:"<code>.<key>", raw_value: JSON of the row, row_tokens}` (`:345-397`).
* 3b, drawings: every page of TCS, P&P and Schedule C/D documents is read. On CPU, Plan & Profile is limited to 12 evenly spaced pages unless `HYP_DRAWING_LIMIT` is set (`:399-423`).
* Each call is recorded in `vlm_calls.jsonl` with `prompt_sha256` and the raw answer (`:313-319`).

### 3.5 Stage 4: embeddings
It finds `config_sentence_transformers.json` under the input root, or uses `HYP_EMBED_DIR`. It loads `SentenceTransformer(..., torch_dtype=float32)` and encodes chunk texts (`batch_size=32`) and the first 4 000 characters of every page (`batch_size=16`), with `normalize_embeddings=True`. Output is `embeddings.npz` (`chunk_sha`, `chunk_corpus`, `chunk_vec`, `page_doc`, `page_index`, `page_vec`) plus the saved model, optionally split into parts with SHA256SUMS (`:430-462`).

### 3.6 Export and manifest
`run_manifest.json` records the pipeline version, dry run flag, stages, shard, host (kaggle, colab or hostname), device, GPU names, the CUDA `nvidia-smi` line, models (VLM id, revision, dtype, max_pixels; Docling, docling-ibm-models and EasyOCR versions; embedding id and prompts), package versions, documents (file, role, sha256, pages), counts and timings (`:464-510`).

## 4. Colab A and Colab B

Both notebooks target a T4 GPU and paste the same pipeline file into `/content/hyperion_gpu_pipeline.py` with `%%writefile`. The pasted copy differs from the `.py` in **one line**: the embedding id in the manifest reads `"google/embeddinggemma (Kaggle, transformers/embeddinggemma-300m/1)"` (verified by diffing the notebook cell with the `.py` at `bf1a2dec78`; `pipeline/colab/hyperion_colab_A_embeddings.ipynb` cell 5, `pipeline/colab/hyperion_colab_B_extraction.ipynb` cell 4).

| | Colab A, embeddings | Colab B, extraction |
|---|---|---|
| Input | Drive `My Drive/Agent Workspace/hyperion/inputs/` with `hyperion-inputs.zip` and the P&P PDF, unzipped to `/content/input` (cell 1) | same (cell 1) |
| Model | EmbeddingGemma-300m from the Drive copy, else `snapshot_download("unsloth/embeddinggemma-300m", revision="bfa3c846ac738e62aa61806ef9112d34acb1dc5a")` (cell 3) | Docling + Qwen2.5-VL (3B on a T4, 7B on L4/A100 per the notes; the code picks by ≥ 28 GiB, `hyperion_gpu_pipeline.py:227`) |
| `HYP_STAGES` | `embeddings` (cell 6) | `docling,vlm_targets,vlm_drawings`; `SHARD` can be set (cell 5) |
| Output | `/content/out/colab-embed` copied to Drive `.../hyperion/live/colab-embed`, without the model folder (cells 2, 7) | `/content/out/colab-extract` copied to Drive `.../hyperion/live/colab-extract` (cells 2, 6) |
| Notebook states | "718 evidence and standards chunks", "about 10 minutes" (cell 0). These are notebook text, **UNVERIFIED** against a run | — |

**Back into the DB:** copy the run folder to the machine that holds the PDFs and database, then run `python -m hyperion_extract.cli import-live <project> <run_dir>` (`cli.py:31-32`, `85-87`). Because each notebook writes its own `run_manifest.json`, A and B are imported as **two separate runs**. Note that Colab A's manifest still lists the documents (classification always runs), so its page classes are imported too.

## 5. `import-live`: how GPU results enter the database

`live_import.import_run()` (`live_import.py:69-192`):

1. Refuses a dry-run manifest (`:72-73`).
2. `params_hash = "live:" + sha256(manifest)[:16]`. Device and host come from the manifest (`:75-77`).
3. Matches each manifest document to a **non-superseded** revision of the project by SHA-256. Unmatched files are listed in `skipped_docs` (`:97-103`).
4. Writes `core.extraction_runs` (`mode='live'`, `vram_check='remote_host'`) per (revision, stage, engine), with a lineage event (`:85-95`).
5. Stores page classes as `page_class` artifacts and drawings as `drawing_understanding` artifacts, keyed `p<page>` (`:61-66`, `105-124`).
6. For each fact: takes the page's `printed_page_label` from `core.page_classifications` and **skips the fact if that page was never ingested** (`:136-138`). It stores the raw VLM answers in an `engine_output` artifact (`:142-143`). For table rows, it recomputes the bbox from `row_tokens` with `replay.row_bbox` (`:147-152`). Then it runs `reconcile_fact()` against the local text layer and `upsert_fact()` (`:155-162`).
7. Embeddings: registers `core.embedding_models` from the manifest (the `"(weights from …)"` suffix is dropped). The revision is "not recorded" if the manifest does not record it. It inserts chunk vectors whose SHA-256 matches an **active** local chunk's text. `page_vec` is **not imported** (`:37-49`, `164-190`).
8. Model names are never invented: a missing VLM id is stored as `"not recorded"` (`:11-13`, `28`, `121`, `139`).

## 6. Page lineage: how a value keeps its document, page and printed page

* **Document and revision:** `core.engineering_facts.revision_id` → `core.document_revisions` (SHA-256, revision label, `storage_uri`) → `core.source_documents` (filename) (`0001_core.sql:9-20`, `50-59`).
* **Page:** `pdf_page_index` (0-based) with a foreign key to `core.page_classifications(revision_id, pdf_page_index)`, so a fact cannot point at a page that was never classified (`0001_core.sql:54`, `59`).
* **Printed page:** `printed_page_label` comes from `/PageLabels` (hex UTF-16BE decoded), else from the footer band (bottom 12%), for example "Page | 79" or "… 18". It is never guessed from neighbouring pages (`registry.py:101-138`). `relabel` fills missing labels later (`registry.py:191-207`).
* **Position:** `bbox real[4]`, normalised 0..1 with a top-left origin (`0001_core.sql:54`, `adapters.py:27`). The GPU pipeline gets bboxes from the text layer, not from the model (`hyperion_gpu_pipeline.py:286-307`).
* **Engine output:** `artifact_id` → `core.extracted_artifacts` → `core.extraction_runs` (engine, mode, model revision, device) (`0001_core.sql:34-48`).
* **Display:** `rag.cite()` renders `"Doc.pdf, p. 156 (printed 85)"`. The physical page is 1-based, and the printed page is shown only when it differs (`rag.py:26-31`). `tools._findings()` returns `pdf_page_index`, `page` (1-based), `printed_page`, `cite`, `bbox` and `revision_sha256` per evidence row (`tools.py:150-157`).

## 7. "The LLM never calculates numbers": where this is enforced

| Layer | Mechanism | Code |
|---|---|---|
| VLM reading | Prompts require values "exactly as printed" and say "Never compute or guess" | `hyperion_gpu_pipeline.py:322-339` |
| VLM output acceptance | Each value is re-found in the text layer. A value not printed on the page becomes `conflict`, and a value whose only carrier is hidden text becomes `conflict` | `reconcile.py:63-96`, `live_import.py:155-160` |
| Numeric checks | Every comparison and sum is in Python: `t2p.py`, `tcs.py`, `xdoc.py`, `validators.py`, and `boq.py` (`Decimal`) | `t2p.py:21-40`, `boq.py:1-9` |
| BOQ | Engine 2 (LibreOffice) recalculates engine 1's numbers. On disagreement, checks drop to `Review required [ENGINE_MISMATCH]` | `tools.py:451-474` |
| Dynamic requirements | The LLM drafts specs and reads values. Code keeps a drafted spec only if its verbatim sentence is in the clause text, allows only whitelisted AST expressions, keeps a value only if its quote is on the cited page, and computes the result itself | `dynreq.py:8-15`, `39-58`, `62-85`, `96-156`, `234-255` |
| Ask | The model sees tool digests with source ids. Every sentence must cite ids, and an uncited sentence renders UNVERIFIED. Finding cards are built from tool output, never model text | `llm-ask.mjs:60-73`, `88-118`, `153-163` |
| Letter | A sentence is kept only if it cites existing ids **and** every number in it appears in the cited items | `server/letter-llm.mjs:1-6` |
| Ask number check (AC14.16) | `unsourcedNumbers()` exists and is unit-tested, but **no production code path calls it** at `bf1a2dec78` (only `tests/spec14-ask.test.mjs` imports it). See section 12 | `server/quoted-numbers.mjs:15-24` |

## 8. CPU vs GPU

| Concern | CPU (sidecar) | GPU (pipeline) |
|---|---|---|
| Text layer, health, routing, chunks | yes | heuristic page classes only |
| OCR / tables / drawings | no live engine (adapters are mock or replay only) | Docling + Qwen2.5-VL |
| Embeddings | `embed-backfill` with `SentenceTransformerEmbedder` (text tower only, fp32, `max_seq_length=512`, `batch_size=16`, chunks of 64 per commit), or the mock `HashingEmbedder` when `HYPERION_EMBED_MODEL` is unset | EmbeddingGemma fp32 |
| Dense floor | `HYPERION_EMBED_DENSE_FLOOR` default **0.40** for real models (code), 0.15 for the mock (`embed.py:75-76`, `rag.py:91-94`) | n/a |

Documentation drift: `plugins/dsh-dpr-extract/README.md` says the dense floor default is 0.75. The code default is 0.40 (`embed.py:76`).

## 9. Failure modes and fallbacks already handled

* Docling failure: logged, and the pipeline continues without tables (`hyperion_gpu_pipeline.py:207-208`).
* Missing target document: logged and skipped (`:349-351`). VLM exception per target or page: logged and skipped (`:396-397`, `421-422`). Unparseable JSON: `parse_json` returns `None`, and the drawing is stored with `ok:false` (`:263-275`, `416-417`).
* Embedding failure: logged, and `EMB` stays empty (`:461-462`).
* Revision lookup failure: `"unknown"` (`:238-239`).
* Dry-run import refused (`live_import.py:72-73`). Unregistered documents skipped and listed (`:100-101`). Facts on pages never ingested skipped silently (`:137-138`).
* Live adapters cannot be mistaken for a passed run: they raise unless `HYPERION_ALLOW_LIVE=1` **and** a model id is configured, and even then `_load_live` raises (`adapters.py:63-76`).
* Replay adapter with a missing file returns an empty output tagged `missing:<file>` (`adapters.py:87-90`).
* Embedder dimension mismatch raises (`embed.py:68-70`). Vectors from different models or revisions never mix, because `model_id = <base>@<revision>` is part of the primary key (`embed.py:71-72`, `0001_core.sql:75-78`).

## 10. Libraries and versions

| Library | Version constraint | Where |
|---|---|---|
| PyMuPDF | `>=1.24,<2` (AGPL-3.0) | `sidecar/pyproject.toml:6-7`, `hyperion_gpu_pipeline.py:77` |
| numpy | `>=1.26` | `pyproject.toml:6` |
| pillow | `>=10` | `pyproject.toml:6` |
| psycopg[binary] | `>=3.2` | `pyproject.toml:6` |
| openpyxl (extra `office`) | `>=3.1,<4` | `pyproject.toml:10` |
| pytest (extra `test`) | `>=8` | `pyproject.toml:11` |
| pdfplumber (extra `tables`, not wired) | `==0.11.11` | `pyproject.toml:12` |
| pynvml (extra `gpu`) | unpinned | `pyproject.toml:13` |
| sentence-transformers, torch, torchvision (extra `embed`) | `>=5`, unpinned, unpinned | `pyproject.toml:14` |
| docling, qwen-vl-utils, accelerate (GPU run time) | unpinned | `hyperion_gpu_pipeline.py:77` |
| transformers | not pinned. `Qwen2_5_VLForConditionalGeneration` must exist | `hyperion_gpu_pipeline.py:223` |
| EmbeddingGemma revision (Colab A fallback) | `unsloth/embeddinggemma-300m@bfa3c846ac738e62aa61806ef9112d34acb1dc5a` | notebook A cell 3 |
