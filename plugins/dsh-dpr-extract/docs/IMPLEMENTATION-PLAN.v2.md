# Saarthi DPR Workbench: implementation plan (v2, for ARCHITECTURE revision 4)

Status: **ready to code.** Written 2026-12-04 ~02:40 IST for an implementer who has not seen any earlier conversation.
Design source: `docs/ARCHITECTURE.md` (revision 4). The Phase A plan this replaces is kept verbatim at `docs/IMPLEMENTATION-PLAN.phase-a.md` (its M1-M10 milestone table and facts.json contract still hold and are reused below).
Owner: Golla Narendar. **Freeze 2026-12-06 (end of day IST). Submit 2026-12-07 11:00 IST. Fallback decision end of 2026-12-05.**

**First task: A0 (schemas + migrations), then A1 (M8 facts.json export).** Milestones M1, M2, M6, M7 are done (14 pytest tests pass); M8 is next.

---

## 0. Ground rules (binding)

### 0.1 Repo and branch
- Repo `Narendarcodes/saarthi`, branch **`feat/dpr-extract`** (off `feat/workbench-ui`). Never commit to `master`; `master` stays the fallback demo until the branch passes the A9 gate.
- **Never push from `repos/hyperion`** (old clone). Use a fresh clone of `feat/dpr-extract`.
- Small commits, one task (or sub-step) per commit, message prefix `A<n>:`. Pull/rebase before each push; never force-push.
- pnpm: adding the plugin package changes the lockfile. Commit `pnpm-lock.yaml` in the same commit; `pnpm install --frozen-lockfile` must stay green.

### 0.2 Data rules
- **NHAI data never in git or any public/remote service**: no PDFs, renders, crops, extracted text, facts, `details.json`, embeddings. `.gitignore` already blocks `*.pdf *.png *.zip data/ out/`. Keep real data under `plugins/dsh-dpr-extract/data/` (gitignored) or outside the repo.
- **Tests use synthetic documents only**, generated at test time (pattern: `sidecar/tests/fixtures.py::make_pdf`, PyMuPDF).
- **LLM and embedding models local-only.** Sidecar has no network (runner enforces). Models are loaded from local paths (`HYPERION_MODEL_DIR`).
- Standards PDFs (IRC) are private: `data/standards/`, never git; cards cite clause + page + short quote.
- No secrets in any file.

### 0.3 Libraries
- **PDF: PyMuPDF only** (`import pymupdf`). No pdfplumber/pypdf/pdfminer. (AGPL acceptance is open decision O1; private build only until answered.)
- Python >= 3.10. Postgres 16 + pgvector >= 0.8. Node/pnpm per the monorepo; DSH host 0.2.2-rc.5.
- New sidecar extras in `pyproject.toml` (keep base deps minimal):
  - base: add `psycopg[binary]>=3.2`, `jsonschema>=4.21`, `pyyaml>=6`
  - `office`: `openpyxl>=3.1`, `python-docx>=1.1`, `python-pptx>=0.6.23`
  - `ocr`: `rapidocr-onnxruntime` (CPU)
  - `rag`: `sentence-transformers` + CPU `torch` (EmbeddingGemma 2, fp32)
  - `gpu`: `torch` CUDA, `transformers` (GPU host only)
  - `test`: `pytest>=8`, `pytest-postgresql` not used; we use a real DSN (below)

### 0.4 Environment setup
```bash
git clone -b feat/dpr-extract https://github.com/Narendarcodes/saarthi.git && cd saarthi
cd plugins/dsh-dpr-extract/sidecar
python -m venv .venv && . .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -e ".[test]"                              # add ,office,ocr,rag as tasks need them
pytest -q                                             # baseline: 14 passed (M1, M2, M6, M7 suites)
# Postgres with pgvector (any one):
docker run -d --name hyperion-pg -e POSTGRES_PASSWORD=dev -p 5432:5432 pgvector/pgvector:pg16
export HYPERION_PG_DSN=postgresql://postgres:dev@localhost:5432/postgres
```
- Tests that need Postgres carry `@pytest.mark.pg` and **skip with a clear reason when `HYPERION_PG_DSN` is unset**; CI/the A9 gate runs them with a DSN, so skipped != done.
- Each pg test creates and drops its own schema (`hyperion_test_<uuid8>`), never touches `public`.
- Baseline verified 2026-12-04: `pytest -q` -> 14 passed (sandbox copy of the branch at `77d6f717`).

