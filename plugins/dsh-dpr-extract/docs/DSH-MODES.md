# B0: DSH chat modes, PTC and Fast Mode (read-only discovery)

Status: **PARTIAL (updated 2026-12-04 ~14:45 IST after the owner's clarification).** Read-only source inspection, 2026-12-04 ~13:30 IST. Nothing configured, nothing installed, nothing run. Branch read: `upgrade/dsh-v0.2.2-rc.5` (tree sha `1021a094`, 19,040 files). Labels: [V] read in the rc.5 tree (path given), [U] unverified.

## 1. Installed version
- The pinned DSH is `dsh-v0.2.2-rc.5` (upstream commit 9c2670d3) merged on `upgrade/dsh-v0.2.2-rc.5` [R STATUS]. **The full build has never completed** (killed for memory on a 7 GB box), so "installed" means "merged source", not a running, verified install [U].

## 2. "Three chat modes": not found as one setting
No single enum of three chat modes exists in the rc.5 paths or docs read. What rc.5 does have are four **independent axes** a user or deployment can switch:

| Axis | Values | Where it is set | Evidence |
|---|---|---|---|
| Tool presentation | `native` (direct function calls) or `ptc` (`run_code` + generated SDK); `both` is rejected | per agent preset: `@deepseek-ai/dsh-tools` / `@deepseek-ai/dsh-agent-tool-presentation` `mode`, or `DSH_TOOLS_MODE` | [V] `docs/upgrade-guide/v0.2.1-alpha.1/tool-presentation-mode/guide.md`; `.agents/notes/implemented/simplification/2026-10-05-native-or-ptc-presentation.md`; `apps/cli/config/examples/ptc.yml` |
| Reasoning effort | per model; UI starts from `off`, `low`, `medium`, `high`; the model's declared `reasoningEfforts` decide what's offered | root conversation "model and reasoning" menu; model settings | [V] `packages/client/ui-settings-models/src/client/ModelReasoningEfforts.tsx` (`INITIAL_LEVELS`); `apps/web/tests/expected/declared-reasoning/pointer-menu.expected.md` |
| Plan mode | on / off (soft guidance; `/plan`, `exit_plan_mode`) | per agent, `dsh-plan-mode` package (optional) | [V] `docs/subsystems/plan.md` |
| Agent Teams | on / off | root conversation menu "Use Agent Teams" | [V] `docs/upgrade-guide/v0.2.1-rc.3/team-mode-menu/guide.md` |

**Superseded by §2a** (the owner meant the default UI's three options). Earlier question: Plausible readings [U]: (a) reasoning effort low / medium / high; (b) native / PTC / plan; (c) three labels in the desktop UI that only show in a running build. I won't guess a configuration (owner instruction 13:14 IST).


## 2a. The three options in the default DSH chat UI (owner clarification, 13:25 IST): **found**
They're the composer's **access mode** control (the button labelled "Access mode, current: ..." in the default composer), `conversation.input.permission`, from `@deepseek-ai/dsh-client-ui-permission-presets`.
- [V] `packages/client/ui-permission-presets/README.md`: "Default Web offers **Read Only**, **Workspace Write**, and **Full access**." (Chinese labels 仅可查看 / 工作区内修改 / 完全权限.) A fourth, **Auto review** (EXP), appears only when the experimental auto-review integration is loaded explicitly, so it's not one of the three.
- [V] `apps/web/tests/expected/default-model/unselected.expected.md`: the default composer shows `button "访问模式，当前：工作区内修改"` (Access mode, current: Workspace Write), so **Workspace Write is the shipped default**.
- [V] `docs/subsystems/permission-presets.md`: each preset is a bundle of two knobs, sandbox mode (`sandbox/mode`) and approval policy (`approval/policy`). The shipped table has `workspace-write` = workspace-write sandbox + `ask`, and `danger-full-access` = no sandbox + `never`. The Read Only bundle comes from the Web profile and **its approval policy hasn't been read** [U].

**Differences that matter for latency:** none of the three changes the model, the reasoning effort or the tokens. They only change whether a tool call **waits for a human approval** (`ask`) and what the sandbox allows. So "fastest" is about approval round-trips, not model speed:
- Full access: no approval waits, but no sandbox. That's the fastest in theory and the least safe.
- Workspace Write (default): writes outside the workspace and other policy-gated calls wait for approval.
- Read Only: no writes. Whether reads still prompt depends on its approval policy [U].

**Can't be measured here:** latency per option needs a running DSH build (blocked: the rc.5 build needs ≥ 16 GB RAM). **Provisional selection (not applied):** keep **Workspace Write** for Saarthi until the measurement runs. Saarthi's `dpr_*` tools read and write only the local Postgres through the sidecar, so they shouldn't trigger workspace-escape approvals; the measurement confirms that. Full access isn't recommended: it removes the sandbox for a time saving that only applies to approval prompts. Tool calling and structured responses are unaffected by this setting (it doesn't change the tool schemas [V permission-presets.md: the knobs' consumers are sandbox and approval]). No marketplace plugin is involved.

## 3. PTC (programmatic tool calling)
- Built into DSH core, not a marketplace plugin: `packages/core/tool-executor-ptc`, runtime `packages/ptc-runtime/ptc-runtime`, subsystem doc `docs/subsystems/ptc-runtime.md` [V]. There is no npm package `dsh-ptc` [V registry 404].
- In PTC mode the model gets only `run_code` and calls tools through a generated SDK inside a sandboxed Node runtime; native mode exposes each tool's schema directly [V].
- One agent uses one form only. Presets can differ within one app [V].
- Relevance for Saarthi: PTC can batch several `dpr_*` calls in one program step (fewer model round trips). Whether a small local LLM writes valid `run_code` programs reliably is **unmeasured** [U]. This goes into the A12 LLM benchmark (native vs PTC tool-call success).

## 4. Fast Mode (`dsh-fast-mode`)
- npm latest 1.7.48, MIT, `engines.dsh >=0.2.0-rc.1`, prompt-side only ("same model, half the output") [V registry].
- Semver, run locally with semver 7: `0.2.2-rc.5` does **not** satisfy `>=0.2.0-rc.1` under strict rules, and **does** with `includePrerelease` [V].
- Whether the rc.5 plugin loader checks `engines.dsh` with `includePrerelease`: **not read yet** [U]. That's the deciding fact for compatibility.
- Source not read for network calls [U].

## 5. Not done in B0 (needs a running build or more reading)
1. Latency per mode (time to first token, total) and tool-call success: needs a running rc.5 on a >= 16 GB RAM machine [blocked].
2. The plugin-loader engine check (path still to find, e.g. under `packages/core/*plugin*`) [U].
3. `dsh-fast-mode` source review for egress [U].

## 6. Recommendation (provisional, not applied)
- Saarthi's agent preset: **native** tool presentation by default (small local LLMs are more reliable with direct schemas [G]). Switch to PTC only if A12 shows a higher success rate.
- Reasoning effort: the lowest level that passes the A12 tool-call eval for routine operations; higher only when the user asks for deep analysis.
- Plan mode and Agent Teams: off for Saarthi routine work.
- Fast Mode: no install until §4 and §5 items 2-3 are verified.
