# PCBCraft security and data model

## Trust boundaries and controls

- The browser is an untrusted client. The Express API validates every account, Git setting, project and library mutation.
- PostgreSQL queries use parameters. Project and library reads, updates and deletes are scoped to the authenticated owner; shared project access is checked against the recipient's normalized account email on every request.
- Passwords use Node.js `scrypt` with a per-password random salt. Opaque session tokens are random, stored only as SHA-256 hashes, expire after 14 days, and are sent in `HttpOnly`, `SameSite=Lax`, `Secure` production cookies.
- State-changing authenticated requests require both the per-session CSRF token and a same-origin `Origin` check. Login and registration are rate-limited through PostgreSQL so the limit is shared across app processes.
- Git provider tokens are encrypted at rest with AES-256-GCM using the persistent application secret. Never change that secret after installation unless the stored credentials have first been cleared or re-encrypted.
- User project and library XML is bounded at the API boundary. Project content belongs to its owner; shared users can read and edit invited projects, but cannot invite others, change Git metadata, or delete the owner's project.
- HTTP security headers are set by Express. A trusted reverse proxy or tunnel terminates HTTPS; the local origin uses HTTP on host loopback port 3004. Production cookies remain Secure.
- Workspace mounting requires a valid session, except for a dedicated public read-only share viewer. Git API and OAuth endpoints also require an application session.
- First-admin setup is serialized with a transaction-scoped PostgreSQL advisory lock. Registration cannot create an administrator or bypass unfinished setup. An existing account can be promoted during setup only after verifying its current password. Complete setup before allowing untrusted access to a new installation.
- View/edit links contain 256-bit random tokens, stored only as SHA-256 hashes. Only the project owner may issue or replace a link. Anonymous reads accept only view tokens and disclose only that project's CAD files and public project metadata. Edit-token acceptance requires authentication and session CSRF validation, then grants that account edit access without ownership.

## Database lifecycle

Database changes live in `migrations/` as ordered SQL files. The server applies each unapplied migration transactionally before it begins listening and records the applied version in `schema_migrations`. Do not edit an applied migration; add a new numbered migration for forward-compatible updates.

PostgreSQL data and generated application/database secrets are held in named Docker volumes. No local TLS certificate is required. Rebuilds and container recreation preserve those volumes. Back up `postgres_data` with `pg_dump` before upgrades that change persistent data.

## Operational cautions

- `APP_SESSION_SECRET_FILE` and `DB_PASSWORD_FILE` are generated in a persistent Docker volume on first startup. Keep that volume and backups private.
- Keep `.env` out of source control. The first-run wizard confirms the browser origin and stores the GitHub OAuth client secret encrypted in PostgreSQL. Docker generates a one-time installer code in /tmp/pcbcraft-setup-code until setup succeeds. Keep the loopback HTTP port private and use HTTPS for remote access.
- Registration is open to support multiple users. Project access is private unless the owner explicitly shares it with account e-mail addresses.
