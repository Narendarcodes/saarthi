# Spec 09 — Identity, roles, settings storage (W2.1–W2.3)

Tier **C3** (auth, credentials, schema). Needs this spec, ADR-002 and owner sign-off before code.
Status: DRAFT 11 Dec 2026, research only. Base: dev/p0 `9abbfeab4b`.

## What works today (keep it)
- scrypt hashes with per-user salt, constant cost for unknown users (`auth.mjs:35-41`).
- HttpOnly + SameSite=Strict session cookie, 12 h; 5 failures lock for 5 min (`auth.mjs:93-106`).
- Admin-only routes enforced server-side (`roleFor`, `gate`); settings namespaces marked admin are hidden from reviewers.

## Gaps found (11 Dec 2026)
| # | Gap | Evidence | Effect |
|---|---|---|---|
| G1 | No users file = **auth off for everyone**, silently. | `authEnabled = users.length > 0` (`auth.mjs:33`) | A fresh install or a lost home file opens the app with full admin rights. |
| G2 | Sessions and lockout counters live in memory. | `auth.mjs:4` | Restart signs all out; lockout resets on restart; no session list or revoke. |
| G3 | Two roles only (admin, reviewer). | `ROLES` in `auth.mjs` | No Scrutiny Lead (consolidates, issues), no read-only Viewer. |
| G4 | Users, settings, credentials are JSON files in `$HOME`, not the DB. | `~/.saarthi-users.json`, `~/.saarthi-settings.json`, `~/.saarthi-credentials.json` | Not backed up with project data; no audit trail; one machine only. |
| G5 | Settings write is not atomic and the mode is set after writing. | `settings.mjs:84-85` (`writeFileSync` then `chmodSync 0o600`) | A crash mid-write corrupts settings; file is briefly world-readable under a 022 umask. |
| G6 | Users are added only by CLI with the password in an env var. | `auth.mjs:148` | Password lands in shell history; no in-app user management. |
| G7 | No audit of sign-in, role change, settings change. | none found | Fails "every status change carries a reason" principle. |

## Proposal
1. **Fail closed**: if auth is not explicitly disabled (`SAARTHI_AUTH=off`, loopback bind only), a missing users store shows a first-run "Create admin" screen instead of opening the app. (Fixes G1.)
2. **Tables** (migration 0011): `auth.users` (id uuid, username unique, email, display_name, role, scrypt salt+hash, disabled_at, created_at), `auth.sessions` (token hash only, user_id, created_at, last_seen, expires_at, ip, ua), `auth.login_attempts`, `app.settings` (namespace, doc jsonb, revision, updated_by, updated_at), `app.audit_events` (actor, action, target, before, after, reason, at). Credentials stay **outside the DB** in the 0600 file (secrets never in Postgres dumps), written atomically.
3. **Roles**: Admin, Scrutiny Lead, Reviewer, Viewer. Matrix:
   | Action | Admin | Lead | Reviewer | Viewer |
   |---|---|---|---|---|
   | Models, settings (admin ns), users | ✓ | | | |
   | Import standards, confirm rules | ✓ | ✓ | | |
   | Consolidate and issue observations, report | ✓ | ✓ | | |
   | Decide findings (confirm / correction / dismiss + reason) | ✓ | ✓ | ✓ | |
   | Read project, Ask (read tools) | ✓ | ✓ | ✓ | ✓ |
4. **Migration from files**: one-shot `saarthi migrate-identity` imports the three files, keeps hashes as-is (scrypt), renames the files `*.migrated`; idempotent. Existing reviewers become Reviewer; admins stay Admin.
5. **Users screen** (admin): add, disable, reset password (one-time link shown once, no email needed), change role; every action audited.
6. **Atomic writes** for the credentials file: write temp with mode 0600, fsync, rename.

## Acceptance criteria
- **AC9.1** With no users and auth not disabled, every route except first-run returns 401 and the UI shows Create admin.
- **AC9.2** Sessions survive a server restart; an admin can list and revoke them; revoked token gets 401 on the next request.
- **AC9.3** Lockout survives restart (5 failures, 5 min).
- **AC9.4** Role matrix enforced server-side; a test hits every gated route with every role.
- **AC9.5** Migration imports the three files with no password reset; running it twice changes nothing.
- **AC9.6** Settings and role changes write an audit row with before/after and actor; audit is append-only (no UPDATE/DELETE grant).
- **AC9.7** Credentials file is never readable by group/other at any moment (test with umask 022), and never appears in a DB dump.
- **AC9.8** No password ever in argv, env, logs or the DB in plain text (grep test over logs and CLI).
- **AC9.9** Gates plus security review (auth surface).

## Tickets
T9.1 migration 0011 · T9.2 DB-backed sessions + lockout · T9.3 fail-closed first run · T9.4 four roles + matrix tests · T9.5 identity migration CLI · T9.6 Users screen · T9.7 audit events · T9.8 atomic credentials write.

## Open for owner
- Fail-closed default (recommended) vs keep "no users = open" for single-laptop demos.
- Is Viewer needed before 14 Dec? Suggest no: none of W2 is in the demo slice; T9.8 (atomic write, C1) could go in early.
