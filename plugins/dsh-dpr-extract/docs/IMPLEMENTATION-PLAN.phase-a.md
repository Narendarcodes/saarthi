# Hybrid DPR extraction: implementation plan

Status: **approved plan, Phase A sidecar built** (branch `feat/dpr-extract`, commit c3b6c49a).
Owner: Golla Narendar. Deadline: **final submission 2026-12-07 11:00 IST**. Fallback decision: **2026-12-05**
(if the build is not green, demo from master).
Design source: NH753B_Hybrid_DPR_Extraction (Drive) and `projects/hyperion/plans/hybrid-extraction-plan.md` (memory repo).

## 1. Principle
The PDF text layer is the evidence. OCR and vision engines only fill gaps (image-only pages and regions) or
corroborate. Every fact carries a page, a bbox and a status (`verified`, `ocr_sourced`, `conflict` or `unextracted`),
and engineering validators run over the result. The LLM stays local, and NHAI data never leaves the machine or enters git.

## 2. Architecture
```
DSH host (0.2.2-rc.5)
 └─ packages/plugins/dsh-dpr-extract   (TS cordis plugin, registers tools)
     ├─ tools: dpr_extract, dpr_facts_read, dpr_validate, dpr_compare_revisions, dpr_eval
     ├─ runner.ts  hardened child process (argv only, env allow-list, byte cap, timeout), pattern copied from dsh-documents
     ├─ artifacts: @yadsh/dsh-documents ArtifactStore + manifest (SHA-256 of every input/output)
     └─ sidecar/ (Python, local)  hyperion_extract: M1 textlayer → M2 router → [M3-M5 engines] → M6 reconcile → M7 validators
          CLI: python -m hyperion_extract run --pdf P --pages 1-40 --out DIR  → facts.json, health.json, findings.json
 UI (ui/workbench): Review Desk / Register / Evaluation Centre read facts.json + metrics.json (M8)
```
`@yadsh/dsh-documents` is used for artifacts, `compareDocuments` (DPR revision diff) and Markdown search text only,
never for fact extraction (see CODE-REVIEW-dsh-documents.md).

## 3. Milestones (in order; each has a done-when and the test that proves it)
| # | Milestone | State | Done when | Proof |
|---|---|---|---|---|
| M1 | Text + coordinate layer, health checks | **Done** | TD_p014 junk layer + PV_p033 hidden text flagged, nothing else | `pytest tests/test_m1_textlayer.py`; bench `m1.done_when` |
| M2 | Rule router | **Done** (tuned, not held-out) | 20/20 sample pages to expected class | bench `m2.routed_correctly` |
| M3 | Region crops (tables, title blocks, image regions) from M1 geometry + ruling lines | Todo (Phase B) | every image-only region and table on the 20 pages gets a crop with page bbox | new `test_m3_regions.py` (synthetic) + bench region count |
| M4 | Engine adapters (RapidOCR CPU now; Xiaomi region, Granite 2B, Ovis when GPU ≥16 GB) returning tokens **with bboxes** | Todo (Phase B, GPU) | adapters emit `{text,bbox,conf}`; replay mode reads recorded runs | adapter contract tests with recorded fixtures |
| M5 | Table parser (cells with row/col + bbox) | Todo | 12 benchmark tables: cell accuracy reported vs transcriptions | bench `cells` section |
| M6 | Reconciliation | **Done** (value match) → upgrade to **bbox match** after M3/M4 | 0 auto-accepted wrong; every fact has a status | `test_m6_reconcile.py`; bench `m6` |
| M7 | Validators | **Done** | 5 known source inconsistencies + PV_p021 MSA caught, 0 extra | `test_m7_validators.py`; bench `m7` |
| M8 | facts.json export + UI wiring | **Next** | Review Desk lists facts with status chips and a PDF.js bbox highlight; Register lists validator findings by severity; Evaluation Centre shows metrics.json | sidecar export test + vitest/Playwright on ui/workbench with synthetic facts.json |
| M9 | TS plugin + dsh-documents integration | Todo | `dpr_extract` runs end-to-end on a synthetic PDF inside DSH; artifacts carry a SHA-256 manifest | vitest with a fake sidecar + one real sidecar run |
| M10 | Release gate | Todo | lint, typecheck, vitest, pytest, `pnpm install --frozen-lockfile` green on the upgrade branch; then merge toward master only when green | CI log |

### Order for the remaining 3 days
1. **Dec 4:** M8 export (sidecar `export_facts()` + JSON schema below) and Review Desk wiring with synthetic data.
2. **Dec 4-5:** M9 TS plugin + runner + vitest. Apply the dsh-documents blockers fix (peer rules, localhost Docling, no from_url). **Fallback decision at the end of Dec 5.**
3. **Dec 5-6:** Register + Evaluation Centre wiring; M3 regions + RapidOCR adapter (CPU) if time allows; bbox matching in M6.
4. **Dec 6:** M10 gate, demo script on the 20-page sample, report refresh.
5. **Dec 7 before 11:00:** submit. Nothing new after the Dec 6 freeze.
M4 GPU engines and M5 are cut if no GPU by Dec 5. Replay mode keeps the demo honest.

## 4. facts.json (M8 contract)
```json
{
  "schema": "hyperion.dpr.facts/1",
  "document": {"file": "…", "sha256": "…", "pages": 0},
  "pages": [{"page": 33, "class": "formula", "health": {"flags": ["hidden_text"], "text_layer_usable": true},
             "route": {"primary": "xiaomi-region", "fallback": "ovis", "always_review": false}}],
  "facts": [{"id": "PV_p033:f07", "page": 33, "label": "…", "value": "…", "unit": "…",
             "bbox": [0.31, 0.83, 0.41, 0.85], "status": "verified|ocr_sourced|conflict|unextracted",
             "engine": "text_layer|<engine>", "corroborated": true, "auto_accepted": true, "reason": "…"}],
  "findings": [{"check": "vdf_swap", "severity": "Critical", "pages": [134, 15], "message": "…", "evidence": {}}],
  "label": "AI first-pass, not gold"
}
```
bbox is normalised to [0,1] in page render space (top-left origin), matching PDF.js after viewport scaling.

## 5. Rules every implementer must keep
- Work on `feat/dpr-extract` (off `feat/workbench-ui`). Never push from `repos/hyperion` (old clone). Never overwrite master until the upgrade branch is green.
- NHAI PDFs, renders, crops and `details.json` stay out of git (`.gitignore` covers them). Tests use synthetic PDFs only. Drive is the only store for NHAI outputs.
- LLM local-only. No network from the sidecar. Docling, if used, runs on localhost.
- Benchmark numbers are labelled **AI first-pass, not gold** until the owner freezes a human gold set.
- pnpm: adding `packages/plugins/dsh-dpr-extract` changes the lockfile. Commit the lockfile in the same change, and keep `pnpm install --frozen-lockfile` green.

## 6. Risks
| Risk | Mitigation |
|---|---|
| No GPU for Phase B | CPU RapidOCR + replay of recorded engine runs; the demo states it |
| Router tuned on the test pages | Add ≥10 held-out pages from the same DPR before quoting router accuracy |
| Value-only matching accepts a wrong-cell value | bbox matching after M3/M4; until then, Review Desk shows the bbox for every verified fact |
| dsh-documents peer mismatch on rc.5 | peerDependencyRules + run its vitest on rc.5; if it fails, use only our own artifact manifest (no dependency) |
| Deadline | the fallback demo on master stays ready; freeze on Dec 6 |
