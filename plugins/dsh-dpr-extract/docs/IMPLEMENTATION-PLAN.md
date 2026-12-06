# Saarthi DPR Workbench: implementation plan (v3.1, for ARCHITECTURE revision 5.1)

Status: **ready to code; nothing in this plan is implemented yet** except the Phase A sidecar (M1, M2, M6, M7; 14 pytest tests, commit `c3b6c49a`). Written 2026-12-04 ~13:30 IST.
Design source: `docs/ARCHITECTURE.md` rev 5. Previous plan v2 (rev 4) kept verbatim at `docs/IMPLEMENTATION-PLAN.v2.md`; where a task below says "as v2 §Ax", the v2 spec (signatures, JSON shapes, tests) still holds with the deltas listed here. Phase A plan: `docs/IMPLEMENTATION-PLAN.phase-a.md`.
Owner: Golla Narendar. **Fallback decision end of 2026-12-05. Freeze end of 2026-12-06. Submit 2026-12-07 11:00 IST.**

## 0a. v3.1 (owner 2026-12-04 13:14 IST): authoritative execution order and 2.5-day cut

**§1a, §4a and §A0-pre supersede the §1 order and the §4 day plan below.** The §2 task specs still hold, cut down to the scope stated here. No additional scope starts before this section is committed.

### Review of the 10-agent-day estimate
- The §1 effort column sums to about **10.0 agent-days** (B0 0.25 + A0 0.75 + A1 0.5 + A2 1 + A3 0.5 + A4 0.75 + A4g 0.5 + A5 1 + A6 0.75 + A7 0.75 + A10 0.75 + A11 0.5 + A12 0.5 + A8 1 + A9 0.5). It has **no line for integration, regression or release verification**, so the real total is about 12 days.
- Calendar left: Thu 4 Dec ~14:00 to the Sat 6 Dec end-of-day freeze, about **24 working hours for one implementer** (Thu ~6 h, Fri ~9 h, Sat ~9 h) [G: assumes one Hark/implementer stream within daily usage caps].
- **Protected, not cuttable: 8 h** = integration 3 h + regression 2 h + release verification 3 h. That leaves **16 build hours**, so the MVP has to shrink to about 16 h of work.

### 1a. Execution order (single implementer; parallel owner actions in the right column)
| # | Step | Hours | Depends on | Owner action in parallel |
|---|---|---|---|---|
| 1 | **B0** remaining read-only items: plugin-loader `engines.dsh` rule, dsh-fast-mode source egress check | 0.5 | - | answer O13 (which three chat modes) |
| 2 | **A0-lean** migrations + JSON Schemas (contract below) | 2.5 | A0-pre (done) | install Postgres 16 + pgvector on the demo laptop; confirm version |
| 3 | **A1** facts/2 export + loader (maps `FactResult`, `Finding`, `Route` to the tables) | 1.5 | 2 | - |
| 4 | **A3** lineage writer + `fact_current` + the §12a lineage query + review append | 1.5 | 2 | - |
| 5 | **A4-replay**: import stored engine outputs as `mode=replay`; **router retarget** (drop rapidocr/ovis, keep M2 tests green with updated expectations) | 1.5 | 3 | run **A4b Xiaomi benchmark** on the 16 GB host (script from step 6) |
| 6 | **A4b** Xiaomi OCR-0 benchmark script + a **minimal A4g** (one model per process, NVML check) for that run only | 1 | - | provide GPU host time; ≥ 10 scanned full pages, ≥ 10 scanned tables, ≥ 5 low-quality scans |
| 7 | **A6** M-TCS TCS-01..06, TCS-08 (TCS-07, TCS-09 cut) | 1.5 | 4 | answer O2 (coverage) or accept Inconclusive |
| 8 | **A5** M-T2P T2P-01..07 compare-only, T2P-08 through the resolver | 1.5 | 4, 10 | - |
| 9 | **A7-min** Project Evidence: narrative chunks, `simple` tsvector + exact-id path, pgvector with EmbeddingGemma 2 only if CPU throughput passes §5.5 (else lexical-only, labelled), abstain, `retrieval_runs` | 1 | 2 | - |
| 10 | **A10-min + A11-min**: register IRC:37-2018 (+ IRC:SP:84-2019 if time), clause chunks **only for clauses the T2P cards reference**; resolver with the three outcomes (draft cards, so MATCHED is never returned today) | 1.5 | 2, 9 | supply the IRC PDFs (private) |
| 11 | **A8-min**: sidecar CLI + workbench Review Desk / Register / Evaluation Centre reading Postgres; `dpr_*` TS tools **only if the DSH build is green** | 2 | 3-10 | **Fri 5 Dec EOD fallback decision**: DSH green, or the demo is workbench + CLI |
| - | **Build subtotal** | **16** | | |
| 12 | **Integration**: one end-to-end run on the NH753B set (register, replay, facts, rules, findings, lineage, UI) | 3 | all | - |
| 13 | **Regression**: 14 Phase A tests (router expectations updated), A0/A1/A3 tests, rule fixtures (seeded errors), retrieval known-answer set | 2 | 12 | - |
| 14 | **Release verification (A9)**: EVALS §6 gate, held-out run once, demo script dry run, lineage query on every finding, data-leak check (no NHAI data in git) | 3 | 13 | review the gate report |
| - | **Protected subtotal** | **8** | | |

