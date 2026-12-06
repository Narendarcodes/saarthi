# dsh-dpr-extract (DSH plugin)

Registers the `dpr_*` tools (ARCHITECTURE rev 5 §9.4). Each tool runs
`python -m hyperion_extract.cli tool <name> '<json>'` in the local sidecar via `execFile`
(no shell). The sidecar refuses a non-local database. Deterministic Python stays authoritative.

Status (4 Dec 2026, ~14:45 IST): in the pnpm workspace (`pnpm-workspace.yaml`, lockfile refreshed
with pnpm 11.28.5 / Node 24.23). **Verified**: `tsc -b` clean against rc.5 `dsh-tools`/`cordis`/
`schemastery` (strict, exactOptionalPropertyTypes); `tests/register.test.ts` registers all 11 tools
through the real `defineTool` and checks compiled schemas (CI blocking step). **Unverified**: loading
inside a running DSH host (`dsh` app config with `{ sidecarDir, dsn }`), the Ask sidebar, and any run
on real NH-753B data.
