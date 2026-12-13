# 12. Known gaps, open items and risks

Sources: code comments, skipped tests, spec files, and inconsistencies found while writing this reference at `bf1a2dec78`. Items in §2 are **findings of this review**. Each one cites the code it rests on so it can be checked.

## 1. Gaps stated in the code

| Gap | Source |
|---|---|
| Live inference adapters (Xiaomi OCR-0, Granite Docling 2B) are not implemented. `live` mode raises; "no GPU host was available" | `sidecar/hyperion_extract/adapters.py:1-10`, `63-76` |
| Reconciliation matches by **value on the page, not by bbox overlap**, so a value printed elsewhere on the same page can verify a value read from the wrong cell | `reconcile.py:17-20` |
| Router rules were tuned on a 20-page sample and are not a validated classifier | `router.py:10-12` |
| Formula and scanned-page routes wait on the A4b Xiaomi benchmark | `router.py:22-25` |
| pdfplumber table-geometry check: extra declared, not wired | `sidecar/pyproject.toml:12` |
| Real embedder CPU throughput unverified (EVALS §5.5) | `embed.py:5-6` |
| NHAI letter format unverified: reference number, addressee and format line are placeholders | `ui/workbench/src/review/letter.ts:11-12` |
| Register lifecycle: only Draft is backed by data. No R1 exists ("Awaiting R1"). RFP penalty families not cited (owner decision open). Schedule B row citing bare "TCS-13" is flagged "Owner?" | `ui/workbench/src/review/register.ts:6-12` |
| Spec 13 Ask tests skipped as superseded by Spec 15 | `ui/workbench/tests/spec13.test.ts:13` |
| Inherited DSH static gates fail (40 of 67) and are informational | `plugins/dsh-dpr-extract/docs/CI-GATES.md:10-23` |
| `ops/reset-db.sh` works on one machine only | `ops/reset-db.sh:1-6` |
| BOQ tests do not run in CI (no `office` extra) | `sidecar/tests/test_boq.py:6`, `.github/workflows/hyperion-ci.yml:94-95` |

## 2. Things that look wrong or risky