### 0.5 Code layout (target)
```
plugins/dsh-dpr-extract/
  package.json, src/ (TS plugin, A8), test/ (vitest)
  schemas/json/*.schema.json            # A0
  schemas/sql/0001_lineage.sql ...      # A0
  rules/cards/*.yaml, rules/standards/*.yaml, modules/*/module.yaml   # A5-A6
  sidecar/hyperion_extract/
    (existing) textlayer.py router.py reconcile.py validators.py normalize.py
    cli.py  db.py  schemas.py  export.py           # A0/A1
    ingest/ canonical/                              # A2
    lineage/                                        # A3
    extract/ (scheduler.py, engines/*.py, gpu_worker.py, replay.py)   # A4
    rules/ (cards.py, engine.py)  modules/t2p/  modules/tcs/          # A5/A6
    rag/ (chunk.py, embed.py, search.py)            # A7
    evals/                                          # A9
  sidecar/tests/test_a<n>_*.py
```

### 0.6 Result states (use exactly these strings)
`Passed`, `Review required`, `Failed`, `Inconclusive`, `Not applicable`, `Not evaluated`, `Needs extraction`.
Fact status: `verified`, `ocr_sourced`, `conflict`, `unextracted` (+ `ocr_sourced_corroborated` allowed only as a manifest `min_status` alias meaning ocr_sourced with corroborated=true).

---

## 1. Task list and dependency graph

| Task | Name | Milestone | Depends on | Effort | Parallel with |
|---|---|---|---|---|---|
| A0 | JSON schemas + SQL migrations (11 lineage tables + rag_chunks/rag_embeddings/retrieval_runs) | - | - | 0.5 d | - |
| A1 | facts.json export (M8) + Postgres loader | M8 | A0 | 0.5 d | A2, A3 |
| A2 | Shared ingestion: register + cheap stage + canonical_doc/1 | - | A0 | 1 d | A1, A3 |
| A3 | Lineage writer, `fact_current`, review events, snapshots | - | A0 | 0.5 d | A1, A2 |
| A4 | Selective extraction: manifests, scheduler, artefact reuse, RapidOCR, GPU worker (one model at a time), replay import | M3/M4 (part) | A2, A3 | 1 d | A5, A6, A7 |
| A5 | M-T2P module: cards + checks T2P-01..08 + standards cards | - | A3 (A4 for live inputs) | 1 d | A4, A6, A7 |
| A6 | M-TCS module: chainage parser + TCS-01..09 | - | A3 (A4 for live inputs) | 0.75 d | A4, A5, A7 |
| A7 | RAG layer: chunker, CPU embedder, hybrid search, `retrieval_runs` | - | A2, A3 | 1 d | A4, A5, A6 |
| A8 | TS plugin `dpr_*` tools + sidecar CLI + workbench wiring | M9 (+M8 UI) | A1; CLI cmds of A2-A7 as they land | 1 d | A5-A7 (stub CLI first) |
| A9 | Evals + release gate | M10 | all | 0.5 d | - |

Order: **A0 -> (A1, A2, A3 in parallel) -> (A4, A5, A6, A7 in parallel) -> A8 -> A9.** A8 may start on Dec 5 morning against a fake sidecar.
Task IDs differ from ARCHITECTURE §12 (which predates this plan): §12 A1 ingestion = A2 here, A2 extraction = A4, A3 lineage = A3, A4 T2P = A5, A5 TCS = A6, A6 plugin + A7 UI = A8, A9 RAG = A7, A8 evals = A9. **This file is authoritative for IDs.**

Cut order if late (ARCHITECTURE §11): reranker, TCS-09, TCS-07, LLM summaries, lineage UI polish, GPU engines (keep replay + Needs extraction). Never cut lineage tables, cited search, or Not-evaluated behaviour.

---

## A0. JSON schemas + SQL migrations

**Goal.** One contract for every artefact and one Postgres schema for the full lineage chain, so A1-A7 can work in parallel.

**Inputs.** ARCHITECTURE §5.2, §6.4, §3.4, §7; Phase A facts.json contract (§A1 below).

**Files.**
- `schemas/json/canonical_doc-1.schema.json`, `facts-2.schema.json` (facts/1 + lineage ids, backward compatible), `rule_card-1.schema.json`, `standard_card-1.schema.json`, `finding-2.schema.json`, `module-1.schema.json`, `retrieval_run-1.schema.json`. (`ui-spec/1` already exists in `ui/workbench`; reference, do not duplicate.)
- `schemas/sql/0001_lineage.sql`, `0002_rag.sql`, `0003_views_grants.sql`, each with a matching `*_down.sql`.
- `sidecar/hyperion_extract/db.py`, `sidecar/hyperion_extract/schemas.py`.
- `sidecar/tests/test_a0_schemas.py`, `test_a0_migrations.py`.

