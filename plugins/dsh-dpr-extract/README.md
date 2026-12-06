# dsh-dpr-extract (Saarthi DPR extraction, Phase A)

Local-only extraction pipeline for NHAI DPR review, following the approved plan
`projects/hyperion/plans/hybrid-extraction-plan.md` in the owner's memory repo
(design: NH753B_Hybrid_DPR_Extraction, sections 5 to 7 and 10).

**Status: Phase A, M1 + M2 + M6 + M7 as a Python sidecar.** The DSH plugin
wrapper (TypeScript provider) and M8 wiring to the workbench UI are not built
yet. This folder is outside the pnpm workspace globs, so `pnpm install
--frozen-lockfile` is not affected.

| Module | File | What it does |
|---|---|---|
| M1 text + coordinate layer | `sidecar/hyperion_extract/textlayer.py` | Tokens with bbox (render space), font, size, colour, flags, render mode; 300 dpi render map; health checks: junk layer, hidden text, superscript loss (re-joined as `^`), image-only page and image-only regions, microtext |
| M2 router | `sidecar/hyperion_extract/router.py` | Rule-based page class (traffic, pavement, formula, TCS schedule, TCS drawing, P&P, Schedule B/C, scanned) and primary/fallback engine + escalations |
| M6 reconciliation | `sidecar/hyperion_extract/reconcile.py` | Every fact gets verified / ocr_sourced (corroborated or not) / conflict / unextracted; hidden-text carriers are never evidence |
| M7 validators | `sidecar/hyperion_extract/validators.py` | Length = To-From, chainage continuity, row/column totals, cumulative MSA, VDF cross-chapter swap, year ranges, title vs drawing, P&P structure labels, required fields, duplicate rows |

## Run

```bash
cd plugins/dsh-dpr-extract/sidecar
python -m pip install pymupdf numpy pillow pytest
python -m pytest -q                      # synthetic fixtures only, no NHAI data
python bench/run_benchmark.py --kit <01_input_kit> --review <02_review_results> \
    --originals <folder with Reports/, Typical Cross Sections/, ...> \
    --sample-pdf <nh753b_20_sample_pages.pdf> --out <dir outside the repo>
```

Rules: NHAI pages, PDFs, renders and `details.json` never enter git (see
`.gitignore`). No module makes a network call. Benchmark numbers are
**AI first-pass review, exploratory, not gold** until a human freezes the gold set.

Latest scored run: `reports/2026-12-04-phase-a-ai-first-pass.md`.

Docs: `docs/IMPLEMENTATION-PLAN.md` (milestones M1-M10, facts.json contract, order to the deadline), `docs/EVALS.md` (tests, benchmark, eval protocol, results), `docs/CODE-REVIEW-dsh-documents.md` (review of @yadsh/dsh-documents 0.9.3).

## Install extras and configuration

```bash
cd plugins/dsh-dpr-extract/sidecar
python -m pip install -e '.[test]'          # CI: mock embeddings, synthetic fixtures
python -m pip install -e '.[test,embed]'    # + sentence-transformers, torch, torchvision for real EmbeddingGemma 2 on CPU
```
`embed` is optional: without `HYPERION_EMBED_MODEL` the sidecar uses the deterministic mock embedder
(CI never downloads a model). Other extras: `tables` (pdfplumber, not wired yet), `gpu` (pynvml).

| Variable | Used by | Meaning |
|---|---|---|
| `HYPERION_DSN` | sidecar | Local Postgres 16+/pgvector DSN; non-local hosts are refused |
| `HYPERION_ALLOW_REMOTE_DB=1` | sidecar | Override the local-only DSN check (not for NHAI data) |
| `HYPERION_EMBED_MODEL` | sidecar | HF repo id or local snapshot path, e.g. `google/embeddinggemma-2`; unset = mock |
| `HYPERION_EMBED_REVISION` | sidecar | Pinned HF commit; part of the model id, so vectors of different revisions never mix |
| `HYPERION_EMBED_DEVICE` | sidecar | `cpu` (default) |
| `HYPERION_EMBED_DENSE_FLOOR` | sidecar | Cosine floor a dense hit must clear before evidence search answers (default 0.75, provisional and **uncalibrated**: it abstains on some relevant paraphrases). The mock embedder uses 0.15 |
| `HYPERION_ALLOW_LIVE=1` | sidecar | Allow live GPU engines (hardware acceptance task; off by default) |
| `HYPERION_SIDECAR_DIR`, `HYPERION_PROJECT`, `HYPERION_STD_EDITION`, `HYPERION_PYTHON` | workbench dev bridge, host harness | Where the sidecar runs, which project/edition Ask uses, Python executable |
| `HYPERION_LLM_BASE_URL` | workbench Ask, host harness | OpenAI-compatible base URL, e.g. `https://api.mistral.ai/v1` or `http://127.0.0.1:11434/v1` (Ollama) |
| `HYPERION_LLM_MODEL` | workbench Ask, host harness | e.g. `mistral-small-latest` (testing only) |
| `HYPERION_LLM_API_KEY` | workbench Ask, host harness | Bearer key; leave unset where a gateway injects auth on the wire |
| `NODE_USE_ENV_PROXY=1` | Node (workbench, harness) | Needed only behind an HTTP proxy (e.g. the Hark sandbox) so `fetch` honours `HTTPS_PROXY` |

## Load benchmark facts (replay) and run the gate

```bash
python -m hyperion_extract.cli register NH753B "<Reports>/NH 753B Traffic Survey Report.pdf" traffic_report --ingest   # each source PDF
python -m hyperion_extract.cli relabel NH753B          # printed page labels from footers (older ingests)
python -m hyperion_extract.cli replay NH753B <NH753B_benchmark_package.zip|dir> --map <replay-map.json>
python -m hyperion_extract.cli validate NH753B
python -m hyperion_extract.cli gate NH753B <outdir> --repo-root ../../..
```
The package and the replay map (page/fact ids -> parameter codes, see `hyperion_extract/replay.py`) stay
outside git. Facts are re-checked against the registered PDF text layer; pages whose PDF is not registered are skipped and listed.

## Host harness (test 4)
`plugin/scripts/llm-host-harness.ts` loads the plugin with `{sidecarDir, dsn}` and runs one prompt through an
OpenAI-compatible tool loop, logging each `dpr_*` call to a JSONL transcript (project data: keep it out of git):
`node --experimental-strip-types scripts/llm-host-harness.ts "<prompt>" /tmp/t.jsonl`. It stands in for the DSH
runtime's tool loop; it is not the DSH host.

## A8/A9 quick start (local only)
```bash
export HYPERION_DSN=postgresql://user:pass@127.0.0.1/hyperion   # non-local hosts are refused
cd sidecar && python -m hyperion_extract.cli migrate
python -m hyperion_extract.cli tool dpr_findings '{"project":"NH753B"}'        # JSON in, JSON out
python -m hyperion_extract.cli export-workbench NH753B ../../../ui/workbench/public/data/hyperion-workbench.json  # git-ignored
python -m hyperion_extract.cli gate NH753B /tmp/hyperion-gate --repo-root ../../..   # exit 1 on FAIL
```
DSH plugin: `plugin/` (config `sidecarDir`, `dsn`, `python`). Its tool registration is not yet compiled in DSH; see IMPLEMENTATION-PLAN §0b.
