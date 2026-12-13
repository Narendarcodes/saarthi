# 08. Workbench app: routes, API, sidecar, plugin, auth, decisions, exports

Code: `ui/workbench/` (front end in `src/`, server in `server/`), `plugins/dsh-dpr-extract/plugin/`.

## 1. Front-end routes (hash routing)

The app routes by URL hash. Any non-asset path serves the app shell (`server/main.mjs:44-47`). The project is read from `#/p/:project/...` (`src/data/api.ts`, introduced in T8.5).

| Workspace screen | id | In nav | Source |
|---|---|---|---|
| Projects | `projects` | yes | `src/routes.ts:10-17` |
| Knowledge Base | `knowledge-base` | yes | |
| Models | `model-hub` | no | |
| Settings | `settings` | no | |
| Help | `help` | yes | |
| New project | `new-project` | no | |

| Project screen | id | In nav | Notes |
|---|---|---|---|
| Overview | `home` | yes | `src/routes.ts:19-31` |
| Documents | `documents` | yes | |
| Evaluation Centre | `evaluation-centre` | yes | tabs: By check, By document, By chainage (`src/routes.ts:37-41`) |
| (Corridor) | `corridor` | no | opens the By-chainage tab |
| IRC checks | `irc-checks` | yes | dynamic requirements |
| Review Desk | `review-desk` | no | opens the Evaluation Centre |
| Report | `report` | yes | Register + Observation letter as two tabs (owner, 10 Dec 03:03) |
| (Register / Letter) | `register`, `letter` | no | old links still resolve |
| Run history | `review-run` | yes | |

## 2. Server and `createApi()`