**Tables (11 lineage + 3 RAG).** Exactly the columns in ARCHITECTURE §5.2/§6.4, plus:
```sql
CREATE EXTENSION IF NOT EXISTS vector;
-- 1 source_documents(id uuid pk default gen_random_uuid(), project_id text not null, filename text not null,
--   doc_type text not null, source_role text not null check (source_role in ('standard','project_requirement','dpr_package')),
--   format text not null check (format in ('pdf','xlsx','docx','pptx')), created_at timestamptz default now())
-- 2 document_revisions(... sha256 char(64) unique not null, storage_uri text not null -- local path, never git)
-- 3 extraction_runs(... stage text check (stage in ('cheap','selective')), mode text check (mode in ('live','replay')),
--   source_run_id uuid null references extraction_runs(id), host text, status text check (status in ('running','ok','failed')),
--   warnings jsonb default '{}'   -- includes peak_vram_mb for GPU runs)
-- 4 extracted_artifacts(... unique (revision_id, artifact_type, engine, engine_version, params_hash, anchor_key))
--   anchor_key text = canonical JSON of anchor (sorted keys) for the cache key
-- 5 engineering_facts  6 validation_rules (pk (id, version))  7 validation_runs  8 findings
-- 9 evidence_links (role in ('lhs','rhs','input','clause','retrieval'), retrieval_run_id uuid null)
-- 10 review_decisions  11 report_snapshots
-- RAG: rag_chunks (tsv tsvector GIN), rag_embeddings (embedding vector(768), HNSW vector_cosine_ops), retrieval_runs
```
- `0003`: view `fact_current` (latest `review_decisions` row with action `correct` overrides `normalized_value`; `reject` sets `status='rejected_by_review'` in the view only); role `hyperion_app` with `REVOKE UPDATE, DELETE` on `document_revisions, extraction_runs, extracted_artifacts, engineering_facts, validation_runs, findings, evidence_links, review_decisions, report_snapshots`.
- Exception (keeps 11 tables): `extraction_runs` gets a column-level `GRANT UPDATE (status, finished_at, warnings)` so a running run can be closed; all other columns stay immutable.

**Interfaces.**
```python
# db.py
def connect(dsn: str | None = None) -> "psycopg.Connection"      # dsn default env HYPERION_PG_DSN
def migrate(conn, direction: Literal["up","down"] = "up", target: str | None = None) -> list[str]  # applied files
# schemas.py
def validate(obj: dict, schema_name: str) -> None                 # raises jsonschema.ValidationError
def load_schema(schema_name: str) -> dict
```
CLI: `python -m hyperion_extract db migrate [--down]`.

**Acceptance tests (synthetic only).**
1. All JSON schemas are valid Draft 2020-12; a hand-written valid and invalid example per schema pass/fail as expected.
2. `migrate up` on an empty schema, then `down`, then `up` again: no error (pg).
3. Insert one full chain source -> revision -> run -> artefact -> fact -> rule -> validation_run -> finding -> evidence_link -> review_decision -> snapshot; one SQL join resolves finding -> revision sha256 (pg).
4. As `hyperion_app`: `UPDATE engineering_facts` and `DELETE FROM findings` raise `insufficient_privilege` (pg).
5. Duplicate artefact cache key raises unique violation (pg).
6. `rag_embeddings` accepts a 768-d vector, rejects 767-d (pg).

**Done when.** Tests 1-6 pass with a DSN; existing 14 tests still pass; `schemas/sql` documented in a 10-line README section.

---

## A1. M8 facts.json export + Postgres loader

**Goal.** The sidecar emits the M8 `facts.json` (unchanged Phase A contract, now `hyperion.dpr.facts/2` with optional lineage ids) and can load/dump it to/from Postgres, so the workbench Review Desk can render facts before the full pipeline exists.

**Inputs.** Existing `textlayer.py`, `router.py`, `reconcile.py` (`FactResult`), `validators.py` (`Finding`); `bench/run_benchmark.py` (how facts are produced today).

**Files.** `sidecar/hyperion_extract/export.py`, `sidecar/hyperion_extract/cli.py` (subcommand `export-facts`), `sidecar/tests/test_a1_export.py`, `ui/workbench` fixture `synthetic-facts.json` (synthetic only).

