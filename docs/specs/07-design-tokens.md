# Spec 07: Design tokens, minimal (W3.0 demo slice)

Status: DRAFT, awaiting owner sign-off on the token values. No code until then.
Kernel: v0.2 @ae2b010, tier **C2** (multi-file CSS, visible change). Packs: frontend, UI/UX, testing. Depends on D-A (proposed: keep Astryx).
Base: dev/p0 @9abbfeab.

## Problem (verified on dev/p0)
- Colour lives in four parallel token families: Astryx `--color-*` (about 190 uses), `--hy-*` (about 120), `--w8-*` (about 80), and `--e-*`/`--tl-*`. There are also about 60 raw hex values across 11 CSS files (1,146 lines) and the TSX.
- The palette is warm grey (`#1c1b18`, `#5c5850`, `#faf9f6`), not the brand (`#1B1F24` ink, `#F2B705` amber).
- There is no severity scale. Critical, major, minor and advisory reuse success, warning and error ad hoc.

## Scope (minimal)
1. A single file, `src/tokens.css`, defines `--sa-*` tokens for light and dark. Astryx `--color-*` maps onto them so its components follow.
2. `--hy-*`, `--w8-*`, `--e-*` and `--tl-*` become aliases of `--sa-*` (one line each). Screens keep working, and later tickets delete the aliases.
3. Raw hex in CSS is replaced by tokens. Raw hex in TSX is left for W3.x tickets.
Out of scope: new components (DataTable, StatusPill and the rest), Storybook, layout or spacing changes.

## Tokens (light / dark), with contrast measured
| Token | Light | Dark | Use | Contrast |
|---|---|---|---|---|
| --sa-ink | #1B1F24 | #E5E7EB | body text | 16.6 / 13.4 |
| --sa-muted | #596069 | #A3AAB3 | secondary text | 6.4 / 7.1 (≥4.5) |
| --sa-surface | #FFFFFF | #1B1F24 | cards | — |
| --sa-sunk | #F5F6F7 | #14171B | page background | — |
| --sa-line | #DADDE1 | #2E333A | borders (decorative; inputs use --sa-muted, 6.4) | — |
| --sa-accent | #F2B705 | #F2B705 | brand fills and focus ring; never text on white | 1.8 on white ✗, 9.1 with ink ✓ |
| --sa-accent-ink | #1B1F24 | #1B1F24 | text on accent | 9.1 |
| --sa-link | #1D4ED8 | #93C5FD | links | 6.7 / 9.2 |
| --sa-sev-critical | #B91C1C | #F87171 | severity | 6.5 / 6.0 |
| --sa-sev-major | #B45309 | #FBBF24 | severity | 5.0 / 9.9 |
| --sa-sev-minor | #A16207 | #FDE68A | severity | 4.9 / 13.3 |
| --sa-sev-advisory | #1D4ED8 | #93C5FD | severity | 6.7 / 9.2 |
| --sa-ok | #15803D | #4ADE80 | pass | 5.0 / 9.5 |
Type: Geist (body), Geist Mono (code/IDs). Scale 12/13/14/16/20/24. Density: `--sa-row` 36px default, 28px for `[data-density=compact]` registers.
Severity never relies on colour alone: a badge always shows the word.

## Acceptance criteria
- AC7.1 `src/tokens.css` defines every token above for `:root` and `[data-theme=dark]`.
- AC7.2 No raw hex values remain in `src/**/*.css` outside `tokens.css` (test greps for them).
- AC7.3 Each legacy family (`--hy-*`, `--w8-*`, `--e-*`, `--tl-*`) resolves to an `--sa-*` token (test).
- AC7.4 Every text/background pair in the table is ≥4.5:1, and non-text UI is ≥3:1 (test computes the ratios).
- AC7.5 Accent is never used as a text colour on surface or sunk (test).
- AC7.6 Workbench, sidecar and typecheck stay green. Screenshots at 390/768/1440 for Projects, Overview, Evaluation, Report and Settings, in light and dark, with no layout shift beyond colour.
- AC7.7 Independent review (fresh context: spec plus diff only) finds no blocking issue.

## Tickets
T7.1 tokens.css + Astryx mapping + tests AC7.1, 7.4, 7.5 → T7.2 alias legacy families AC7.3 → T7.3 replace CSS hex AC7.2 → T7.4 gate, screenshots, review AC7.6, 7.7.
