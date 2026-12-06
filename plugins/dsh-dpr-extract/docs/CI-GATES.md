# Saarthi CI gates (recorded 4 Dec 2026)

Workflow: `.github/workflows/hyperion-ci.yml` (feat/dpr-extract, GitHub-hosted runners).

## Blocking
- python / Saarthi sidecar: pytest on Postgres 17 + pgvector (Phase A, router, DB end-to-end, dpr_* tools, release gate), then the DSH plugin -> sidecar CLI round trip.
- python / DSH SDK: pytest.
- node 24: `pnpm install --frozen-lockfile`, DSH plugin `tsc -b` + registration test (real `defineTool`), workbench typecheck + lineage tests + build.

## Informational (continue-on-error): `pnpm run check:ci:static`
Run 47296419449 on dfb51fa6: **27 passed, 40 failed**. The failures are inherited DSH gates
(doc graphs, Cordis/tool/config/persistence catalogs, translation pairing, i18n, README
standards, markdown links, plugin entry exports, module graph, tsconfig/package paths).
Evidence they predate Saarthi's code: several fail on `scripts/translation-pairing.ts` /
`translation-pairing-record.ts`, which are absent on `master`, `upgrade/dsh-v0.2.2-rc.5` and
`feat/dpr-extract` (GitHub contents API 404 on all three, 4 Dec 2026), i.e. removed with the
zh->en cleanup of the fork. Fixing 40 upstream documentation/catalog gates is out of hackathon
scope. Not verified: whether every one of the 40 also fails on `master` (the inherited ci.yml
is PR-only on Blacksmith runners and has never run there).

Re-tighten after the hackathon: make the passing 27 blocking individually, then repair the
translation-pairing scripts.