**JSON shape (facts/2; facts/1 fields unchanged).**
```json
{
  "schema": "hyperion.dpr.facts/2",
  "document": {"file": "x.pdf", "sha256": "<64 hex>", "pages": 4, "revision_id": null},
  "pages": [{"page": 2, "printed_label": "ii", "class": "formula",
             "health": {"flags": ["hidden_text"], "text_layer_usable": true},
             "route": {"primary": "xiaomi-region", "fallback": "ovis", "always_review": false}}],
  "facts": [{"id": "SYN_p002:f01", "page": 2, "label": "Nf", "value": "12345678", "unit": null,
             "bbox": [0.12, 0.23, 0.31, 0.25], "status": "verified", "engine": "text_layer",
             "corroborated": true, "auto_accepted": true, "reason": "text layer visible token",
             "fact_db_id": null, "artifact_ids": []}],
  "findings": [{"check": "vdf_swap", "severity": "Critical", "pages": [3, 1], "message": "...", "evidence": {},
                "state": "Review required", "finding_db_id": null}],
  "label": "AI first-pass, candidate gold"
}
```
`page` is the 1-based PDF page; bbox normalised [0,1], top-left origin (PDF.js viewport space).

**Interfaces.**
```python
def export_facts(pdf_path: Path, facts: list[FactResult], findings: list[Finding],
                 pages: list[dict], label: str = "AI first-pass, candidate gold") -> dict   # validates against facts-2
def write_facts(doc: dict, out_path: Path) -> None
def load_facts_to_db(conn, doc: dict, project_id: str, source_role: str, doc_type: str) -> dict[str, str]  # fact id -> uuid
def dump_facts_from_db(conn, revision_id: str) -> dict   # reads fact_current
```
CLI: `python -m hyperion_extract export-facts --pdf P --pages 1-40 --out DIR` -> `DIR/facts.json` (+ existing health/findings files).

**Acceptance tests.** On `fixtures.make_pdf` (4 synthetic pages): output validates against `facts-2`; every fact has page, bbox in [0,1], status in the enum; p2 hidden text appears in `health.flags`; p4 image-only gives `text_layer_usable=false` and no auto-accepted fact; round-trip `load_facts_to_db` -> `dump_facts_from_db` equals input except db ids (pg); a facts/1 file still validates under a compat check.

**Done when.** Tests pass; `ui/workbench` Review Desk lists the synthetic facts with status chips and bbox highlight (vitest/Playwright smoke in A8 if UI wiring slips).

---

## A2. Shared ingestion: register, cheap stage, canonical_doc/1

**Goal.** Every document revision is registered once (sha256) and gets the cheap stage: counts, PyMuPDF text with word bboxes + M1 health, M2 class, printed page labels, project-scope filter, Excel/DOCX/PPTX anchors, and a `canonical_doc/1` artefact.

**Files.** `hyperion_extract/ingest/{register.py,pdf.py,excel.py,office.py,scope.py}`, `hyperion_extract/canonical/{build.py}`, tests `test_a2_ingest.py`.

**Interfaces.**
```python
def register(conn, path: Path, project_id: str, doc_type: str, source_role: str,
             revision_label: str | None = None) -> dict   # {"revision_id","sha256","already_registered":bool,"counts":{...}}
def run_cheap_stage(conn, revision_id: str, scope: "ScopeFilter | None" = None) -> dict  # {"run_id","pages":[{"page","class","text_layer_usable","printed_label","in_scope"}]}
class ScopeFilter:  # project-scope filter, e.g. drop NH-113 sections
    def __init__(self, include_patterns: list[str], exclude_patterns: list[str]): ...
    def page_in_scope(self, text: str) -> bool
def excel_cells(path: Path) -> list[dict]   # {"sheet","cell","formula":str|None,"cached":Any|None,"warning":str|None}
def build_canonical(revision_id: str, pages|sheets|slides...) -> dict      # validates canonical_doc/1
```
canonical_doc/1 (minimal):
```json
{"schema":"hyperion.canonical_doc/1","revision_sha256":"...","units":[
  {"kind":"page","index":0,"printed_label":"1","class":"report_text","in_scope":true,
   "blocks":[{"id":"b0","bbox":[0,0,1,0.1],"text":"...","spans":[{"text":"...","bbox":[...],"flags":[]}]}]}]}
```
Excel: openpyxl loaded twice (formulas, `data_only=True`); blank cached value -> `warning:"no_cached_value"`, never recomputed. Printed label: `page.get_label()` when the PDF has page labels, else the last numeric token in the bottom/top 8% band, else null.

