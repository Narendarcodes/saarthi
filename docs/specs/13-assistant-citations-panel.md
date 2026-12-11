# Spec 13 — Assistant: inline citations and panel shell on replay data (A1 + A2, demo slice)

Tier **C2** as scoped here (UI only: renderer and panel; no prompt, no tool, no model, no server change). If any ticket touches the LLM path (`streamAsk`, `llm-ask`, tool list, prompts), it becomes **C3** and needs ADR-003 and sign-off first; that part is not in this spec.
Status: DRAFT 12 Dec 2026. Base: dev/p0 `9abbfeab4b`. Kernel v0.2 @ae2b010. Packs: frontend, UI/UX, testing; security pack for the storage choice below.
Sources: memory `projects/saarthi/research/2026-12-11-enterprise/ASSISTANT-SIDEBAR-PLAN.md` §3–§5 and IMPLEMENTATION-PLAN A1, A2 (demo slice, §4).

## "On replay" means
Answers in the demo come from the deterministic tool path that already exists: `ask/toolAnswer.ts` (`dpr_findings`, `dpr_standards_search`, `dpr_evidence_search`) over the replay project's exported snapshot. Every value already carries its source page. No model writes the numbers, nothing leaves the machine, and the local-only LLM config is untouched.

## Today (read on dev/p0 `9abbfeab4b`, 12 Dec)
- `AskSidebar.tsx` (373 lines) is a right panel. It is resizable 320–720 px (default 380) with the width remembered (spec 01 AC1.6, `askPanel.ts`), its open/closed state is remembered, and below 1024 px it starts closed and opens as a full-height sheet (AC1.7). AC1.8 hides it on Model Hub. Since t11, however, `#/model-hub` opens the Settings overlay and `App.tsx` swaps `route` for the last screen, so the `askAllowed` check may never see `model-hub`. This was read in the code, not run.
- Answers render through `answerRegistry.tsx`. Sources show as **chips** (`EvidenceChip(s)`), and a part without sources renders inside an UNVERIFIED block that is never counted or exported.
- No thread list, no ⋮ menu, no new-chat control, no stop button, and no screen-aware empty state.

## A1 — Citation contract and renderer
1. **Contract** (`ask/citations.ts`, pure). An answer is `segments: {text, citation_ids[]}[]` plus `citations: {id, kind: doc|standard|check|observation, title, locator: {doc_id, page, bbox?, cell?, chainage?}, quote, revision_id}[]`. An adapter turns today's tool-answer parts into this shape without changing `toolAnswer.ts` output.
2. **Inline marker**: muted text after the sentence it supports, never a chip. No background, no border, 12 px, `--sa-muted` (6.4:1 light, 7.1:1 dark per spec 07). Label is the short source (`Main Report R1 p. 154`, `IRC:37-2018 cl. 6.2`); when there are several sources, the first one plus "+ N".
3. **Popover** on hover, focus or tap: per source, kind, title, locator, quote (2 lines max), and **Open**. Open calls the existing `EvidenceViewer` at that page with its bbox highlight.
4. **Sources button** under each answer opens a list grouped as Project documents · Standards · Checks · Observations, each with Open and Copy reference.
5. **Numbers rule**: a segment with no citation gets no marker, and the answer shows "Not verified against project documents." That text is never counted or exported, as today.
6. Chips stay everywhere outside Ask (Evaluation Centre, Register).

## A2 — Panel shell
1. **Header**: thread title (the first question, trimmed), **New chat**, ⋮ menu (Recent chats for this project, up to 5; Clear chats), Close.
2. **Empty state**: greeting, three suggestions chosen by the current screen (Overview, Evaluation Centre, Report, IRC checks), and "Continue here" for the last thread of this project.
3. **States**: answering (skeleton plus **Stop**, which aborts the request), error (Retry), engine offline / not connected (as today), and no permission (signed-in user without Ask rights, when auth is on).
4. Hidden whenever Settings (including Settings › Models, the old Model Hub) is open, checked against the hash route rather than `route`. The width rule stays 320–720 px; it is not narrowed to the plan's 380–440.
5. **Not in this spec**: pop-out window, @ mentions, / commands, region attach, mode switch, voice changes (A3+).

## Acceptance criteria
- **AC13.1** Adapter tests: every tool-answer part with sources becomes segments whose citation ids resolve; a part without sources becomes an unmarked segment plus the "Not verified" note.
- **AC13.2** Visual snapshot proves the Ask marker has no background, border or pill radius, and that its colour is `--sa-muted`. A test fails if `EvidenceChip` is imported under `ask/`.
- **AC13.3** Open in a popover shows the right page with the highlight within 1.5 s on the replay project (same budget as AC10.1).
- **AC13.4** Keyboard only: Tab reaches each marker; Enter opens the popover; Esc closes it and returns focus. `aria-label` reads "Source: <label>". Visible amber focus ring (`--sa-accent`).
- **AC13.5** New chat, Recent chats (5, this project only), Continue here and Clear all work. Chats of project A never show in project B (test).
- **AC13.6** Stop aborts within 1 s and leaves the turn marked "Stopped". Retry repeats the last question. Each state has a test.
- **AC13.7** The panel is absent on Settings and Model Hub, and AC1.6/AC1.8 tests still pass.
- **AC13.8** Screenshots at 390/768/1440, light and dark: empty state, an answer with markers, an open popover, and the Sources list. No page overflow.
- **AC13.9** New CSS uses only `--sa-*` tokens (spec 07). Build after #18 merges, or stack on it.
- **AC13.10** No change to `server/`, `llm-providers.mjs`, prompts, the tool list, or the OpenAI-compatible / Claude key config. The diff check lists the touched paths.
- **AC13.11** Gates: typecheck, workbench tests, spec13 tests, screenshots, independent review. Security review only if the storage choice below is local storage.

## Tickets
T13.1 contract + adapter + tests (C1) · T13.2 marker, popover, Sources list (C2) · T13.3 header, menu, threads (C2) · T13.4 empty state + states + Stop (C2) · T13.5 screenshots + review. Two PRs, each ≤400 lines: A1 (T13.1–13.2) and A2 (T13.3–13.5).

## Open for owner
- Thread storage: **session storage** (suggested; gone when the tab closes, so no DPR text stays in the browser) or local storage (survives restarts; needs a Clear button and a security note)?
- The A track is C3 in the plan (ADR-003). Is this C2 scope, with renderer and panel only on the deterministic replay answers, acceptable for 14 Dec?
- Marker label style: short doc name + page (suggested) or volume number ("Vol II p. 47")? The snapshot gives file names, not volume numbers.
- Your 10 Dec feedback asked to fix Ask chips that don't open. A1 replaces those chips in Ask; chips elsewhere keep working.
