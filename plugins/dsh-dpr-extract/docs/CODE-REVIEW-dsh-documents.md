# Code review: @yadsh/dsh-documents 0.9.3

Reviewed 2026-12-04 by Hark (agent) for Saarthi. Scope: the published npm tarball, not the git repo.

## Verdict
**Adopt as a limited dependency, not as the extractor.** Use it for artifact bundles (SHA-256 manifest),
deterministic document comparison and Markdown search text. Do **not** route DPR fact extraction through it:
it returns Markdown only (no token bboxes), it has no OCR of its own, and its backend registry is closed.
Install only after the 3 blockers below are resolved. Owner approval is still needed (STATUS rule).

## Identity
| Item | Value |
|---|---|
| Package | `@yadsh/dsh-documents` 0.9.3 (latest; plan referenced 0.9.0) |
| Published | 2026-11-17, maintainer `xarleyn` (single maintainer) |
| Source | github.com/xarleyn/dsh-plugins, `plugins/dsh-documents` |
| License | MIT |
| Tarball integrity | sha512 matches registry (`xNofkHvR…x/CQ==`), verified |
| Size | 105 JS files, ~17.9k lines compiled TypeScript (readable, with source maps) |
| Runtime deps | yaml, jszip 3.10.1, exceljs 4.4.0, csv-parse, csv-stringify, iconv-lite, `@yadsh/dsh-plugin-kit` 0.8.4, `@yadsh/dsh-plugin-log` 0.4.3 (pino) |
| Install scripts | none in the package or the two `@yadsh` deps |
| Node | >= 22 (Saarthi requires >= 24.9, OK) |

## Security findings
| Area | Finding | Risk |
|---|---|---|
| Child processes | One runner (`providers/process.js`): argv array only (no shell), env allow-list (PATH/HOME/locale/temp only, so API keys and proxies are withheld), stdout/stderr byte caps, timeout with kill escalation, abort kills the process tree | Low. Good pattern; we copy it for our sidecar runner |
| Network | Docling is called over HTTP at `config.docling.baseUrl` (default `http://docling:5001`) and receives the whole PDF. `document_from_url` fetches through the host web provider | **Medium for NHAI data.** Must pin Docling to localhost and disable `document_from_url` |
| eval / dynamic code | none (`eval`, `new Function`, `vm` not present) | None |
| Telemetry | none found; logging is local pino (`dsh-plugin-log`), reads `DSH_HOME`/log-level env only | Low |
| Paths | `security/paths.js` enforces containment (`assertInsideRoot`, `sanitizeFilename`), artifacts stay under the session scope | Low |
| Limits | default `maxInputBytes` 50 MB, `maxPages` 1,000 | Functional: the P&P PDF is 373 MB and is refused, so pre-split pages first |
| Supply chain | single maintainer, young package (0.x), pino transitive tree | Medium. Pin exact version + integrity in the lockfile; re-review on every bump |

## Functional findings
1. **Markdown only.** `PdfStructuredExtractor` asks the backend (Docling or MarkItDown) for Markdown and parses that.
   There are no bboxes, so it cannot drive the Review Desk highlight or M6 bbox matching.
2. **Closed provider registry.** `createProviders()` hard-codes Docling, MarkItDown, Pandoc and LibreOffice. The `seams`
   argument is a test seam, not a plugin API, so we cannot register our extractor without forking.
3. **Reusable exports** (worth using directly): `ArtifactStore`, `writeManifest`/`readManifest`, `sha256OfFile`,
   `compareDocuments` + `renderComparisonReport` (deterministic revision diff, rates PDF pairs `medium`/`low` trust),
   `sanitizeFilename`/`assertInsideRoot`, `DocumentError` codes.
4. **Fails loudly.** Errors are typed (`BACKEND_UNAVAILABLE`, size limits) instead of degrading, which fits our "no silent fallback" rule.

## Blockers before install
1. **Peer range does not accept Saarthi's host.** Range `>=0.1.7-rc.2 <0.3.0-0 || 0.2.1-rc.3 || 0.2.2-rc.3`.
   Saarthi is `0.2.2-rc.5`: semver says **not satisfied** (true only with includePrerelease).
   Fix: add `peerDependencyRules.allowedVersions` for the `@deepseek-ai/*` peers in `pnpm-workspace.yaml`,
   then run its vitest suite against rc.5 before relying on it.
2. **Network surface.** Configure `docling.baseUrl` to `http://127.0.0.1:5001` (or disable Docling), keep MarkItDown off,
   and do not register `document_from_url` in the Saarthi profile.
3. **Input size.** Raise `limits.maxInputBytes` or, preferably, feed it page-split PDFs produced by the sidecar.

## What we did not review
- The upstream git repo and its tests (we reviewed only the published build).
- `skills/*.md` content (contract-review, grounded-documents, spreadsheets). These are not used by Saarthi.
- Runtime behaviour inside DSH 0.2.2-rc.5 (not installed or run).
