# 11. Testing and CI

## 1. Test suites

| Suite | Location | Run | Needs |
|---|---|---|---|
| Sidecar pytest (22 files) | `plugins/dsh-dpr-extract/sidecar/tests/` | `cd plugins/dsh-dpr-extract/sidecar && python -m pytest -q` | synthetic fixtures. DB tests need `HYPERION_TEST_DSN` |
| Workbench Node tests (55 files listed) | `ui/workbench/tests/` | `cd ui/workbench && npm test` | some need `HYPERION_TEST_DSN` and `T85_SIDECAR_DIR` |
| Workbench typecheck and build | `ui/workbench` | `npm run typecheck && npm run build` | |
| Plugin registration | `plugins/dsh-dpr-extract/plugin/tests/register.test.ts` | `pnpm exec tsx --test ...` | pnpm workspace install |
| Plugin → sidecar round trip | `plugins/dsh-dpr-extract/plugin/tests/sidecar.test.ts` | `node --experimental-strip-types --test tests/sidecar.test.ts` | `HYPERION_TEST_TOOL_DSN`, migrated DB |
| Benchmark (not a test) | `sidecar/bench/run_benchmark.py`, `make_report.py` | see the plugin README | private NHAI kit |

Sidecar test files: `test_boq`, `test_db_e2e`, `test_doc_classify`, `test_dynreq`, `test_jobs`, `test_live_import`, `test_m1_textlayer`, `test_m2_router`, `test_m6_reconcile`, `test_m7_validators`, `test_page_labels`, `test_replay`, `test_review_history`, `test_spec02`, `test_spec02_db`, `test_spec03`, `test_spec04`, `test_toolserver`, `test_xdoc_rules`, plus `conftest.py`, `dbfixtures.py`, `fixtures.py` (from the tree at `bf1a2dec78`).

Operational notes from previous sessions (not visible in code, recorded in the owner's memory repo): `test_db_e2e` tests depend on order, so run the whole file rather than `-k`. A `node --test` that starts `createApi` hangs unless `stopWorkers()` runs in `finally` (`server/dpr-bridge.mjs:43-44` provides `stopWorkers`).

## 2. Known skips and why

| Test | Skip condition | Source |
|---|---|---|
| `test_db_e2e.py` (module) | `HYPERION_TEST_DSN` not set | `sidecar/tests/test_db_e2e.py:19` |
| `test_spec02_db.py`, `test_jobs.py`, `test_spec03.py` (modules) | no `HYPERION_TEST_DSN` | `test_spec02_db.py:15`, `test_jobs.py:9`, `test_spec03.py:7` |
| `test_spec04.py` ingest/rule review | no `HYPERION_TEST_DSN` | `test_spec04.py:61` |
| `test_replay.py` DB part | no DSN | `test_replay.py:89` |
| `test_live_import.py` | `pytest.skip` without DSN | `test_live_import.py:50` |
| `test_doc_classify.py` DB part | **`HYPERION_DSN`** (not `HYPERION_TEST_DSN`) not set | `test_doc_classify.py:37` |
| `test_boq.py` (module) | `pytest.importorskip("openpyxl")`. **CI installs only `.[test]`, so BOQ tests are skipped in CI** | `test_boq.py:6`, `hyperion-ci.yml:94-95` |
| Plugin `real sidecar round trip` | `HYPERION_TEST_TOOL_DSN` not set | `plugin/tests/sidecar.test.ts:23` |
| Workbench `AC8.5 two seeded projects` | needs `HYPERION_TEST_DSN` + `T85_SIDECAR_DIR` | `ui/workbench/tests/t85-project.test.mjs:50` |
| Workbench spec 13 AC13.2, AC13.5 (×2), AC13.6 | `SUPERSEDED`: "superseded by Spec 15 Gemini-style Ask (owner 13 Dec 2026: latest wins)" | `ui/workbench/tests/spec13.test.ts:13`, `65`, `109`, `132`, `165` |

## 3. CI (`.github/workflows/hyperion-ci.yml`, "Saarthi CI")

Triggers: push to `feat/dpr-extract` and `submission`, every `pull_request`, and `workflow_dispatch` (`hyperion-ci.yml:6-10`). **Push to `dev/p0` does not trigger it** (PRs into `dev/p0` do).

| Job | Blocking | Steps | Source |
|---|---|---|---|
| `node-static` (Node 24) | partly | `pnpm install --frozen-lockfile`. `check:ci:static` with `continue-on-error` (informational). Plugin `tsc -b` + registration test (blocking). Workbench `npm ci`, `typecheck`, `npm test`, `build` (blocking) | `hyperion-ci.yml:23-56` |
| `python-sdk` | yes | `uv run ... pytest` on the DSH Python SDK | `:58-69` |
| `hyperion-sidecar` (Python 3.11, `pgvector/pgvector:pg17` service) | yes | `pip install -e '.[test]'`, `pytest -q tests` with `HYPERION_TEST_DSN`, then `cli migrate` and the plugin round trip | `:71-107` |
| `all-green` | yes | fails if any needed job failed or was cancelled | `:109-117` |

Why the static gate is informational: run 47296419449 on `dfb51fa6` had 27 passed and 40 failed **inherited DSH** gates (doc graphs, catalogs, translation pairing, i18n, and others), which predate Saarthi (`plugins/dsh-dpr-extract/docs/CI-GATES.md:10-19`). The plan is to make the 27 passing gates blocking after the hackathon (`CI-GATES.md:21-23`).

## 4. What the gates check
* **CI** checks unit and integration behaviour on synthetic fixtures. It never touches NHAI data or the IRC PDF (`hyperion-ci.yml:1-3`).
* **The release gate** (`cli gate`) checks a real project's database. It is not part of CI (section 06).
* Gold-data checks (seeded fixtures 100% with 0 false positives, known issues 6/6) are covered by `test_db_e2e.py`, not the gate (`gate.py:88-89`).
* Other inherited workflows in `.github/workflows/` (for example `ci.yml`, `ci-master.yml`) are DSH workflows. They target Blacksmith runners and run only on pull requests (`hyperion-ci.yml:1-2`, `CI-GATES.md:18-19`). There is also a `.gitlab-ci.yml` for DSH releases (`.gitlab-ci.yml:18-20`). Neither runs Saarthi code (grep finds no Saarthi paths in them).
