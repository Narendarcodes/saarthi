# 14. What changed since the 7 Dec submission

Comparison: `submission` @ `88c2297482` (7 Dec 2026, "Model Hub from run output; Ask panel mic and close (#16)") → `dev/p0` @ `bf1a2dec78`. GitHub compare reports **117 commits ahead, 0 behind**. The unified diff (`git diff 88c2297482..bf1a2dec78`) touches **216 files**: 157 added, 3 deleted, the rest modified.

## 1. Size of change by area (lines added / removed, from the diff)

| Area | Files | + | − |
|---|---|---|---|
| `ui/workbench/src` | 100 | 6 404 | 789 |
| `plugins/dsh-dpr-extract/sidecar` | 26 | 3 079 | 31 |
| `ui/workbench/tests` | 37 | 2 883 | 1 |
| `ui/workbench/server` | 22 | 1 842 | 82 |
| `docs/specs` | 14 | 622 | 0 |
| `plugins/dsh-dpr-extract/schemas` | 7 | 218 | 0 |
| `plugins/dsh-dpr-extract/preset` | 4 | 176 | 0 |
| `plugins/dsh-dpr-extract/plugin` | 3 | 41 | 4 |
| `docs/adr` | 1 | 27 | 0 |
| `AGENTS.md`, `ui/workbench/package.json` | 2 | 22 | 1 |

## 2. New capabilities

**Database (6 new migrations):** `0006_supersede_runs` (validation passes supersede earlier ones), `0007_ask_log`, `0008_project_setup`, `0009_kb_import`, `0010_jobs`, `0011_reviewer_id`. See section 03.

**Sidecar (9 new modules):**
* `project_setup.py`, `doc_classify.py`: Spec 03 new-project flow and document classification.
* `kb_import.py`: Spec 04 IRC/MoRTH import and expert rule review.
* `activity.py`: Spec 02 Ask log and activity.
* `project_facts.py`: project identity facts.
* `dynreq.py`: dynamic IRC requirements (LLM drafts, code verifies and evaluates).
* `boq.py`: Spec 14 BOQ cost check with two engines.
* `toolserver.py`: T8.3 long-lived tool server.
* `jobs.py`: T8.4 background jobs.

**Workbench server (19 new modules):** `main.mjs` (T8.2 standalone server), `projectPath.mjs` (T8.5 project-in-path), `toolWorker.mjs` (T8.3), `jobs.mjs` (T8.4), `llm-providers.mjs`, `settings.mjs`, `schema.mjs`, `credentials.mjs`, `models.mjs` (Model Hub and settings, T8.6 local-only LLM), `auth.mjs`, `atomicWrite.mjs` (accounts and sign-in, private files), `letter-llm.mjs` (Spec 06), `dsh-ask.mjs` (Ask on the DSH runtime), `boq.mjs`, `quoted-numbers.mjs` (Spec 14), `upload.mjs`, `asklog.mjs`, `setup.mjs`, `kb.mjs`.

**Agent preset:** `plugins/dsh-dpr-extract/preset/` (`saarthi.patch.yml`, `select-preset.ts`, skills `dpr-checks` and `boq-checks`).

**Specs and ADR:** `docs/specs/01`–`14` and `docs/adr/ADR-001-local-api-server.md` are all new since the submission.

## 3. Behaviour changes worth knowing
* Validation passes now **supersede** earlier passes instead of appending to them. Officer decisions carry over when the finding message is unchanged (`tools.py:101-122`, `0006`). See the XDOC caveat in section 12, R1.
* All project data routes are available under **`/api/dpr/p/:project/...`**. The old unscoped routes still work for one release with a `Deprecation` header (`server/projectPath.mjs:1-21`).
* **Remote LLMs are blocked by default** (T8.6). The submission build used the configured `HYPERION_LLM_*` model directly.
* **Sign-in and roles** exist (Admin and Reviewer). With no users file, the app behaves like the submission (single officer) (`server/auth.mjs:5`).
* Decisions record `reviewer_id` when sign-in is on (T8.7, #29).

## 4. Submission documentation (`docs/submission` @ `542ff0ad27`)
Compared with `submission`, `docs/submission` changes only `README.md`, `docs/FINDINGS.md`, `plugins/dsh-dpr-extract/docs/ARCHITECTURE.md` (revision 6), `NOTICE`, `LICENSE` and one line of `.github/workflows/hyperion-ci.yml`. `dev/p0` already carries ARCHITECTURE revision 6. What still holds and what does not:

| Submission doc statement | Status at `bf1a2dec78` |
|---|---|
| Migrate creates `0001`…`0005` | **Outdated**: there are 11 migrations (`0001`–`0011`) |
| Pipeline stages 1-11 (migrate → review) | Still accurate. The workbench now also adds setup import, jobs, KB import and BOQ |
| Plugin tools list | Accurate. BOQ tools have since been added (`plugin/src/index.ts:72-74`) |
| "The workbench Ask sidebar calls the same read-only `dpr_*` tools through a dev-server bridge" | Updated: a standalone server exists (`server/main.mjs`), and Ask can also run on the DSH runtime |
| Lineage contract enforced by the gate | Accurate, and also enforced by a DB trigger |
| 22 rule cards | Accurate (`schemas/rules/` has 22 files) |
| Evaluation figures (95.6%, 82.9%, 81.7%; first live run 92.9% / 87.5%) | Not recomputed here. They are documentation claims (**UNVERIFIED** from code) |
| "The importer records a single engine label for imported facts" | Still true (`live_import.py:139-157`) |
