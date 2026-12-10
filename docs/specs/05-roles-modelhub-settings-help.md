# Spec 05 — Sign-in and roles, Model Hub auto-detect, Settings, Help (t9)

Owner approved local sign-in with Admin and Reviewer on 10 Dec 2026 17:58 IST.

## Acceptance criteria
- AC5.1 Accounts are local: a users file outside the repo (HYPERION_USERS_FILE, default ~/.saarthi-users.json, mode 600) with scrypt hashes. Added by `node ui/workbench/server/auth.mjs add --username <u> --email <e> --name "<Display Name>" --role admin|reviewer` (password from stdin or SAARTHI_NEW_PASSWORD), min 10 characters. Passwords are never stored, logged or sent to the page.
- AC5.2 Sign-in screen when accounts exist: one field "Username or email" plus the password. HttpOnly, SameSite=Strict session cookie, 12 h, in memory (restart signs out). A wrong identifier or password gives one message; five failures lock that account for 5 minutes, whichever identifier was used. Sign out from Settings.
- AC5.3 Every /api/dpr call except /health and /auth/* needs a session when sign-in is on (401). Admin only (403 for a Reviewer): Knowledge Base writes (import, rule Confirm/Reject) and model switching. The review log records the signed-in name. With no accounts, sign-in is off and HYPERION_REVIEWER is used, as before.
- AC5.4 Model Hub finds model servers running on this machine (Ollama, LM Studio, vLLM/llama.cpp) and lists their models; an Admin can point the assistant at a detected model until the server restarts. The remote key is never reused for a local server.
- AC5.5 (superseded by AC5.11-5.17, owner 10 Dec: the old Settings cards Display, Account, Workspace and Review rules were facts, not settings, and are removed.)
- AC5.6 Help covers New project, Standards and rules, Sign-in and roles.
- AC5.7 Responsive at 390 / 768 / 1440 px.
- AC5.8 (t10, owner 10 Dec) Every account has a username (3-32 letters, digits . _ -, no @), an email (valid, unique across accounts) and a display name (2-60). Adding an existing username (any case) replaces that account; an email that is another account's email is refused. Accounts written before t10 (name only) still load, with the name as the username.
- AC5.9 (t10) CLI takes `--username --email --name --role` (also `--flag=value`); a missing flag or a bare positional argument is an error.
- AC5.10 (t10) Sign-in matches the username or the email, case-insensitive and trimmed. The display name never signs in; it is only what the review log and Settings show. Settings shows display name, username, email and role. Help explains this and the new CLI.
- Reference check (t10): Hyperion-workbench has no username/password accounts (its browser auth is a launch-token cookie, packages/client/connection/src/browser-auth.ts), so t10 follows the owner's requirement text; no Hyperion pattern was copied.

- Reference (t12): Hyperion-workbench master @c3bc412: packages/client/ui-settings (settings document, per-namespace scope, revision fence, slot types), ui-settings-general (SettingsRoot modal + nav rail, General section built from settings.general.item rows), ui-theme (Appearance 10, Font size 11), ui-chat chat-settings.ts (transcriptView normal|compact, default compact), locale-settings.ts (namespace + field + schema + default). Notes: memory repo projects/saarthi/research/hyperion-settings-2026-12-10.md.
- AC5.11 (t12) Settings are editable preferences only, one namespace per feature, each a schema of fields with allowed values and a default: theme.appearance light|dark|system (system), theme.fontSize 12-20 (14), ask.transcriptView normal|compact (compact). Nothing saved = defaults.
- AC5.12 (t12) Saved in one settings document on this machine, outside the repo (HYPERION_SETTINGS_FILE, default ~/.saarthi-settings.json, mode 600). set overrides (kept even when equal to the default), unset returns to the default; each write bumps the namespace revision and its answer is folded into the browser mirror without a re-read.
- AC5.13 (t12) Every write carries expectedRevision; a stale one is refused (409) and returns the latest view, which the page shows instead of overwriting.
- AC5.14 (t12) Unknown namespace, field, op or out-of-range value is refused (400) and writes nothing, even when an earlier op in the same write was valid; a hand-edited bad value is dropped on read.
- AC5.15 (t12) A namespace can be Admin-only: a Reviewer sees it read-only (writable=false) and a write is 403. Admin sections are hidden from a Reviewer.
- AC5.16 (t12) Settings opens from the bottom of the sidebar as a modal over the current screen (close button, Esc, click outside; focus enters on Close and returns), with a section nav rail built from registered sections and a General section built from registered rows in Hyperion order (Appearance, Font size, Answer view). The signed-in name and Sign out sit at the sidebar foot. Below 640 px the panel is full screen with the nav as a top row.
- AC5.17 (t12) The rows act: Appearance switches the theme and survives reload; Font size scales the assistant conversation only; Answer view Normal opens the worked steps under each answer, Compact folds them.
- Not carried over from Hyperion (t12), with reason: Language row (Saarthi has no translations yet, so a switch would do nothing); Permission and Composer Enter rows (no agent permissions; the design-system composer owns Enter); Open configuration file (native editor action); Models, Plugins and Agent presets sections (Models arrives with the t11 Model Hub rebuild).

## Result (10 Dec 2026)
- server/auth.mjs, server/models.mjs, bridge gate + /auth/{me,login,logout} + /models/{detect,use}; src/auth/auth.tsx (AuthProvider, AuthGate, SignIn). Settings, Knowledge Base, Model Hub, Help updated.
- Tests: workbench 151/151 (spec05.test.mjs: hashing, file mode, login/lockout/logout, gate 401/403, detect + switch), sidecar 96/96, tsc clean.
- Live check with throwaway accounts: signed out 401, Reviewer reads 200, Reviewer KB write "Admin only", Admin passes, review log name = signed-in user. Demo accounts deleted; the box runs with sign-in OFF until the owner adds real accounts.
- Found while checking: stored IRC vectors are EmbeddingGemma but HYPERION_EMBED_MODEL is not set, so live search uses the mock embedder. Knowledge Base now says so.
- Not done: signed-in screenshots (headless Chromium has no session); no local model server runs on the box, so "Use model" was only unit-tested.