**Acceptance tests (synthetic).** Register the same synthetic PDF twice -> one revision, `already_registered=true`; counts correct for a generated PDF (4 pages), XLSX (2 sheets, 1 formula whose cached value is blank -> warning), DOCX (3 paragraphs, 1 table), PPTX (2 slides); scope filter drops a page containing "NH-113" when configured; canonical doc validates; image-only page has no blocks and `text_layer_usable=false`.

**Done when.** Tests pass; CLI `register` and `extract-status` return the JSON above; real-document registration is run by the owner locally (not in CI).

---

## A3. Lineage writer, fact_current, review events, snapshots

**Goal.** Writes and reads the chain in ARCHITECTURE §5.1 with append-only semantics.

**Files.** `hyperion_extract/lineage/{writer.py,review.py,snapshot.py,query.py}`, `test_a3_lineage.py`.

**Interfaces.**
```python
def start_run(conn, revision_id, stage, engine, engine_version, model_revision, params: dict,
              mode="live", host=None, source_run_id=None) -> str
def finish_run(conn, run_id, status: Literal["ok","failed"], warnings: dict | None = None) -> None
def put_artifact(conn, run_id, revision_id, artifact_type: str, anchor: dict, payload: dict) -> str  # returns existing id on cache hit
def put_fact(conn, revision_id, fact: dict, artifact_ids: list[str]) -> str
def record_finding(conn, module, module_version, rule_id, rule_version, input_fact_ids, state, severity,
                   message, computed: dict, evidence: list[dict]) -> str     # evidence: [{"fact_id","role","clause_id"?, "retrieval_run_id"?}]
def append_review(conn, target_type, target_id, action, reviewer, reason, corrected_value=None) -> str
def create_snapshot(conn, project_id) -> dict   # {"snapshot_id","payload_sha256"}
def render_snapshot(conn, snapshot_id) -> dict  # payload re-rendered; sha must equal stored
def lineage(conn, finding_id) -> dict           # finding -> facts -> artefacts -> runs -> revisions (one SQL query)
```
Rules: `record_finding` rejects a finding with 0 evidence links, and a comparison rule (rule card `comparison` contains "compare") with < 2.

**Acceptance tests (pg).** Chain resolvable by one query; `append_review(correct)` keeps previous value and `fact_current` shows the corrected one; snapshot re-render sha256 equals stored; finding without evidence raises; replay run without `source_run_id` raises.

**Done when.** ARCHITECTURE §10 lineage gates pass in pytest.

---

## A4. Selective extraction: manifests, scheduler, reuse, RapidOCR, GPU worker, replay

**Goal.** Modules request artefacts; only missing regions are extracted, by the cheapest adequate engine; GPU engines run on the 16 GB host one at a time; outputs are replayed on the laptop.

**Files.** `hyperion_extract/extract/{manifest.py,scheduler.py,replay.py,gpu_worker.py}`, `extract/engines/{base.py,rapidocr_cpu.py,xiaomi_region.py,ovis_ocr3.py,granite_docling.py}`, `test_a4_extract.py`.

**Interfaces.**
```python
class Engine(Protocol):
    name: str; version: str; device: Literal["cpu","gpu"]
    def load(self, model_dir: Path) -> None
    def run(self, page_png: bytes, region_bbox: list[float]) -> dict   # {"tokens":[{"text","bbox","conf"}], "cells"?:[...]}
    def unload(self) -> None
def resolve_manifest(conn, module_yaml: Path, project_id: str) -> dict
    # {"satisfied":[req...], "requests":[{"revision_id","anchor","artifact_type","engine"}], "unmet":[{"req","state":"Not evaluated|Needs extraction"}]}
def schedule(conn, requests: list[dict], allow_gpu: bool) -> dict   # runs CPU engines now; GPU requests -> queue file
def gpu_worker(queue_path: Path, out_dir: Path, model_dir: Path) -> dict   # GPU host only
def import_replay(conn, out_dir: Path) -> dict   # creates extraction_runs mode='replay' + artefacts
```
Routing: GPU engines only for pages with M2 class `drawing` or `text_layer_usable=false` (scanned) **and** a module request; RapidOCR (CPU) first for scanned text regions; GPU only if RapidOCR confidence < threshold (param, default 0.80) or region is a table/drawing title block.

