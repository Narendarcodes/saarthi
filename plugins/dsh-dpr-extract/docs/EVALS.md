# Tests and evaluations: dsh-dpr-extract (rev 5)

Status: rev 5 of the eval plan, 2026-12-04 ~13:30 IST, for ARCHITECTURE rev 5 / IMPLEMENTATION-PLAN v3. Sections 1-4 below are the Phase A record (kept verbatim, results not discarded). Section 5 onward is new. **No rev 5 metric has been measured yet.**

All numbers are **AI first-pass review, exploratory, not gold** until a human-frozen gold set exists. **The LLM is never the sole judge** of any metric in this file.

---



## 1. Unit tests (in git, synthetic data only)
Run: `cd plugins/dsh-dpr-extract/sidecar && python -m pytest -q` → **14 passed** (2026-12-04, Python 3.12, PyMuPDF 1.28.6, Hark sandbox; not yet on the owner's machine or in CI).

| File | Covers |
|---|---|
| `tests/fixtures.py` | builds a 4-page synthetic PDF: clean page with a real superscript, white-on-white hidden text, a junk layer of stacked single glyphs, an image-only page |
| `test_m1_textlayer.py` (5) | clean page has no red flags; superscript re-joined as `10^-08`; hidden text flagged and excluded from evidence; junk layer marks the layer unusable; image-only page |
| `test_m2_router.py` (1) | pavement/formula, TCS drawing (always review), scanned → RapidOCR; hidden text escalates |
| `test_m6_reconcile.py` (1) | verified, conflict (dropped digit), hidden-only value → conflict, OCR-sourced corroborated / uncorroborated, unextracted, fallback engine used |
| `test_m7_validators.py` (7) | chainage length + continuity, row and column totals, cumulative MSA, VDF swap, year range, title vs drawing, structure labels, required fields |

## 2. Benchmark (local data only, never in git)
Inputs: `NH753B_benchmark_package.zip` (Drive Agent Workspace/hyperion) and the original PDFs from Drive folder "NH753B Sagbara Netrang" (Reports, Typical Cross Sections, Technical Schedules, Plan & Profile zips). The harness checks SHA-256 against `selected_pages.csv`.

```bash
python bench/run_benchmark.py --kit <pkg>/01_input_kit --review <pkg>/02_review_results \
  --originals <unzipped originals> --sample-pdf <nh753b_20_sample_pages.pdf> --out <outside repo>
python bench/make_report.py <out>/metrics.json ../reports/<date>-phase-a-ai-first-pass.md
```
Runtime is about 16 s on CPU. Outputs: `metrics.json` (no NHAI values) and `details.json` (NHAI values; Drive only).

## 3. Results, 2026-12-04 (commit c3b6c49a)
| Gate | Result |
|---|---|
| M1 done-when (TD_p014 junk, PV_p033 hidden; no other page) | **Met**. PV_p033 is white-on-white in the PDF |
| Sample PDF image-only | 20/20 pages |
| M2 routing | 20/20 (tuned on the same pages, not held-out) |
| M6 facts with a status | 473/473: 374 verified, 29 OCR-sourced (25 corroborated), 44 conflict, 26 unextracted |
| M6 auto-accept | 399 (84.4%), **0 wrong** vs reference; the routed engine's 1 silent error was caught |
| M6 review queue | 74 facts (15.6%); 43 of 44 conflicts are correct values missed by string matching |
| M7 known issues | 6/6 (VDF swap, TD_p014 title, SB_p008 row 20, PV_p019 period, PP_p012 label, PV_p021 granite MSA); 0 extra findings |

Full report: `reports/2026-12-04-phase-a-ai-first-pass.md`. Run archive: Drive `Agent Workspace/hyperion/2026-12-04-dpr-extract-phase-a-run.zip`.

## 4. Eval protocol (what "good" means before submission)
1. **Safety metric first:** auto-accepted-but-wrong must stay 0. A regression blocks merge.
2. **Review load:** report the share of facts going to humans. Target under 20% on text-layer pages.
3. **Validators:** all 6 known issues caught, and every new finding reviewed by a human (true or false positive) and logged here.
4. **Held-out check:** before quoting router or threshold numbers, run on ≥10 pages not used for tuning.
5. **Gold freeze:** the owner confirms the 473 facts (or a subset). Only then drop the "not gold" label.
6. Every eval run records the commit SHA, the input SHA-256s and the date in the report.

## 4a. Known gaps (Phase A)
- Matching is by value, not bbox (fixed after M3/M4).
- Engine values are replayed from the review JSONs, not live engines.
- The 1,253 transcribed cells feed validators only; there's no cell-accuracy score yet (M5).
- There's no CI job yet; add `pytest` to the upgrade branch pipeline in M10.

---

## 5. Rev 5 evaluation plan

### 5.0 Gold data (human-verified; LLM never sole judge)
| Set | Content | Who verifies | Status |
|---|---|---|---|
| G-facts | the 473 candidate facts (20 pages) + >= 10 held-out pages recorded by page SHA-256 | owner's engineer (or two independent reviewers with adjudication) | candidate gold, human check deferred (C4) |
| G-tables | 12 transcribed tables, 1,253 cells | same | candidate gold |
| G-drawings | >= 15 TCS drawing pages + >= 5 Plan & Profile sheets: title block fields, TCS ids, labelled values | same | to build |
| G-retrieval | >= 50 queries (>= 25 project evidence, >= 25 standards), written **before indexing**, each with relevant chunk/page/region ids and graded relevance | owner/engineer | to build |
| G-applicability | >= 20 (parameter, context) cases with expected outcome MATCHED / NEEDS_REVIEW / NOT_EVALUATED and expected clause+edition | engineer | to build |
| G-validation | synthetic seeded-error fixtures per rule (pass + fail + missing input) + the 6 known real issues | fixtures in git; real issues human-confirmed | fixtures to build; 6 issues known (§3) |
| G-routing | >= 20 questions with expected route | owner | to build |

Until a set is human-verified, its metrics are labelled "candidate gold". An LLM may pre-label; a human must confirm.

### 5.1 Extraction
| Metric | Definition | Gate (MVP) |
|---|---|---|
| Auto-accepted-but-wrong | facts auto-accepted whose value differs from gold | **0** (dev and held-out) |
| Numerical fact accuracy | exact match of normalised value + unit vs G-facts, per engine and overall | report; >= Phase A level on text-layer pages |
| Review share | facts routed to humans | < 20% on text-layer pages |
| Table extraction accuracy | cell-level exact match vs G-tables (Xiaomi, pdfplumber, text layer separately) + table structure (row/column count) | report; no gate until G-tables frozen |
| Drawing interpretation accuracy | field-level exact match vs G-drawings (Granite, LLM visual) | report; LLM-visual values never auto-accepted |
| Re-baseline | Phase A numbers recomputed with MVP engines only (no RapidOCR/Ovis) | report the delta vs §3 |

### 5.1a Xiaomi OCR-0 targeted benchmark (A4b, owner resolution 2)
Sets (from the NH753B originals; private, never git): (1) ≥ 10 full-page scanned DPR report pages, (2) ≥ 10 scanned table/schedule pages, (3) ≥ 5 low-quality scans (skew, low DPI, stamps, faint print), (4) ≥ 5 formula-bearing pages (gap F10). Ground truth: G-facts / G-tables where they overlap; otherwise a human transcription of ≥ 30 values per set.
Measures per set: value-level exact match, character error rate on prose, table cell exact match + structure, missed-region rate, peak VRAM, seconds per page, VRAM release (via the minimal A4g).
Decision rule (reported, not automatic): Xiaomi **covers the workload** if, on every set, auto-accepted-but-wrong = 0 after reconciliation **and** the review share does not exceed the text-layer pages' share by more than 15 points [G threshold, owner may change]. **Only if a set fails** may RapidOCR be benchmarked on that set alone, and it is re-introduced only for the sets where it wins.

### 6a. Hardware acceptance tasks (deferred: no GPU host, owner 4 Dec 2026)
- HW-1: live Xiaomi OCR-0 and Granite Docling 2B inference on the 16 GB host (A4b sets of §5.1a).
- HW-2: measured peak VRAM and VRAM release per model (NVML), one model per process.
- HW-3: pages/second throughput and final model acceptance.
Until these pass, every extraction result is labelled mock or replay; none is reported as hardware-verified.

### 5.2 Validation (deterministic)
| Metric | Gate |
|---|---|
| Seeded-error detection per rule (T2P-01..08, TCS-01..09) | 100% detected, 0 false positives on fixtures |
| Known real issues | 6/6 caught (VDF swap etc.), 0 unexplained new findings |
| Missing-input behaviour | removing any input -> `Not evaluated`, never `Failed` |
| Threshold use | compliance thresholds applied only when applicability = MATCHED (test asserts) |

### 5.3 Retrieval (both corpora, reported separately and combined)
| Metric | Definition | Gate / target |
|---|---|---|
| Recall@k (k = configured top-k, default 5; also @10) | share of relevant items retrieved | target >= 0.8 @10 [G]; always reported vs lexical-only baseline |
| Precision@k | share of retrieved items relevant | report; used for the reranker decision (add only if +0.1 @5) |
| nDCG@5 | graded relevance | report |
| Abstain correctness | on >= 10 unanswerable queries, abstains; on answerable ones, false-abstain rate | 100% abstain on unanswerable; false-abstain < 10% [G] |
| Scope leakage | chunks returned outside project / edition / is_active filter | **0** |
| Edition separation | standards queries pinned to an edition returning another edition's chunk | **0** |
| Citation validity | returned chunk opens the cited page and char/bbox span | 100% |
| Routing accuracy | G-routing route match | >= 90% [G]; "search all corpora" fallback counted as wrong |
| Multilingual (if O11 applies) | recall on Hindi/Gujarati queries | report only |

### 5.4 Applicability
| Metric | Gate |
|---|---|
| Outcome accuracy vs G-applicability | report; **0 MATCHED where gold says NEEDS_REVIEW/NOT_EVALUATED** (safety gate) |
| Clause + edition correctness on MATCHED | 100% |
| Draft rule never MATCHED | 100% (test) |

### 5.5 Embeddings and indexing (CPU)
Docs/sec and chunks/sec for EmbeddingGemma 2 fp32 on the demo laptop and GPU host CPU; peak RSS; full re-index time for the NH753B set. Decision rule: if indexing the in-scope set exceeds 30 min [G] or RSS exceeds available RAM, use lexical-only mode, labelled.

### 5.6 Local LLM benchmark (A12)
| Dimension | Measurement |
|---|---|
| Tool-calling reliability | % of 30 scripted tasks with correct tool + valid args, per chat mode |
| Structured JSON output | % schema-valid outputs over 50 prompts (no repair) |
| Reasoning quality | 20 finding explanations scored by a human against a rubric (correct, cites evidence, no invented clause) |
| Hallucinated clause rate | explanations citing a clause not in retrieved/linked evidence | gate 0 |
| Visual interpretation | field accuracy on 20 drawing crops vs G-drawings |
| Peak VRAM | NVML peak per model + quantisation |
| Quantised throughput | tokens/s, time-to-first-token |
| Serving compatibility | works through the DSH OpenAI-compatible local route (yes/no) |

### 5.7 GPU lifecycle
| Metric | Gate |
|---|---|
| Peak VRAM per engine (Xiaomi, Granite, LLM) | recorded on the 16 GB host (closes O6) |
| VRAM release reliability | 20 consecutive load/run/stop cycles per model: released within tolerance every time | 20/20 |
| Failure handling | injected OOM, crash, timeout: next model still runs; regions marked Needs extraction | 100% |
| Concurrency | never two GPU workers resident (supervisor log check) | 0 violations |

### 5.8 Evidence traceability and latency
| Metric | Gate |
|---|---|
| Finding -> facts -> artefacts -> run -> revision sha256 (+ clause/edition + applicability basis) by one SQL query | 100% |
| Corrections keep previous value; `fact_current` shows corrected | 100% |
| Snapshot re-render hash equals stored | 100% |
| End-to-end latency | per stage: register, ingest (cheap), GPU stage (per page), reconcile, index, validate, one Ask question per route | report p50/p95 on the demo machine |

## 6. Release gate (A9)
Blocking: **lineage contract (ARCHITECTURE §12a): 100% of findings resolve to source document, revision, page, extracted value, rule (id+version) and standards clause or the internal-consistency marker**; auto-accepted-but-wrong = 0; seeded validation fixtures 100%/0 FP; 6/6 known issues; scope leakage 0; edition separation 0; citation validity 100%; applicability safety gate 0; hallucinated clause rate 0; lineage 100%; VRAM release 20/20 (if live GPU runs are claimed). Everything else is reported, not blocking. Every run records commit SHA, input SHA-256s, model ids, date (IST) and the "candidate gold" label where applicable.

## 7. Live run results, 2026-12-06 (mode=live)

Run: Kaggle 2x T4, Qwen2.5-VL-7B-Instruct fp16 (rev cc594898) + Docling 2.156.0 + PyMuPDF text layer; embeddings EmbeddingGemma-300m (768-d, unsloth mirror rev bfa3c846) on Colab T4. 592 pages, 254 facts, 139 drawings, 177 VLM calls, 7309 s. Imported with `import-live`, gate PASS, 0 lineage violations. Code: `feat/dpr-extract` a50e1203 and later.

### 7.1 Reference set and its standing
- **Reference = AI first-pass review** (pkg/02_review_results): Fable (frontier multimodal model, used for evaluation only as LLM judge / reference reader) read the page images directly, with no OCR/LLM output used as truth. 20 pages, 473 key facts, 1,253 full-table cells. TCS transcriptions were self-validated by arithmetic (Length = To - From on all 126 rows, chainage continuous 116+670 to 172+900, 56,230 m).
- Status: **exploratory, not gold.** The LLM is not the sole judge: every number below is also checked by deterministic rules (text-layer presence, arithmetic, cross-document rules). Human review (section 7.5) upgrades it to gold.

### 7.2 How Saarthi works vs how we evaluated it
**Saarthi at runtime (no Fable anywhere):** PyMuPDF text layer + Docling layout/tables + Qwen2.5-VL-7B on hard pages and drawings, reconciled into facts with page, bbox and source SHA-256; deterministic validation rules (T2P, TCS, XDOC) with clause lineage; EmbeddingGemma-300m search; Mistral for cited Ask answers. The runtime hybrid is text layer + layout + VLM.

**Evaluation only:** Fable (frontier model, owner's naming) was used as the LLM judge / reference reader for the test set. It never runs inside Saarthi. Its verdicts are cross-checked by deterministic tests so it is not the sole judge:
1. **Field accuracy vs the Fable reference** (`sidecar/scripts/eval_live_accuracy.py`): live value normalised (case, spaces, commas, numeric form) and compared per fact code / TCS cell. Verdicts correct / wrong / missing.
2. **Text-layer verification** (pipeline `verified` flag): value must appear in the PDF text layer of the cited page. Catches hallucinations, not right-value-wrong-field.
3. **Arithmetic self-consistency** (no reference): TCS Length = To - From; each row starts where the previous ends.
4. **Human review** (7.5) upgrades the reference to gold.

Metrics: precision = correct / extracted; recall = extracted / reference facts; accuracy = correct / reference facts.

### 7.3 Results
| Check | Scope | Result |
|---|---|---|
| Scalar facts vs reference | 16 facts (traffic + pavement VDF, LDF, count locations) | 13 correct, 1 wrong, 2 missing: **precision 92.9%, recall 87.5%, accuracy 81.2%** |
| TCS Schedule cells vs reference | 126 rows x 4 cells = 504 | **504/504 correct (100%)** |
| All field checks | 520 | precision 99.8%, recall 99.6%, accuracy 99.4% |
| Text-layer verification | 254 facts | **253/254 (99.6%)** found on the cited page |
| TCS arithmetic | 126 rows | Length = To - From 126/126; chainage continuous 125/125 links |

Known extraction gaps (fix or flag before demo): `traffic.vdf.3axle` missing; `pavement.count_location.axle_load` missing; `pavement.count_location.msa` holds a numeric MSA value (wrong field, passes text-layer check because the number is on that page). Structure row lists (Schedule A, Main Report, Schedule B) were not extracted as rows, only summary counts.

Context, Phase A OCR benchmark on the same reference (section 3): best non-generative baseline 95.6% key-fact accuracy; best single VLM (ovis) 84.4%; on TCS pages all engines 100%. At runtime Saarthi keeps the baseline's coverage and adds VLM structure on tables.

### 7.4 Findings quality (validate, 41 findings)
Passed 9, Failed 28, Inconclusive 4 (Not evaluated 9 rule slots). Auto-triage of the 28 Failed (not human-verified): **12 likely real DPR issues** (VDF LCV/Bus swap between Traffic p134 and Pavement p15; 5 structure-count disagreements; 5 TCS-vs-Schedule B 6.1/5.4 mismatches) and **16 likely extraction gaps** (summary count with 0 rows listed, empty total, unparseable chainage, MSA wrong field). Proposed: show "0 rows listed" as Inconclusive when the VLM extracted no rows (owner decision pending).

### 7.5 Human review (gold upgrade)
Files (private, never git): `data-private/human_review/human_review.csv` (40 field rows: all 16 scalars + 24 random TCS cells, seed 7) and `findings_review.csv` (41 findings with auto-triage). Reviewer fills `human_verdict`, note, name, date. Rerun `eval_live_accuracy.py`; it applies `human_review.csv` overrides and reports `human_overrides_applied`. Once every row is reviewed, the reference is labelled **candidate gold (human-confirmed)**. See docs/HUMAN-REVIEW.md.

### 7.6 Reproduce
```
HYP_DATA=/workspace/hyp-live/data-private python3 sidecar/scripts/eval_live_accuracy.py
```
Writes `eval/accuracy_summary.json` and `eval/accuracy_detail.csv` under HYP_DATA (private). Prints aggregates only.