Day mapping (IST): **Thu 4 Dec** (~6 h): steps 1-4. **Fri 5 Dec** (~9 h): steps 5-10 (8 h) + start of step 11; **EOD fallback decision**. **Sat 6 Dec** (~9 h): finish step 11 (1 h), then steps 12-14 (8 h, protected); **freeze at end of day**. **Sun 7 Dec**: submit before 11:00 IST, no changes. Total 24 h = 16 build + 8 protected; any overrun is paid from the cut list, never from steps 12-14.

### Deferred to post-hackathon (explicitly out of the 2.5-day cut)
A2 full incremental re-processing (the schema keeps `superseded_by` and `is_active`; logic later) · full A4g supervisor (only the benchmark-minimal version) · Stage 4 LLM visual interpretation · A12 full LLM benchmark (1 h smoke test of the current local route inside step 12, labelled "candidate, not benchmarked") · chat-mode / Fast Mode configuration (until B0 + O13) · `table_summary` chunks · reranker · TCS-07, TCS-09 · Hindi/Gujarati handling beyond the `lang` column · LLM observation drafts · Ask sidebar wiring beyond showing cited search results (secondary interface, owner resolution 3) · RapidOCR (only if A4b shows Xiaomi can't cover the workload).

### Cut order if behind (first to go)
1. pgvector dense path (lexical-only, labelled). 2. IRC:SP:84 ingestion. 3. TS `dpr_*` tools (CLI fallback). 4. A4b live run (replay only, gap documented). 5. TCS-08.
**Never cut:** steps 12-14, lineage (§12a), deterministic checks, abstain, scope filters, edition pinning, NOT_EVALUATED behaviour, master untouched.

### Critical dependencies (any one of these slips the plan)
| Dependency | Needed by | Status |
|---|---|---|
| Postgres 16 + pgvector on the demo machine (Windows laptop) | step 2 onward | **unverified** |
| NH753B benchmark package + original PDFs available locally (Drive, never git) | steps 3, 5, 12 | in Drive [R]; local copy per machine |
| Stored engine outputs for replay (`gpu_runs/`, `runs/` zips) | step 5 | in Drive [R] |
| 16 GB GPU host time for A4b | step 6 | owner said available [R]; schedule unconfirmed |
| DSH rc.5 full build green on ≥ 16 GB RAM | step 11 TS tools | **unverified**; fallback decision Fri EOD |
| IRC:37-2018 PDF (private) | step 10 | URL owner-supplied, not opened |
| Owner answers O2, O13 | steps 7, chat config | open; defaults let work proceed |

### A0-pre: migration contracts and schema dependencies (verified 2026-12-04 ~13:35 IST, `feat/dpr-extract` head `0f9b613a`)
- **No existing migrations or DB code**: `plugins/dsh-dpr-extract/schemas/` returns 404; `sidecar/hyperion_extract/` holds only `textlayer.py`, `router.py`, `reconcile.py`, `validators.py`, `normalize.py` (no `db.py`, `cli.py`, `export.py`); no `packages/plugins/` dir. A0 starts from zero, so nothing has to be migrated forward [V].
- **Code contracts A0 must map** [V, read from the source via AST]:
  - `reconcile.FactResult(fact_id, value, engine, status, reason, corroborated, evidence: list[dict])`. It has no page, bbox, unit or raw_value field. These live inside `evidence` dicts, so the A1 export must lift them into `engineering_facts` columns.
  - `validators.Finding(check, severity, message, evidence: dict)`. It has no rule id/version, clause or state. The A1/A3 mapping must add `rule_id` = the validator's check name, `version` = sidecar git sha, and `internal_consistency = true`.
  - `router.Route(page_id, page_class, primary, fallback, always_review, signals, escalations)`. Its route table still names `ovis` (fallback for 7 classes, primary for `formula`) and `rapidocr` (primary for `scanned`). A0 `page_classifications.needs_engine` must not hard-code those names. The router retarget (step 5) changes `test_m2_router.py` expectations.
  - `textlayer.Token.bbox` / `PageLayer.health` feed `page_classifications` and fact bboxes (normalised 0-1, top-left).
- **Other contracts:** `facts/1` exists only as a spec (IMPLEMENTATION-PLAN.phase-a.md); `ui-spec/1` + answer registry exist in `ui/workbench/src/ask/answerRegistry.tsx` [V]; A0 references them and doesn't duplicate them.
- **Schema dependencies:** Postgres 16, extensions `vector` (pgvector ≥ 0.8) and `pgcrypto` (gen_random_uuid); psycopg 3. None of these is installed or verified on any owner machine [U].
- **New gap found (F10):** removing OvisOCR also removes the only engine for `formula` pages (it was their primary). These pages go into the A4b benchmark as a fourth set. Until Xiaomi or Granite is shown to cover them, formula values come from the text layer where usable, otherwise `Needs extraction`.

**A0-lean contract (what step 2 builds):** tables 1-8, 11, 12, 14, 17-26 from ARCHITECTURE §6, plus `core.evidence_chunks`/`evidence_embeddings` and `standards.chunks`/`embeddings` (needed by step 9/10), with `standards.amendments` (13) as an empty table. Constraints enforce §12a: `evidence_links` needs ≥ 1 fact link; every finding needs a clause link **or** a rule flagged `internal_consistency`; `standards.chunks.edition_id` is NOT NULL.

## 0b. Implementation status (4 Dec 2026 ~14:50 IST, sandbox-tested, not CI)
Legend: **I** = implemented, **M** = uses a mock, **T** = covered by tests (25/25 pass on Postgres 17.x + pgvector 0.8.0 in the Hark sandbox), **H** = hardware-verified (none yet).
| Plan step | State | Notes |
|---|---|---|
| A0 migrations 0001-0004 (26 tables, 3 schemas, lineage trigger, append-only guards, views, grants) | I, T | Deferred constraint trigger: a finding without a fact link, or without a clause link for a non-internal rule, can't commit |
| A1 registration + facts (`registry.py`, `facts.py`) | I, T | sha256-idempotent; superseding revision marks the old one; FactResult evidence lifted into columns |
| Shared ingestion (page classification + narrative chunks) | I, T | `ingest_revision` |
| A3 lineage (`findings.py`, `finding_lineage` view, `lineage_events`) | I, T | Every finding resolves to document, revision, page, value, rule@version, edition + clause or internal-consistency |
| A4 adapters (Xiaomi OCR-0 region/page, Granite Docling 2B) + sequential worker | I, M, T | Backends mock / replay / live. **Live is not implemented**: it raises LiveInferenceUnavailable. VRAM check is recorded as `unavailable` with no GPU |
| Router retarget (no OvisOCR/RapidOCR) | I, T | M2 test expectations updated; new test forbids removed engines; Phase A `rapidocr.json` still read as replay evidence only |
| T2P-01..12 (`t2p.py`) | I, T | Clause rules (T2P-08..12) give "Review required" while pending expert; the deterministic outcome is kept in `computed` |
| TCS-01..06, 08 (`tcs.py`) | I, T | TCS-05 Inconclusive without coverage (O2) |
| Two-corpus RAG (`rag.py`) | I, M, T | Exact-clause route + FTS (`simple`) + pgvector, RRF, abstain, edition/project scope, retrieval_runs. **Embeddings are a hashing MOCK** (is_mock=true); EmbeddingGemma 2 not wired |
| IRC:37-2018 ingestion (`standards.py`) | I, T | Real PDF (sha256 f14e3ce2…): identity read from the PDF (IRC:37-2018, Fourth Revision, November 2018; URL says 2019); 105 clauses (body cl. 1 to 13.3), 245 chunks, 6 tables, 11 formula clauses of which 9 have equation bodies missing from the text layer (Needs extraction, e.g. eq 4.1-4.5). Annexes (p63-96) not ingested |
| Rule cards (19) with evidence-phrase verification | I, T | All 5 clause cards verified against the real IRC:37 text; all `pending_expert_verification` |
| Applicability resolver (cl. 2.1) | I, T | NOT_EVALUATED / NEEDS_REVIEW / MATCHED (MATCHED only after expert approval) |
| CLI (`cli.py`) | I, T | migrate, register, ingest-standard, load-rules, validate, search, lineage, **tool** (dpr_* JSON in/out), **export-workbench**, **gate** |
| A8 tool layer (`tools.py`: 11 dpr_* tools, local-only DSN guard) | I, T | 4 Dec 2026: 7 new DB tests (lineage per finding, append-only review, input errors, export shape, DSN guard, CLI JSON contract) |
| A8 DSH plugin (`plugin/`: sidecar.ts + index.ts) | I, T (sidecar.ts only) | sidecar.ts tested with node:test incl. a real CLI round trip on Postgres 17. **index.ts (defineTool registration) is NOT compiled or loaded in DSH**: not in the pnpm workspace, Node 24 / full DSH build unavailable in the sandbox. Ask sidebar not wired |
| A8 workbench wiring (`ui/workbench/src/data/`) | I, T | Review Desk shows findings + lineage chain from `public/data/hyperion-workbench.json` (git-ignored); falls back to Sample / UNVERIFIED. tsc + vite build + 5 node tests on a synthetic snapshot. **No real-browser check** |
| A9 release gate (`gate.py`, `cli gate`) | I, T | EVALS §6 blocking checks computable from SQL + data-leak scan; pass and fail paths tested on synthetic data. **Not yet run on the real NH-753B project** (owner machine); held-out run and demo dry run not done |
| A4b Xiaomi benchmark, real VRAM/throughput | **hardware deferred** | GPU host unavailable (owner) |

---

## 0. Ground rules (binding, unchanged from v2 §0 unless stated)
- Repo `Narendarcodes/saarthi`, branch `feat/dpr-extract`. **Never commit to master.** Never push from `repos/hyperion`. Commit prefix `A<n>:` / `B<n>:`. No force-push.
- NHAI data never in git or any remote service; tests on synthetic documents only; models local-only; standards PDFs private (`data/standards/`, gitignored); no secrets.
- **Libraries (delta):** PyMuPDF primary; **pdfplumber allowed only for table geometry on `table_schedule` pages** (open decision O7, confirm MIT licence on PyPI before adding); `pynvml` for VRAM checks on the GPU host. No RapidOCR, no OvisOCR in MVP code paths.
- **Do not hardcode an LLM checkpoint.** Read `llm.profile` from config.
- Result states (findings): `Passed`, `Review required`, `Failed`, `Inconclusive`, `Not applicable`, `Not evaluated`, `Needs extraction`. Applicability outcomes: `MATCHED`, `NEEDS_REVIEW`, `NOT_EVALUATED`. Fact status: `verified`, `ocr_sourced`, `conflict`, `unextracted`.

---

## 1. Task list and dependencies (v3, superseded for order and effort by §1a)

| Task | Name | Depends on | Effort | MVP? |
|---|---|---|---|---|
| **B0** | DSH discovery spike: installed version, three chat modes, PTC, dsh-fast-mode compatibility | - | 2 h | yes |
| **A0** | JSON schemas + SQL migrations for ARCHITECTURE §6 (26 tables, 3 schemas) | - | 0.75 d | yes |
| A1 | facts/2 export + Postgres loader | A0 | 0.5 d | yes (as v2 §A1; drop `ovis` fallback values) |
| A2 | Registration (`dpr_register`) + project ingestion (`dpr_ingest`) + incremental detector + page classification | A0 | 1 d | yes |
| A3 | Lineage writer, `fact_current`, review events, `lineage_events`, snapshots | A0 | 0.5 d | yes |
| A4 | Selective extraction: Xiaomi + Granite engines, router retarget, reconciliation update, replay import | A2, A3, A4g | 0.75 d | yes |
| **A4g** | GPU lifecycle manager (supervisor + process-per-model + NVML verify) | A0 | 0.5 d | yes |
| A5 | M-T2P checks T2P-01..08 (T2P-08 via `dpr_applicability`) | A3, A11 | 1 d | yes |
| A6 | M-TCS checks TCS-01..09 | A3 | 0.75 d | yes |
| A7 | Project Evidence Corpus: selective chunker, CPU embedder, hybrid search, abstain, `dpr_evidence_search` | A2, A3 | 0.75 d | yes |
| **A10** | Standards pipeline: `std_register`, `std_ingest`, clause hierarchy, clause-aware chunks, `dpr_standards_search` | A0, A7 (shared rag code) | 0.75 d | yes (IRC:37-2018, IRC:SP:84-2019 only) |
| **A11** | Applicability resolver `dpr_applicability` + query router | A7, A10 | 0.5 d | yes |
| **A12** | LLM benchmark + `llm.profile` config (time-boxed) | B0, A4g | 0.5 d | yes (time-boxed) |
| A8 | TS plugin tools (ARCHITECTURE §9.4) + sidecar CLI + workbench wiring + chat-mode config | B0, A1; CLI of others as they land | 1 d | yes |
| A9 | Evals + release gate (EVALS rev 5) | all | 0.5 d | yes |

Order: **B0 ∥ A0 -> (A1, A2, A3, A4g) -> (A4, A6, A7, A12) -> (A10 -> A11) -> A5 -> A8 -> A9.** A8 may start on a fake sidecar on 5 Dec morning.

Task-ID mapping to rev 4 / v2 is unchanged for A0-A9; B0, A4g, A10, A11, A12 are new.

---

## 2. Task specs (deltas and new tasks)

### B0. DSH discovery spike (new, 2 h, read-only)
- On `upgrade/dsh-v0.2.2-rc.5` (fresh clone, read only): find the chat-mode enum/config (search `mode`, `chatMode`, `fast`, `deep`), the PTC / programmatic tool-calling implementation if any, and the plugin engine-range check.
- Measure on the owner's machine (or GPU host) per mode: time-to-first-token and total latency for 5 fixed prompts that call one Saarthi stub tool; tool-call success count.
- Check `dsh-fast-mode@1.7.48` against rc.5 with semver (with and without prerelease) and read its source for network calls.
- Output: `docs/DSH-MODES.md` (mode names, defaults, measurements, recommended default, fallback, deep mode). **No config change in B0.**
- Done when: three modes named with file references; recommendation backed by measurements; marked unverified where not measured.

### A0. Schemas + migrations (delta vs v2 §A0)
- Migrations: `0001_core.sql` (tables 1-10, 17), `0002_standards.sql` (11-16), `0003_validation.sql` (18-26), `0004_views_grants.sql` (`core.fact_current`, `standards.clause_current`, `hyperion_app` role, REVOKE UPDATE/DELETE on immutable tables, column-level UPDATE on run status columns), each with `_down.sql`.
- JSON Schemas: v2 list + `applicability-1`, `standard_clause-1`, `evidence_chunk-1`, `gpu_run-1`, `llm_profile-1`.
- Tests: apply/rollback on empty Postgres 16 + pgvector; insert a full chain (project -> revision -> run -> artefact -> fact -> chunk -> rule -> applicability -> validation run -> finding -> evidence link -> review); UPDATE on an immutable table fails; a standards chunk cannot be inserted without `edition_id`; `(chunk_id, model_id)` PK rejects duplicates.

### A2. Registration + ingestion (delta vs v2 §A2)
- `dpr_register` writes only documents/revisions (`processing_status=registered`); same sha256 = no-op.
- `dpr_ingest` runs ARCHITECTURE §3.2 steps 1-9 and writes `ingestion_runs`, `page_classifications`, `lineage_events`.
- Incremental: new sha256 for an existing document -> new revision, old one `superseded_by`, old chunks `is_active=false`, findings citing them flagged `stale_input`; page content hash reuse for unchanged pages.
- Stage 1 adds pdfplumber table geometry on `table_schedule` pages (if O7 holds).
- Tests (synthetic): register twice = 1 revision; supersede flow; unchanged page reuses artefact; scope filter (NH-113 text dropped) kept from v2.

### A4g. GPU lifecycle manager (new)
- `extract/gpu/supervisor.py`: queue grouped by model; `spawn` a worker per model; timeout -> SIGTERM -> SIGKILL; NVML baseline before load, verify `used <= baseline + tolerance_mb` after exit (poll up to `release_timeout_s`); `dirty` state blocks next load.
- `extract/gpu/worker.py`: load one model from local path, process items, persist each output atomically (artefact + run row), record peak VRAM, call `empty_cache()` (not relied on), exit.
- LLM server handling: adapter interface `stop()/unload()` for the chosen server (Ollama / llama.cpp / other), verified by NVML.
- Tests: CPU-only fake worker (no GPU in CI) covering success, crash, timeout, "VRAM not released" (mocked NVML) -> next model refused; one live smoke on the 16 GB host, recorded as a run with peak VRAM (resolves O6 per engine).

### A4. Selective extraction (delta vs v2 §A4)
- Engines: `xiaomi_ocr0_region`, `granite_docling_2b`, `llm_visual` (Stage 4). Remove RapidOCR/Ovis from router choices; image-only report pages -> Xiaomi if the benchmark shows usable prose, else `Needs extraction` (O10).
- Reconciliation adds pdfplumber and `llm_visual` sources; `llm_visual` never auto-accepted.
- Replay import unchanged (`mode=replay`, `source_run_id`).
- Tests: router retarget on the 20 synthetic routing cases; reconciliation with 3 sources; `llm_visual` uncorroborated stays review.

### A7. Project Evidence Corpus (replaces v2 §A7)
- Chunk types `narrative`, `section_context`, optional `table_summary` (title, headers, page, fact ids, **no values**). No cell/fact/drawing embedding.
- Every chunk: page, bbox list, char_start/char_end, fact_ids, lang (script detection), ocr_confidence, content_sha256, chunker_version, is_active.
- Embedder: EmbeddingGemma 2 fp32 CPU from local path; model row in `embedding_models`; batch; measure docs/sec.
- Search: project + is_active pre-filter -> `simple` tsvector + exact-identifier path + pgvector HNSW -> RRF -> OCR-confidence multiplier -> parent expansion -> abstain below `rag.min_score`; top-k config (default 5); log `retrieval_runs` with per-stage latency.
- Tests (synthetic corpus): known-answer queries; cross-project leakage = 0; inactive chunks never returned; abstain on nonsense query; clause id `4.6.2` and chainage `137+800` found by lexical path.

### A10. Standards pipeline (new)
- `std_register(standard_id, edition, file)`, `std_ingest(edition_id)`; amendments registered as linked documents.
- Clause parser: numbering patterns (`4`, `4.6`, `4.6.2`, `Table 4.1`), heading path, page; tables/formulas linked to clause.
- Chunks one per clause/subclause, never across clause numbers or editions; verification_status default `unverified`.
- Draft rules created from standard cards (rev 4 §7.2 YAML) with `clause_id`; executable only when `expert_confirmed`.
- Scope for MVP: IRC:37-2018 and IRC:SP:84-2019 (private copies). Others -> no edition row -> resolver NOT_EVALUATED.
- Tests: synthetic two-edition standard: same clause number gives two chunks; search pinned to one edition never returns the other; amendment banner flag set.

### A11. Applicability resolver + query router (new)
- `dpr_applicability(parameter_code, value, unit, project_id, context)` per ARCHITECTURE §9.1; writes `project_applicability` with basis.
- Router: deterministic rules (parameter codes, clause-number regex, intent words) -> route `sql | evidence | standards | combined`; LLM may propose, router decides; never all corpora by default.
- Tests: fixtures for each outcome (MATCHED requires expert_confirmed + pinned edition; draft -> NEEDS_REVIEW; missing standard -> NOT_EVALUATED; two candidates -> NEEDS_REVIEW); routing table of 20 example questions incl. the three in the brief.

### A12. LLM benchmark (new, time-boxed 0.5 d)
- Candidates: Qwen3.5-4B (current local route) + any owner-named model (O9).
- Run through the GPU manager on the 16 GB host and, quantised, on the laptop if feasible.
- Measure per EVALS §5.6; write `docs/LLM-BENCHMARK.md`; set `llm.profile` default to the winner. If not finished by end of 5 Dec, keep the current route labelled "candidate, not benchmarked".

### A5 / A6 / A1 / A3 / A8 / A9
- A5 (T2P): as v2 §A5; T2P-08 calls `dpr_applicability`; thresholds only on MATCHED.
- A6 (TCS): as v2 §A6, unchanged.
- A1, A3: as v2 with new tables (`lineage_events`, `stale_input` flag).
- A8: tools per ARCHITECTURE §9.4; chat-mode default per B0 output; Ask sidebar wired through tools with citation guardrail; Model Hub reads `llm.profile` and last GPU runs.
- A9: gates per EVALS rev 5 §6.

---

## 3. Cut order if late
1. `table_summary` chunks. 2. Reranker (already out). 3. TCS-09, TCS-07. 4. LLM visual Stage 4 (regions stay Needs extraction). 5. A12 beyond Qwen3.5-4B. 6. LLM observation drafts. 7. Lineage UI polish. 8. Live GPU runs (keep replay).
Never cut: lineage tables, deterministic checks, scope filters, abstain, edition separation, NOT_EVALUATED behaviour, master untouched.

---

## 4. Day plan (IST) (v3, superseded by §1a day mapping)
| When | Work | Exit check |
|---|---|---|
| Thu 4 Dec (afternoon -> night) | B0 ∥ A0; then A1, A2, A3, A4g | A0 tests green; DSH-MODES.md written |
| Fri 5 Dec | A4, A6, A7, A12, A10 -> A11, A5; A8 on fake sidecar; GPU runs on host | **end of day: fallback decision** (DSH plugin green or CLI + workbench fallback) |
| Sat 6 Dec | A8 finish, A9 gate, held-out run once, demo script; **freeze at end of day** | gate report |
| Sun 7 Dec | submit **before 11:00 IST** | nothing changed after freeze |

Realism note [G]: this is ~10 agent-days of work in ~2.5 calendar days; it only fits with 4-5 parallel implementers. With one implementer, the MVP is: A0, A1, A2, A3, A6, A7, A10 (IRC:37 only), A11, A5 compare-only, A8 minimal, A9; B0 and A12 as 1-hour checks; GPU stages replay-only.

---

## 5. Open decisions affecting implementation (defaults let work proceed)
O1 AGPL (private build) · O2 TCS coverage (Inconclusive) · O3 MoRTH (NOT_EVALUATED) · O4 Schedule D (NEEDS_REVIEW) · O5 expert cards (draft) · O6 VRAM (measured by A4g) · O7 closed (pdfplumber table geometry only) · O8 LLM location (benchmark) · O9 LLM candidates (Qwen only) · O10 Xiaomi benchmark A4b decides · O11 Hindi/Gujarati (detect only) · O12 closed (Ask sidebar secondary) · O13 which three chat modes (no config change).

## 6. Unverified (check before building on it)
DSH chat modes/PTC (B0); full DSH build on >= 16 GB RAM; Xiaomi OCR-0 and Granite Docling 2B model ids, revisions, licences, VRAM; pdfplumber licence; EmbeddingGemma 2 CPU throughput; `simple` tsvector on clause ids; whether Schedules/TCS PDFs are scanned; IRC law.resource.org URLs (not opened).
