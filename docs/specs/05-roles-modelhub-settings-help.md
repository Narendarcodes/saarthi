# Spec 05 — Sign-in and roles, Model Hub auto-detect, Settings, Help (t9)

Owner approved local sign-in with Admin and Reviewer on 10 Dec 2026 17:58 IST.

## Acceptance criteria
- AC5.1 Accounts are local: a users file outside the repo (HYPERION_USERS_FILE, default ~/.saarthi-users.json, mode 600) with scrypt hashes. Added by `node ui/workbench/server/auth.mjs add --username <u> --email <e> --name "<Display Name>" --role admin|reviewer` (password from stdin or SAARTHI_NEW_PASSWORD), min 10 characters. Passwords are never stored, logged or sent to the page.
- AC5.2 Sign-in screen when accounts exist: one field "Username or email" plus the password. HttpOnly, SameSite=Strict session cookie, 12 h, in memory (restart signs out). A wrong identifier or password gives one message; five failures lock that account for 5 minutes, whichever identifier was used. Sign out from Settings.
- AC5.3 Every /api/dpr call except /health and /auth/* needs a session when sign-in is on (401). Admin only (403 for a Reviewer): Knowledge Base writes (import, rule Confirm/Reject) and model switching. The review log records the signed-in name. With no accounts, sign-in is off and HYPERION_REVIEWER is used, as before.
- AC5.4 Model Hub finds model servers running on this machine (Ollama, LM Studio, vLLM/llama.cpp) and lists their models; an Admin can point the assistant at a detected model until the server restarts. The remote key is never reused for a local server.
- AC5.5 Settings shows the account and role and what that role can do; Knowledge Base and Model Hub hide Admin actions from a Reviewer and say why.
- AC5.6 Help covers New project, Standards and rules, Sign-in and roles.
- AC5.7 Responsive at 390 / 768 / 1440 px.
- AC5.8 (t10, owner 10 Dec) Every account has a username (3-32 letters, digits . _ -, no @), an email (valid, unique across accounts) and a display name (2-60). Adding an existing username (any case) replaces that account; an email that is another account's email is refused. Accounts written before t10 (name only) still load, with the name as the username.
- AC5.9 (t10) CLI takes `--username --email --name --role` (also `--flag=value`); a missing flag or a bare positional argument is an error.
- AC5.10 (t10) Sign-in matches the username or the email, case-insensitive and trimmed. The display name never signs in; it is only what the review log and Settings show. Settings shows display name, username, email and role. Help explains this and the new CLI.
- Reference check (t10): Hyperion-workbench has no username/password accounts (its browser auth is a launch-token cookie, packages/client/connection/src/browser-auth.ts), so t10 follows the owner's requirement text; no Hyperion pattern was copied.

## Result (10 Dec 2026)
- server/auth.mjs, server/models.mjs, bridge gate + /auth/{me,login,logout} + /models/{detect,use}; src/auth/auth.tsx (AuthProvider, AuthGate, SignIn). Settings, Knowledge Base, Model Hub, Help updated.
- Tests: workbench 151/151 (spec05.test.mjs: hashing, file mode, login/lockout/logout, gate 401/403, detect + switch), sidecar 96/96, tsc clean.
- Live check with throwaway accounts: signed out 401, Reviewer reads 200, Reviewer KB write "Admin only", Admin passes, review log name = signed-in user. Demo accounts deleted; the box runs with sign-in OFF until the owner adds real accounts.
- Found while checking: stored IRC vectors are EmbeddingGemma but HYPERION_EMBED_MODEL is not set, so live search uses the mock embedder. Knowledge Base now says so.
- Not done: signed-in screenshots (headless Chromium has no session); no local model server runs on the box, so "Use model" was only unit-tested.