| # | Issue | Evidence | Impact |
|---|---|---|---|
| R1 | **`dpr_validate` drops XDOC findings from live views.** It marks *every* live validation run of the project as superseded, then re-runs only `t2p` + `tcs`. TCS-C7, XDOC-01 and XDOC-02 are run only by the CLI `validate` | `tools.py:113-114` vs `cli.py:93-94` | After any re-run from the workbench, cross-document findings disappear until someone runs the CLI. The plugin's tool description also says "T2P and TCS" only (`plugin/src/index.ts:64`) |
| R2 | **BOQ results stand on one engine when engine 2 does not run.** Without `HYPERION_DSOFFICE_DIR`, or when the recalculation fails, checks keep engine 1's Passed/Failed and only `engine2.agree = null` is recorded | `tools.py:457-466` vs `boq.py:4-5` ("final only when both engines agree") | Checks look final when they are not |
| R3 | **Ask's number check is not wired.** `unsourcedNumbers()` (AC14.16) is imported only by a test. The Ask loop relies on prompt instructions and source ids, not on a numeric check of the final answer | `server/quoted-numbers.mjs:15-24`. Only `tests/spec14-ask.test.mjs` imports it | A model sentence can cite a valid source id and still carry a number the source does not contain |
| R4 | **The letter guard skips single-digit numbers** (`Number(n) > 9` filter) | `server/letter-llm.mjs:46` | A wrong count from 0 to 9 passes the "number in cited source" check |
| R5 | **Two remote-LLM rules.** The workbench needs `llm.allowRemote` **and** the env flag. The sidecar `dynreq._llm` needs only `SAARTHI_ALLOW_REMOTE_LLM=1` | `server/llm-providers.mjs:58`, `62-74` vs `dynreq.py:182-183` | Setting the dev env flag alone already lets the sidecar call a remote model |
| R6 | **T2P-12 writes nothing when inputs are missing** (there is no `else` branch). Every other clause rule records Inconclusive or Not evaluated | `t2p.py:134-142` | Coverage silently omits the rule |
| R7 | **Possible crashes on non-numeric facts.** `_n()` returns None for a missing `normalized_value`. `pct >= 5.0` (T2P-10), `running += _n(a)` (T2P-06), and the T2P-05/T2P-12 arithmetic do not guard None | `t2p.py:17-18`, `91-92`, `121-123`, `78-80`, `137-140` | One bad fact aborts `validate` with `TypeError`, and the transaction rolls back |
| R8 | **TCS lengths compared with 0.0 m tolerance** in `tcs.run`, while the validator default is 0.5 m and its card says nothing about tolerance | `tcs.py:28`, `validators.py:38` | Rounding in printed lengths produces Failed findings |
| R9 | **BOQ-L1 needs exact equality** of Σ lengths and design length (no tolerance) | `boq.py:204-205` | Sub-metre rounding fails a Critical check |
| R10 | **BOQ cached Excel errors other than `#REF!` become "Not evaluated"**, not Failed | `boq.py:30-38`, `264-265` | `#DIV/0!`, `#VALUE!` and `#N/A` can hide behind "lump sum or missing" |
| R11 | **BOQ results are outside Postgres** (JSON snapshots), so they are outside the lineage trigger, the append-only audit and the release gate | `boq.py:377-392` | Lineage guarantees do not cover cost checks |
| R12 | **The gate's edition-separation and hallucinated-clause checks are global, not per project** | `gate.py:50-53`, `61-62` | One project's gate can fail because of another project's data or rules |
| R13 | **The gate's leak scan checks paths only, not file contents**, and allows any `.md` under `docs/` or `reports/` | `gate.py:17-19`, `103-109` | Extracted NHAI text pasted into a Markdown report would pass |
| R14 | **`import-live` silently drops facts** on pages with no `page_classifications` row. Only `skipped_docs` is reported | `live_import.py:136-138` | Counts under-report what the GPU produced |
| R15 | **Page embeddings from the GPU (`page_vec`) are never imported** | `hyperion_gpu_pipeline.py:449-453` vs `live_import.py:164-190` | GPU time spent on page vectors is wasted |
| R16 | **The Colab notebooks' manifest says "Kaggle"** for the embedding model id even on Colab, and drops the "(weights from …)" path | notebook A cell 5, B cell 4 vs `hyperion_gpu_pipeline.py:501` | Provenance in `core.embedding_models.name` is misleading |
| R17 | **GPU pipeline dependencies are unpinned** (`docling`, `qwen-vl-utils`, `accelerate`, `transformers`) and installed at run time | `hyperion_gpu_pipeline.py:77` | Runs are not reproducible. The manifest records versions afterwards (`:503`) |
| R18 | **VLM targets: `if not key: continue` can never trigger** because `key` falls back to `f"r{n}"` | `hyperion_gpu_pipeline.py:387-389` (line 388) | Rows without a key value are stored with synthetic keys `r1, r2…` that can collide across reruns |
| R19 | **`dpr_boq_check` and `dpr_boq_cell` accept any existing file path** from tool args (not limited to `HYPERION_IMPORT_ROOT`, unlike the KB import) | `tools.py:451-455`, `514-518`, `47-51` | Only reachable through the bridge (`HYPERION_BOQ_WORKBOOK`) or a host that exposes these tools. Worth aligning with `_safe_pdf` |
| R20 | **Hard-coded box path defaults**: `/data/home/saarthi` for imports and uploads | `kb_import.py:31`, `server/upload.mjs:12-13` | A new machine silently writes under a path that may not exist |
| R21 | **`validation.report_snapshots` has no writer** | grep: only `0003_validation.sql:61-63` | Reports are not snapshotted with a payload hash as the schema intends |
| R22 | **README drift**: the plugin README gives the dense floor default as 0.75; the code default is 0.40 | `plugins/dsh-dpr-extract/README.md` (variables table) vs `embed.py:76` | Misconfiguration |
| R23 | **Sessions are in memory with no `Secure` cookie flag** | `server/auth.mjs:17-19`, `219` | Fine on loopback HTTP. Not suitable behind a TLS proxy without changes |
| R24 | **Gap from #26, closed in #29 at this SHA**: review history by `finding_id` is now project-checked | `tools.py:176-180` | (no longer open) |

## 3. Open items recorded outside code
From `docs/specs/` and the plugin docs (not re-verified against each acceptance criterion here):
* Spec 08: "none of W1 is in the 14 Dec demo slice" (`docs/specs/08-working-upgrade.md:51`).
* Spec 09 (identity, roles, settings) and ADR-002 are not signed per the owner's tracker. `docs/adr/` contains only `ADR-001-local-api-server.md`.
* A Plan & Profile ↔ Schedule B structure rule is proposed, not built. The importer records a single engine label for imported facts. TCS-C7 is sensitive to table header rows (`plugins/dsh-dpr-extract/docs/ARCHITECTURE.md`, §10).