**GPU worker contract (one model at a time).**
```
group queue by engine
for engine in order [xiaomi_region, ovis_ocr3, granite_docling]:
    baseline = free_vram()
    engine.load(); torch.cuda.reset_peak_memory_stats()
    for region in queue[engine]: out = engine.run(...); persist(out_dir/<run_id>/<anchor_key>.json)  # persisted immediately
    peak = torch.cuda.max_memory_allocated()//2**20; write run.json {engine, version, model_revision, host, peak_vram_mb, status}
    engine.unload(); del model; gc.collect(); torch.cuda.empty_cache()
    assert free_vram() >= baseline*0.95 else abort with status failed (never load the next engine on top)
on OOM: run status=failed, regions stay Needs extraction, continue with next engine
```
`out_dir` (NHAI-derived) goes to Drive/private storage only, never git. Model weights, licences and exact model revisions are recorded in `run.json`; **per-engine peak VRAM is unverified until this worker records it.**

**Acceptance tests (synthetic, no GPU needed).** Fake engines (`device="gpu"` stubs with a counter of resident models) prove: never more than one resident model; unload called before next load; OOM stub -> failed run + Needs extraction; running the same request twice creates 0 new runs (cache key); `import_replay` creates `mode='replay'` runs with `source_run_id` and lineage marks them replay; a manifest with an optional missing requirement -> that rule `Not evaluated`; RapidOCR adapter test is `skipif` rapidocr not installed and uses a rendered synthetic text image.

**Done when.** Tests pass; second module run triggers 0 re-extractions; `gpu_worker` dry-run (`--fake`) works on the laptop.

---

## A5. M-T2P module (T2P-01..08) + standards cards

**Goal.** Deterministic traffic-to-pavement consistency checks per ARCHITECTURE §4.1 over facts; standards parts degrade to Not evaluated.

**Files.** `modules/t2p/module.yaml`, `rules/cards/T2P-0{1..8}.yaml`, `rules/standards/STD-IRC37-*.yaml`, `STD-IRCSP84-*.yaml` (all `status: draft`, `clause/quote/threshold: TODO-expert`), `hyperion_extract/rules/{cards.py,engine.py}`, `hyperion_extract/modules/t2p/checks.py`, `fixtures/t2p_0N_{pass,fail}.json` (synthetic), `test_a5_t2p.py`.

**Interfaces.**
```python
def load_cards(dir: Path) -> dict[str, dict]            # validates rule_card/1 / standard_card/1; computes card_sha256
def run_module(conn, module: str, project_id: str) -> dict   # {"run_ids":[...], "summary":{state:count}}
# pure check functions: inputs are plain dicts of normalised values with fact ids
def t2p_01_vdf(traffic: dict[str, float], pavement: dict[str, float], tol: float = 0.0) -> CheckResult
def t2p_05_msa(inputs: dict, reported: list[float], formula: str | None, tol_abs: float | None) -> CheckResult
def t2p_06_cumulative(yearly: list[float], cumulative: list[float], tol: float) -> CheckResult
@dataclass class CheckResult: state: str; computed: dict; evidence_roles: list[tuple[str, str]]; message: str
```
Reuse `validators.check_vdf_consistency`, `check_cumulative`, `check_year_ranges` (wrap, do not rewrite). T2P-05: if neither the report states the formula nor an `expert_confirmed` card exists -> `Not evaluated` (reason `formula_not_pinned`); never use an invented MSA formula. T2P-08 always `Review required` with RAG leads (A7) attached as `retrieval` evidence; never `Passed`.

**Acceptance tests.** Per rule a pass and a fail synthetic fixture; removing any required input -> `Not evaluated`; draft standard card -> threshold part `Not evaluated`, compare part still runs; synthetic VDF-reversal fixture -> `Failed`; card without fixtures fails `load_cards`.

**Done when.** All T2P fixtures pass; on owner's local data the known issues (VDF reversal, axle-load date gap) are caught (manual run, results stay out of git).

---

## A6. M-TCS module (TCS-01..09)

**Goal.** Deterministic schedule-integrity checks per ARCHITECTURE §4.2.

**Files.** `modules/tcs/module.yaml`, `rules/cards/TCS-0{1..9}.yaml` (`reference: internal-consistency`), `hyperion_extract/modules/tcs/{parse.py,checks.py}`, `modules/tcs/coverage.yaml` (project_coverage + intentional_discontinuities; **empty until owner decision O2**), `test_a6_tcs.py`.

**Interfaces.**
```python
def parse_chainage(s: str) -> int | None          # "137+800" -> 137800; reuse normalize.chainage_to_m
def parse_rows(artifacts: list[dict]) -> list[dict]  # {"serial","from_m","to_m","length_m","tcs_id","desc","page","bbox","raw"}
def tcs_checks(rows, register: list[str] | None, coverage: dict | None, title_blocks: dict | None) -> list[CheckResult]
```
TCS-05 logic exactly as the ARCHITECTURE table; unknown coverage -> `Inconclusive`. TCS-08: header repeats ignored, serial contiguity across page breaks. TCS-09 only with `verified` title-block artefacts, else `Not evaluated`.