* **Standalone server:** `node server/main.mjs` (`npm run serve`). It serves `dist/` (immutable cache for `/assets/`, `no-cache` otherwise, `x-content-type-options: nosniff`), blocks path traversal, answers 405 for non-GET static requests, and mounts `/api/dpr` (`server/main.mjs:1-58`). Defaults are `127.0.0.1:5180`, overridable with `SAARTHI_HOST` and `SAARTHI_PORT` (`main.mjs:52-53`).
* **Dev server:** the Vite plugin mounts `createApi()` on `/api/dpr` (`server/dpr-bridge.mjs:475`). The README gives `npm run dev` → `http://127.0.0.1:5180` and `npm run preview` → `:5181` (`ui/workbench/README.md:18-22`).
* **Request guards**, in order (`dpr-bridge.mjs:196-219`):
  1. Scoped path `/p/:project/<route>`, where the project matches `[A-Za-z0-9][A-Za-z0-9_.-]{0,59}` (`server/projectPath.mjs:3`). Job URLs are handled separately (`server/jobs.mjs:9-10`).
  2. Loopback socket only (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`) (`dpr-bridge.mjs:28`).
  3. `hostAllowed(Host)`: localhost, 127.0.0.1, [::1], the `SAARTHI_HOST` bind address (unless 0.0.0.0 or ::), and `SAARTHI_ALLOWED_HOSTS` (`dpr-bridge.mjs:161-170`).
  4. `HYPERION_SIDECAR_DIR` set, else 404 "bridge disabled" (`dpr-bridge.mjs:204`, `216`).
  5. Auth `gate()` (section 4). For scoped paths it runs **before** the project check, so signed-out callers cannot probe project names (`dpr-bridge.mjs:205-206`).
  6. Project must exist per `dpr_setup_projects`: 404 if unknown, 502 if the sidecar is down (`dpr-bridge.mjs:207-209`).
  7. Non-GET requests need `x-saarthi-client: workbench`, and `Origin`, when sent, must match `Host` or `x-forwarded-host` (CSRF stop-gap) (`dpr-bridge.mjs:172-178`, `219`).
* Request body limits: 8 192 bytes by default (`readBody`), 65 536 for `/ask`, 80 MB for `/upload` (`dpr-bridge.mjs:223`, `364`, `server/upload.mjs:9`).

### 2.1 API routes (after `/api/dpr`, usually behind `/p/:project`)

| Method and path | Handler / tool | Notes | Source |
|---|---|---|---|
| GET `/auth/me` | session | always open | `dpr-bridge.mjs:224` |
| POST `/auth/login`, `/auth/logout` | `auth.login/logout` | identifier = username or email | `dpr-bridge.mjs:225-234` |
| GET `/account`; POST `/account/profile`, `/account/password` | `auth` | needs sign-in on and a session | `dpr-bridge.mjs:238-252` |
| GET `/accounts`; POST `/accounts`, `/accounts/:u/(role\|disable\|reset-password\|unlock)` | `auth` | Admin-only. With sign-in off, the only write is adding the first account | `dpr-bridge.mjs:254-277` |
| GET `/settings`; POST `/settings/mutate` | `settings.mjs` | role-aware | `dpr-bridge.mjs:278-286` |
| GET `/models/detect` | `models.detect` | | `dpr-bridge.mjs:288` |
| GET `/llm/providers`; POST `/llm/discover`, `/credentials/set`, `/credentials/unset` | `llm-providers.mjs`, `credentials.mjs` | Admin-only (reads included) | `dpr-bridge.mjs:289-297`, `auth.mjs:229-237` |
| GET `/health` | | project, edition, Ask tools, llm model, whether it is local, ok state, runtime (`dsh:saarthi` or `direct`), upload, review, reviewer, auth, embed model | `dpr-bridge.mjs:299-304` |
| GET `/doc/<revision id>` | `cli doc-path` → `tools.document_path` | registered paths only; a scoped path must own the document; standard editions are shared | `dpr-bridge.mjs:305`, `tools.py:566-585` |
| GET `/snapshot` | `__export_workbench` (heavy lane) | | `dpr-bridge.mjs:307-311` |
| GET `/catalog` | `dpr_catalog` | | `dpr-bridge.mjs:309` |
| GET `/project-facts`, `/activity` | `dpr_facts {prefix:'project.'}`, `dpr_activity` | | `dpr-bridge.mjs:313-317` |
| GET `/boq`; POST `/boq-run`; GET `/boq-cell[.png]?ref=` | `boq.mjs` → `dpr_boq_*` | | `dpr-bridge.mjs:318-320`, `server/boq.mjs:1-10` |
| POST `/ask-log` | `dpr_ask_log` | | `dpr-bridge.mjs:322` |
| POST `/letter-draft` | `letter-llm.draftLetter` | | `dpr-bridge.mjs:337` |
| POST `/ask` | DSH or direct loop | section 07 | `dpr-bridge.mjs:360-384` |
| GET, POST `/requirements` | `dpr_requirement_decisions`, `dpr_requirement_review` | | `dpr-bridge.mjs:385-397` |
| GET, POST `/kb` | `kb.mjs` | Admin for POST | `dpr-bridge.mjs:399-405` |
| POST `/p/:project/jobs`; GET `/p/:project/jobs/:id`; POST `.../:id/cancel` | `jobs.mjs` → `dpr_job_*`, runner `python -m hyperion_extract.jobs <id>` | 202 on create (409 if one is running), 404 for another project's job | `server/jobs.mjs:1-15`, `dpr-bridge.mjs:408-418` |
| GET `/setup`, `/setup/docs?project=`; POST `/setup {create\|import\|doc-type}` | `setup.mjs` → `dpr_setup_*` | the body is re-scoped to the path project | `server/setup.mjs:1-6`, `dpr-bridge.mjs:420-429` |
| GET `/review?project=\|finding_id=`; POST `/review` | `review.mjs` → `dpr_review_history`, `dpr_review` | the only finding write path | `dpr-bridge.mjs:431-442`, `server/review.mjs:1-12` |
| POST `/upload`; GET `/upload/status?id=` | `upload.mjs` | save PDF → `dpr_setup_import` → background `dpr_ingest` | `server/upload.mjs:1-5`, `dpr-bridge.mjs:444-456` |
| POST `/tool {name,args}` | any of `ASK_TOOLS` | read-only tools only | `dpr-bridge.mjs:458-466` |

## 3. Sidecar interfaces

* **CLI** (`python -m hyperion_extract.cli`): `migrate`, `register`, `ingest-standard`, `load-rules`, `validate`, `search`, `lineage`, `tool`, `doc-path`, `export-workbench`, `embed-backfill`, `replay`, `import-live`, `relabel`, `gate` (`sidecar/hyperion_extract/cli.py:15-34`). `tool` prints `{"ok", "tool", "result"}` or `{"ok": false, "error"}` and exits 2 on error (`cli.py:36-46`).
* **Tool server** (`python -m hyperion_extract.toolserver`): prints `{"id":0,"ok":true,"ready":true}`, then one reply per request line. It holds one connection and reconnects if it closes. `__export_workbench` is internal (`toolserver.py:17-55`). The Node client restarts a dead or stuck process with a 1/2/5/10 s backoff and fails pending calls at once (`server/toolWorker.mjs:1-12`).
* **Tool catalogue:** 33 tools in `TOOLS`, of which 19 commit (`WRITES`, which includes the two searches because they log a retrieval run) (`tools.py:537-545`). Timeouts: `dpr_catalog`, `dpr_facts` and `dpr_findings` 30 s; `dpr_ask_log` 15 s; searches 60 s; snapshot 180 s; everything else 120 s (`dpr-bridge.mjs:34-40`).
* **Jobs** (`hyperion_extract/jobs.py`): kind `setup_import`. Progress is written on a separate autocommit connection and the work commits once per document. A cancel flag (polled between documents) or SIGTERM rolls back the document in flight. A job with no heartbeat for 10 minutes is treated as abandoned (`jobs.py:1-21`, `0010_jobs.sql:1-3`).

## 4. Auth and accounts (`server/auth.mjs`)

* Users live in `HYPERION_USERS_FILE` (default `~/.saarthi-users.json`), outside the repo, with **scrypt** hashes (16-byte salt, 64-byte key). Verification uses `timingSafeEqual` and costs the same for unknown users (`auth.mjs:1-4`, `21`, `36-44`).
* **Sign-in is off** when the users file is missing or empty (single-officer dev mode) (`auth.mjs:5`, `33`).
* Roles: `admin`, `reviewer` (`auth.mjs:15`). `roleFor()`: non-GET `/kb` and `/models*`, all `/llm/*` and `/credentials/*`, and all `/accounts*` are Admin-only (`auth.mjs:229-237`). `gate()` lets `/health` and `/auth/*` through, then requires a session when sign-in is on (`auth.mjs:240-249`).
* Sessions are in memory. The cookie is `saarthi_session`, `HttpOnly; SameSite=Strict; Path=/; Max-Age=43200` (12 h) (`auth.mjs:16-19`, `218-219`). The cookie has no `Secure` flag (consistent with a loopback HTTP deployment).
* Lockout: 5 failures → 5 minutes (`auth.mjs:107-108`, `210`).
* Usernames match `^[a-z0-9][a-z0-9._-]{2,31}$` (case-insensitive). Passwords must be 10-256 characters (`auth.mjs:46-54`).
* CLI: `SAARTHI_NEW_PASSWORD=... node server/auth.mjs add --username u --email e --name "Name" --role admin|reviewer`, or the password on stdin. It is never echoed (`auth.mjs:251-271`).

## 5. Reviewer decisions and audit trail

* UI decisions map onto sidecar actions (`server/review.mjs:5-21`):

| UI decision | `dpr_review` action | Note required | Effect |
|---|---|---|---|
| `accept_observation` | `accept` | no | `review_status = accepted`, locks in the UI |
| `not_applicable` | `reject` | yes | |
| `disagree` | `reject` | yes | feeds rule tuning |
| `needs_site_verification` | `comment` | no | status unchanged |
| `unlock` | `comment` | yes | logged so an unlock is never silent |

* `corrected_value` stores `{decision, observation, rule_version, revision_sha256, ui}`. The reviewer and time come from the row (`review.mjs:10-12`).
* **Who is recorded:** `actorFrom(headers)`. With sign-in on, it is the session's display name plus `reviewer_id` = username. With sign-in off, it is `HYPERION_REVIEWER` or "Unidentified", and the id is NULL. The page never sets either (`dpr-bridge.mjs:179-185`, `0011_reviewer_id.sql:1-3`).
* **Project scoping (#29):** under `/p/:project`, history by `finding_id` also sends `project` (another project's finding reads empty). `dpr_review` refuses a finding outside the path project (`server/projectPath.mjs`, `tools.py:176-180`).
* **Append-only:** triggers and the revoked UPDATE grant (section 03). Officer decisions survive re-validation when the finding's `(rule_id, rule_version, message)` is unchanged (`tools.py:108-118`).
* Other writes to the log: Ask log (`ask`), document type changes (`document`), rule Confirm/Reject (`rule`), manual facts (`fact`) (`0007`, `0008`, `kb_import.py:154-177`, `facts.py:35-44`).

## 6. Register and letter export

* **Observation register (W5)**: rows come from Failed and Needs-review checks (the LCV + Bus VDF swap is merged into one row). It shows primary and secondary evidence pages and an IRC-based proposed severity. Only the `Draft` lifecycle is backed by data. "Awaiting R1" is shown because no R1 exists (`src/review/register.ts:1-12`). Export is a hand-built **Excel `.xlsx`** (OOXML zip written in TS) named `saarthi-register-<project>-<stage>-<stamp>.xlsx` (`src/register/xlsx.ts:74-84`, `src/screens/RegisterW5.tsx:97-98`).
* **Observation letter (W6 / Spec 06)**: a document model built from stored findings and confirmed IRC requirement results. The scope is `accepted` or `open`, grouped by document with the worst severity first (`src/review/letterDoc.ts:1-12`). The NHAI letter format is **UNVERIFIED** in the code itself: reference number, addressee and format line are labelled placeholders (`src/review/letter.ts:11-12`). Export is **Word `.docx`** (`src/register/docx.ts:28-35`, `src/screens/LetterW6.tsx:116-117`). There is **no PDF export** of the letter or register in `src/` at `bf1a2dec78`: a search for PDF writers finds only the `.docx`/`.xlsx` writers (**UNVERIFIED** that no PDF path exists elsewhere, for example via browser print CSS).

## 7. DSH plugin (`plugins/dsh-dpr-extract/plugin`)
Registers tool specs with `defineTool`, each marked read-only or not: `dpr_register`, `dpr_ingest`, `std_ingest`, `dpr_facts`, `dpr_evidence_search`, `dpr_standards_search`, `dpr_applicability`, `dpr_validate`, `dpr_findings`, `dpr_review`, `dpr_extract_status`, `dpr_boq_findings`, `dpr_boq_items` (`plugin/src/index.ts:51-89`). `prune()` drops `omitKeys` and null values from what the model reads, while lineage stays with the host (`plugin/src/index.ts:39-49`). The host harness `plugin/scripts/llm-host-harness.ts` runs one prompt through an OpenAI-compatible tool loop and logs each call to JSONL (`plugins/dsh-dpr-extract/README.md`, host harness section).
