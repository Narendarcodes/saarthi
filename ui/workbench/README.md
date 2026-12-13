# Saarthi workbench UI (slices 1-2)

Standalone React 19 + [Astryx](https://astryx.atmeta.com) (`@astryxdesign/core` + `@astryxdesign/theme-neutral`) app built with Vite + TypeScript.
Spec: `projects/hyperion/UI-PLAN.md` in the `Narendarcodes/memory` repo (approved 3 Dec 2026). This is build-order step 1 only.

## Why it lives in `ui/workbench/` (not `apps/`)

`apps/*` is a glob in `pnpm-workspace.yaml` and in the root `package.json` `workspaces`. An app there would join the
pnpm workspace and break `pnpm install --frozen-lockfile` (the root `pnpm-lock.yaml` would no longer match). `ui/*` is
not matched by any workspace glob, so this app changes no existing file. It is an isolated npm package with its own
`package-lock.json`. DSH `apps/web` stays on React 18; Astryx needs React 19.

## Run

Node >= 20.19 (tested on Node 22.23).

```bash
cd ui/workbench
npm ci            # uses this folder's package-lock.json; never touches the pnpm workspace
npm run dev       # http://127.0.0.1:5180
npm run build     # tsc --noEmit && vite build -> dist/
npm run preview   # http://127.0.0.1:5181
```

Astryx component docs: `npx @astryxdesign/cli component <Name>` (always the scoped name, never bare `npx astryx`).

## What slice 1 contains

- App shell (`AppShell` + `SideNav`) with the two-level nav from UI-PLAN: WORKSPACE (Projects, Knowledge Base, Model Hub,
  Settings) and PROJECT (Evaluation Centre, Corridor, Review Desk, Cross-doc Diff, Register, Audit trail), shown only when a
  project is open. Breadcrumb: Projects / project / DPR / screen. Hash routes (`#/projects`, `#/p/<id>/review-desk`).
- Persistent right **Ask Saarthi** sidebar (380 px) on every screen: context chip that follows the screen, empty state,
  `ChatComposer`, disabled voice button, footer "No source, no claim".
  **It is not connected and never calls a model or any network endpoint.** The local model (Ollama at 127.0.0.1:11434)
  is wired in build-order step 7. A submitted question is kept in memory and shown with an UNVERIFIED chip.
  The browser's Web Speech API is deliberately not used for voice (it can send audio off-device).
- Evidence components (`src/evidence/EvidenceChip.tsx`): `EvidenceChip` (doc · page · table/cell), `UnverifiedChip`,
  `EvidenceChips` (no sources => UNVERIFIED), `SampleLabel`.
- Projects home with KPI tiles and a projects table. **All rows are placeholders labelled "Sample / UNVERIFIED"**
  (`src/sample.ts`); no real NHAI data is in this repo.
- Other nav targets are stub screens.
- Light / dark / system theme via Astryx `Theme mode`, saved in localStorage.
- NHAI branding is text only; no logo file (logo permission not confirmed).

## Slice 2: Review Desk skeleton

`#/p/<id>/review-desk`: checklist + document list | source page placeholder with highlighted cited rows |
observation card (severity, "machine-generated · pending review", claim, evidence chips, rule, confidence,
Accept A / Modify M / Reject R with keyboard shortcuts, officer note) + evidence trail
(Extracted → Extracted → Rule → Result → Officer). **Static Sample / UNVERIFIED placeholder data; the decision is
component state only and is not saved.** No pdf.js yet.

## Ask sidebar -> local dpr_* tools (4 Dec 2026)

No model. Start the dev server with the local sidecar:

```
HYPERION_SIDECAR_DIR=<repo>/plugins/dsh-dpr-extract/sidecar HYPERION_DSN=<local dsn> \
HYPERION_PROJECT=NH753B HYPERION_STD_EDITION=IRC:37-2018 npm run dev
```

`server/dpr-bridge.mjs` (dev server only, loopback callers only, off without `HYPERION_SIDECAR_DIR`)
exposes `dpr_findings`, `dpr_standards_search`, `dpr_evidence_search`, `dpr_facts`. Write tools
(`dpr_review`, ingest, validate) are refused. Searches still add a retrieval audit row. `src/ask/toolAnswer.ts`
routes a question deterministically (clause/IRC -> standards; findings/decision -> findings; else
evidence search). It maps the result to registered answer parts with sources. Unsourced parts render
UNVERIFIED. Verified: tsc, build, `tests/ask.test.ts`, bridge round trip on an empty migrated DB.
Unverified: real NH-753B data, real browser.

### W4 Finding and officer decision (6 Dec 2026)

Opening an engine finding from the Evaluation Centre shows `src/screens/FindingDecision.tsx`: plain-words
title, two source pages side by side (`src/evidence/SourcePane.tsx`, stored bbox outlined), the value table
(sibling findings of the same rule on the same pages, numbers in mono), four decisions (Accept as observation,
Not applicable, Disagree (AI wrong), Needs site verification; a note is required for N/A and Disagree), the
editable observation wording, and the audit trail (extracted -> rule -> result -> officer, each with user,
time, rule version, revision). Decisions are written ONLY through `GET|POST /api/dpr/review`
(`server/review.mjs`) to the sidecar's `dpr_review` (append-only `validation.review_decisions`); the history
comes from the read-only `dpr_review_history` tool. Accept locks the item; unlocking is a logged `comment`
with a required reason. The officer name is `HYPERION_REVIEWER` on the bridge (default `officer`), never
taken from the page. No localStorage: without the bridge/sidecar the screen says "Sidecar offline" and
saves nothing. The Ask sidebar's `/tool` stays read-only.


### Optional LLM (A14)

Off by default (CI and plain `npm run dev` stay model-free on the deterministic router). Set all of:

    HYPERION_LLM_BASE_URL=https://api.mistral.ai/v1   # any OpenAI-compatible endpoint, e.g. http://127.0.0.1:11434/v1 (Ollama)
    HYPERION_LLM_MODEL=mistral-small-latest
    HYPERION_LLM_API_KEY=...                          # defaults to "injected" when auth is added on the wire

The model chooses read-only `dpr_*` tool calls (`server/llm-ask.mjs`), run through this bridge with project and
edition forced from env. It must cite source ids minted from tool results; a sentence without one renders UNVERIFIED.
A model outside this network (for example Mistral's hosted API) runs only when both opt-ins are on: the Admin
setting "Allow models outside this network" (`llm.allowRemote` in the settings file, `HYPERION_SETTINGS_FILE`, default
`~/.saarthi-settings.json`) and `SAARTHI_ALLOW_REMOTE_LLM=1` in the server environment. The Python sidecar applies the
same two-part rule when it drafts IRC requirements. Ask runs through the DSH `saarthi` preset when `SAARTHI_DSH_ROOT`
points at a checkout with `node_modules` installed (else the direct `llm-ask.mjs` loop). Every answer line is checked
against the tool results: a number the tools never returned marks the line Unverified ("Number not in the tool data").
Keep the key outside the repo (the dev box loads it from a chmod 600 env file); never commit it.

Behind an HTTP proxy, Node's fetch needs `NODE_USE_ENV_PROXY=1`. The dev log prints `[ask-llm] model chose tool ...`.

## Not done yet (next steps per UI-PLAN build order)

2 Review Desk on real data (pdf.js page, engine findings, persisted decisions), 3 Evaluation Centre, 4 Register + export, 5 Projects from the engine, 6 Corridor, 7 Ask answers on the
local model, 8 Knowledge Base / Model Hub / Settings. No tests yet. Production bundle is ~1.1 MB JS (no code splitting yet).

## Saarthi mascot and welcome hero

- `src/ask/Saarthi.tsx`: the Ask assistant, an animated kilometre-stone mascot drawn as inline SVG + CSS (no images, gradients or emoji). States: `idle` (bob, breathing, blink, eyes follow the pointer), `thinking` (speech bubble with animated dots) and `replying` (one wave and a hop). `ThinkingDots` is the inline indicator used in the step trace.
- `src/welcome/HighwayScene.tsx`: Projects hero, a side-view container truck with parallax scenery, turning wheels and a decorative chainage readout (not data).
- Both honour `prefers-reduced-motion` (every animation paused; pointer tracking off).