**Acceptance tests (synthetic schedules).** Seeded errors: inverted range, wrong length, disorder, duplicate serial, undeclared gap, overlap, declared discontinuity (no finding), missing TCS id in register, unused drawing, lost row at a page break, duplicated row at page break; 100% detected, 0 false positives on a clean schedule; no coverage -> TCS-05 Inconclusive.

**Done when.** Tests pass; on the real schedule (local) every row parsed or flagged.

---

## A7. RAG layer

**Goal.** Cited hybrid retrieval over in-scope project docs and private standards (ARCHITECTURE §6); leads only, never evidence for numeric checks.

**Files.** `hyperion_extract/rag/{chunk.py,embed.py,search.py}`, `evals/rag_queries.yaml` (50 queries written before indexing; synthetic set in tests, real set local only), `test_a7_rag.py`.

**Interfaces.**
```python
def chunk(canonical_doc: dict, facts: list[dict], chunker_version="1") -> list[dict]  # text_chunk|table_record|formula_record with anchor
def embed(texts: list[str], kind: Literal["document","query"], model_dir: Path, batch=16) -> "np.ndarray[n,768]"  # fp32 CPU, never fp16
def index_revision(conn, revision_id, mode: Literal["hybrid","lexical"]="hybrid") -> dict
def search(conn, query: str, filters: dict, k=10, mode="hybrid", actor="system") -> dict
    # {"retrieval_run_id","mode","results":[{"chunk_id","revision_sha256","page","printed_label","bbox","text","scores":{"lexical","dense","fused"}}]}
```
Prompts: documents `title: {title} | text: {text}`, queries `task: search result | query: {q}`. RRF k=60. Results without an anchor are dropped. If the embedding model is unavailable -> `mode="lexical"` and the response says so.

**Acceptance tests (synthetic corpus).** Known-answer queries hit the right page in top-3 (lexical mode always; dense mode `skipif` no model); exact clause/chainage strings found lexically; out-of-scope chunk never returned; every result carries sha256 + page + bbox; every search writes a `retrieval_runs` row; embedding never called with fp16.

**Done when.** Tests pass; owner-local run reports recall@10 on the 50-query set vs lexical baseline (target >= 0.8 [G]).

---

## A8. M9 TS plugin + sidecar CLI + workbench wiring

**Goal.** DSH plugin exposes the `dpr_*` tools by calling the sidecar through the hardened runner; workbench renders facts, findings, lineage, search.

**Files.** `plugins/dsh-dpr-extract/package.json`, `src/index.ts`, `src/runner.ts` (argv only, env allow-list `HYPERION_PG_DSN,HYPERION_MODEL_DIR,PATH`, stdout byte cap 20 MB, timeout 300 s, no network), `src/tools/*.ts`, `test/*.test.ts` (vitest), `ui/workbench` views (Register, Module cards, Finding/Evidence view with PDF.js bbox, Search panel, Snapshot export). Lockfile committed in the same change.

**Sidecar CLI contract.** `python -m hyperion_extract <cmd> --json-in -` ; reads one JSON object on stdin, writes one JSON object on stdout `{"ok":true,"data":{...}}` or `{"ok":false,"error":{"code","message"}}`, exit 0/1.

| Tool | CLI cmd | Input | Output (data) |
|---|---|---|---|
| `dpr_register` | `register` | `{path, project_id, doc_type, source_role, revision_label?}` | A2 register + cheap stage summary |
| `dpr_extract_status` | `extract-status` | `{project_id, revision_id?}` | per doc/page class, health, runs (live/replay) |
| `dpr_module_run` | `module-run` | `{module, project_id, allow_gpu:false}` | `{run_ids, summary, unmet}` |
| `dpr_facts_read` | `facts-read` | `{revision_id, page?}` | facts/2 document |
| `dpr_finding_read` | `finding-read` | `{finding_id}` | finding + evidence + lineage |
| `dpr_review` | `review` | `{target_type, target_id, action, reviewer, reason, corrected_value?}` | `{review_id}` |
| `dpr_snapshot` | `snapshot` | `{project_id}` or `{snapshot_id}` | `{snapshot_id, payload_sha256, payload?}` |
| `dpr_search` | `search` | `{query, filters, k?, mode?}` | A7 search result |
| `dpr_index` | `index` | `{revision_id, mode?}` | `{chunks, embedded, mode}` |
| `dpr_eval` | `eval` | `{split: "dev"|"heldout"}` | metrics.json |

