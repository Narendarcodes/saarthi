# Spec 08 — Working upgrade: API server, worker, projects, local-only LLM (W1)

Tier **C3** (new server surface, LLM/tool surface, CI). Needs this spec, ADR-001 and owner sign-off before any code.
Status: DRAFT 11 Dec 2026, research only. Base: dev/p0 `9abbfeab4b`.

## Why: what the code does today (measured 11 Dec 2026)
| # | Finding | Evidence |
|---|---|---|
| F1 | The whole API (`/api/dpr/*`: auth, settings, models, ask, review, kb, setup, doc) exists **only inside the Vite dev server**. `vite build` output has no backend; `vite preview` serves no API. A deployed Saarthi is the dev server. | `vite.config.ts` plugins `dprBridge()`; `dpr-bridge.mjs:104` uses `configureServer` only |
| F2 | The API is off unless `HYPERION_SIDECAR_DIR` is set and answers loopback only; the LAN share is a hand-run proxy outside the repo (`wbproxy.mjs`, 0.0.0.0:8080 → 5199). | `dpr-bridge.mjs:108`, `/data/home/saarthi/wbproxy.mjs` |
| F3 | Every read spawns a new Python process (`python -m hyperion_extract.cli tool …`) that opens a new Postgres connection. Measured ~240–270 ms per call for `catalog`, `snapshot`, `project-facts`, `activity` (3 runs each); `/health` <6 ms warm. Timeouts 30–120 s; no progress, no cancel. | `dpr-bridge.mjs:24-50`, `db.py:15` |
| F4 | One project per server process: `HYPERION_PROJECT` env var. Two projects cannot be open at once. | `dpr-bridge.mjs` lines 151-156, 215 |
| F5 | "Local-only LLM" is a label, not a rule: `isLocal()` only tags providers; `llmFor()` returns any `baseUrl`; missing key becomes `'injected'`. | `llm-providers.mjs:44,55` |
| F6 | Reviewer identity for writes comes from `HYPERION_REVIEWER` env, not the signed-in user. | `dpr-bridge.mjs:98` |

## Scope
In: a standalone local API server, a long-lived Python worker with a job queue, project in the URL, local-only LLM enforced in code.
Out (other specs): users/roles in DB (W2, spec 09), extraction changes (W4), retrieval (W5), assistant tools (A4).

## Design (proposed; ADR-001 records the choice)
1. **`server/main.mjs`**: Node `http` server on `127.0.0.1:5180` by default (`SAARTHI_HOST` opt-in for LAN). Serves `dist/` statically and mounts the **same handler** the dev plugin uses today (move the body of `configureServer` into `createApi(opts)`; the Vite plugin becomes a 5-line wrapper). One code path, two entry points. No Express (no new dependency).
2. **Worker**: `python -m hyperion_extract.worker` reads JSON-lines requests on stdin and answers on stdout, holding one Postgres connection pool and the loaded models. Node keeps one worker (restart on crash, backoff 1/2/5/10 s). Same envelope as today `{ok, tool, …}`, so `runTool()` keeps its signature. Fallback to `execFile` when `SAARTHI_WORKER=0`.
3. **Jobs** for anything >2 s (setup/ingest, KB import, embed-backfill, export, gate): `core.jobs` table (id, project_id, kind, state queued|running|done|failed|cancelled, progress 0–100, message, created_by, started/finished_at, result json). `POST /api/dpr/p/:project/jobs`, `GET …/jobs/:id`, `POST …/jobs/:id/cancel`. UI polls every 1 s while a job runs. One running job per project per kind.
4. **Project in the path**: `/api/dpr/p/:project/<route>`; old routes keep working for one release by reading `HYPERION_PROJECT`, with a `Deprecation` header. The project id is validated against the registry; unknown → 404.
5. **Local-only LLM**: `llmFor()` throws `REMOTE_LLM_BLOCKED` when `baseUrl` is not loopback/LAN-private, unless the admin setting `llm.allowRemote` is true **and** the env `SAARTHI_ALLOW_REMOTE_LLM=1` is set (two keys, so a UI click alone cannot send DPR text out). No `'injected'` fallback: a provider that needs a key and has none is "not configured". Existing OpenAI-compatible and Claude key config is not changed, only gated.
6. **Writes carry the session user**, not `HYPERION_REVIEWER` (env kept as the no-auth fallback).

## Acceptance criteria
- **AC8.1** `npm run build && node server/main.mjs` serves the app and every `/api/dpr/*` route with no Vite process; the existing contract tests pass against both the dev plugin and the server.
- **AC8.2** With the worker on, p95 of `catalog`, `snapshot`, `project-facts` over 50 calls is ≤ 60 ms (today ~250 ms); numbers before and after recorded in the PR.
- **AC8.3** Killing the worker mid-request returns a 502 envelope within 2 s and the next request succeeds (auto-restart).
- **AC8.4** A setup job reports progress, survives a page reload, and `cancel` stops it within 5 s leaving no half-registered revision.
- **AC8.5** Two projects open in two tabs show their own data; a request for project A never reads project B (test with two seeded projects).
- **AC8.6** A provider with `baseUrl` `https://api.mistral.ai` is refused by `llmFor()` with `REMOTE_LLM_BLOCKED` unless both opt-ins are set; test covers all four combinations. No code path returns `apiKey: 'injected'`.
- **AC8.7** Review decisions record the signed-in user's id when auth is on.
- **AC8.8** Default bind is loopback; LAN bind needs `SAARTHI_HOST`; `wbproxy.mjs` is no longer needed.
- **AC8.9** Gates: typecheck, workbench tests, sidecar tests, new `server.test.mjs` and `worker` pytest; independent review; security review (new network surface).

## Tickets (each ≤150 lines + tests where possible)
- T8.1 Extract `createApi()` from the plugin; no behaviour change (C1).
- T8.2 `server/main.mjs` static + API (C3).
- T8.3 Python worker + Node client + restart (C3).
- T8.4 `core.jobs` migration 0010 + job routes + UI progress (C3, schema).
- T8.5 Project-in-path routing + deprecation shim (C3).
- T8.6 Local-only LLM enforcement (C3, LLM surface).
- T8.7 Session user on writes (C3, auth).

## Risks and open points
- Worker memory with embedding model loaded: measure RSS; cap at 1 worker until measured.
- psycopg is LGPL-3.0: fine as a dynamic Python dependency; no change.
- Deadline: none of W1 is in the 14 Dec demo slice. Suggest T8.1 only (no behaviour change) if time allows; the rest after the deadline.
- Owner decides: two-key remote-LLM rule vs never-remote; default port; whether LAN sharing is wanted at all.
