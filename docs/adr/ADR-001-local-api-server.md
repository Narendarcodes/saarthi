# ADR-001 — Local API server and long-lived worker

Status: PROPOSED (11 Dec 2026), needs owner sign-off. Spec: 08-working-upgrade.md.

## Context
The workbench API lives only in the Vite dev server (`configureServer`), so a production build has no backend. Each read spawns Python and a new DB connection (~250 ms measured). One project per process via env. Local-only LLM is not enforced.

## Decision
1. One handler, `createApi()`, mounted by both the Vite dev plugin and a new plain Node `http` server (`server/main.mjs`) that also serves `dist/`. No new web framework.
2. One long-lived Python worker speaking JSON lines over stdio, with a DB pool; `execFile` stays as a fallback switch.
3. Long work runs as jobs in a `core.jobs` table with progress and cancel.
4. Project id in the URL path.
5. Remote LLM endpoints refused in code unless an admin setting and a host env flag are both on.

## Options considered
- **Keep Vite dev server in production**: zero work, but dev server is not meant to serve users, no static build, HMR surface exposed. Rejected.
- **Express/Fastify server**: familiar, but a new dependency (C3 licence + supply chain) for ~15 routes. Rejected for now.
- **Python serves the API (FastAPI)**: removes Node hop, but rewrites auth, settings, credentials and LLM code already tested in Node. Rejected before 14 Dec; revisit after W2.
- **HTTP worker instead of stdio**: easier to scale, but opens a port. Stdio keeps it private to the Node process. Chosen stdio.
- **Redis/queue library for jobs**: extra service. Postgres table is enough at this scale.

## Consequences
- Same route code in dev and prod, so existing tests cover both.
- Worker crash must be handled (restart with backoff).
- Migration 0010 adds `core.jobs`.
- `wbproxy.mjs` retired; LAN exposure becomes an explicit setting.
- Security review required: new listening socket, static file serving, job cancel.