**Acceptance tests.** vitest with a fake sidecar (fixture script) for every tool: argv-only spawn, env allow-list enforced, byte cap and timeout produce typed errors, malformed JSON -> error; one real sidecar run on a synthetic PDF (`register` -> `module-run` -> `finding-read`); UI smoke (Playwright or vitest DOM) renders synthetic facts with status chips and an evidence view with two regions; evidence-less component renders UNVERIFIED.

**Done when.** vitest green on DSH 0.2.2-rc.5; `pnpm install --frozen-lockfile` green; demo script runs offline end-to-end on synthetic data. **Fallback (decided end of Dec 5):** if not green, demo = sidecar CLI + workbench reading Postgres/facts.json; master untouched.

---

## A9. M10 evals + release gate

**Goal.** Measured, honestly labelled metrics and a green gate before freeze.

**Files.** `hyperion_extract/evals/{run.py,heldout.py}`, `evals/heldout-pages.json` (hashes only), extend `bench/run_benchmark.py`, `reports/<date>-release-gate.md` (numbers only, no NHAI text).

**Held-out pages.** Implementer picks **>= 10 pages** not among the 20 tuning pages, spread across Traffic, Pavement, TCS Schedule, Schedules A-D, drawings. Record:
```json
{"schema":"hyperion.heldout/1","pages":[{"doc_sha256":"<64>","pdf_page_index":12,"page_sha256":"<64>","doc_type":"tcs_schedule","chosen_by":"<agent>","chosen_at":"2026-12-05T..+05:30"}]}
```
`page_sha256` = SHA-256 of `json.dumps(page.get_text("rawdict"), sort_keys=True)` with PyMuPDF (deterministic for a given PyMuPDF version; record `pymupdf.VersionBind`). Never tune on them; run once per release. The 473 facts stay **candidate gold** (human review deferred): every metric is labelled "AI first-pass, candidate gold".

**Gate (all must hold).** ruff/lint, typecheck, vitest, `pytest -q` with `HYPERION_PG_DSN` set (0 skipped pg tests), `pnpm install --frozen-lockfile`; ARCHITECTURE §10 gates with candidate-gold labels; `git ls-files | grep -Ei '\.(pdf|png|zip)$'` empty; grep for NHAI identifiers in tracked files empty except docs naming the project.

**Done when.** Gate report committed; merge toward master only when green and the owner says so.

---

## 2. Day plan (IST)

| When | Work | Exit check |
|---|---|---|
| **Thu 4 Dec** (now -> night) | A0 (morning); then A1, A2, A3 in parallel | A0 tests green; facts/2 export on synthetic PDF; lineage chain query works |
| **Fri 5 Dec** | A4, A5, A6, A7 in parallel; A8 starts on fake sidecar; GPU worker run on the 16 GB host for drawing/scanned regions, outputs to private storage, replay imported on laptop | module runs produce findings with evidence; **end of day: fallback decision** (A8 green or CLI+workbench fallback) |
| **Sat 6 Dec** | A8 finish, A9 gate, demo script, held-out run once; **freeze at end of day** | gate report green; nothing new after freeze |
| **Sun 7 Dec** | submit **before 11:00 IST** | submission sent; nothing changed after freeze |

---

## 3. Open decisions that affect implementation (defaults let you proceed)

| # | Open | Default while open |
|---|---|---|
| O1 | PyMuPDF AGPL acceptance | private, non-distributed build |
| O2 | TCS chainage coverage, intentional discontinuities, separate drawing register? | TCS-05 Inconclusive; register from TCS drawings PDF |
| O3 | MoRTH edition (5th Rev 2013 likely) | Not evaluated |
| O4 | Which standards Schedule D cites | T2P-08 Review required |
| O5 | Expert confirmation of clauses/quotes/thresholds | cards draft, compare-only |
| O6 | Measured per-engine peak VRAM | recorded by A4 gpu_worker |

## 4. Unverified (do not build on these without checking)
- Per-engine VRAM (~16 GB each, owner-reported); exact model ids/revisions/licences of Xiaomi region mode, OvisOCR3, Granite Docling 2B.
- Whether Schedules A-D and TCS PDFs are scanned (likely).
- EmbeddingGemma 2 CPU throughput on the laptop; full DSH build RAM need (>= 16 GB RAM, unverified).
- MoRTH edition; the IRC URLs were supplied by the owner and not opened during planning.
