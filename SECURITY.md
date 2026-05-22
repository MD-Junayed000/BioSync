# Security Posture

This document describes the security controls implemented in the Smart
Health Monitoring Platform and the open items still owed for a regulated
(HIPAA / GDPR) deployment.

## Threat model (in scope)

- Account takeover (credential stuffing, brute force, weak passwords).
- Privilege escalation through the public registration endpoint.
- Cross-tenant data access (one patient seeing another patient's vitals).
- Session abuse via WebSocket (subscribing to arbitrary `patientId`).
- CORS / CSRF abuse from third-party origins.
- Secret leakage via committed `.env` or weak defaults.

## Controls implemented

### Authentication

- JWT (HS256) with `iss` / `aud` / `sub` claims and an 8-hour TTL.
- `JWT_SECRET` must be 32+ chars in `production`; the backend refuses to
  start otherwise.
- Passwords hashed with `bcryptjs` cost 12. Policy: 12+ chars, 3 of 4
  classes (lowercase, uppercase, digit, symbol).
- Login always runs bcrypt — even for unknown users — to avoid timing-based
  user enumeration.

### Authorization

- Roles: `admin` (system owner), `doctor`, `caregiver`, `patient`.
- Public `POST /auth/register` is hard-coded to `role=patient`. Privileged
  users are created only by an admin via `POST /admin/users`.
- Per-request RLS context is set in a transaction-scoped fashion using
  `set_config('app.*', $1, true)`. Every patient-scoped table has a
  policy that allows access if:
  - the row belongs to `app.patient_id`, **or**
  - there is a matching row in `patient_access` for `app.user_id`, **or**
  - `app.role IN ('service', 'admin')` — admin is the owner-equivalent.
- WebSocket connections require a JWT (`?token=` or `Sec-WebSocket-Protocol`
  header). `subscribe` messages are authorized server-side using the same
  rules as the REST middleware.

### Transport & headers

- `helmet` enabled with HSTS (`max-age=15552000`, `includeSubDomains`,
  `preload`) in production.
- CORS uses an env-driven allow-list (`CORS_ORIGINS`). No wildcard origins.
- Reverse-proxy expectation: terminate HTTPS / WSS in front of the
  backend; pass `X-Forwarded-*` (the app sets `trust proxy = 1`).

### Input handling

- `express.json({ limit: "256kb" })` to bound request size.
- `validateEmail` / `validatePassword` on `/auth/register` and
  `/admin/users`.
- 404 / error handlers do not leak stack traces.

### Rate limiting

- `express-rate-limit` global limit: 600 req / min / IP.
- Aggressive auth limit: 30 req / 15 min / IP across all `/auth/*`.

### Auditability

- `audit_logs` table records: login, login_failed, register, logout,
  admin.user_created, admin.access_granted. Entries include `ip` and
  `user-agent`.
- Admin can view recent events via `GET /admin/audit-logs`.

### Secrets handling

- `.env`, `.env.*` files are gitignored.
- `.env.example` ships documented placeholders only.
- `JWT_SECRET=replace-with-strong-random-32+chars` is the example default.

## Outstanding items for a regulated deployment

1. **TLS termination** — supply a TLS-terminating proxy (nginx, ALB,
   Cloudflare) and force HTTPS via 301 + HSTS preload.
2. **Refresh tokens / silent refresh** — replace 8-hour access JWTs with a
   short-lived (15 min) access token plus a rotating refresh token in an
   httpOnly+Secure+SameSite cookie.
3. **Per-device API keys** — replace the demo `DEMO_DEVICE_KEY` with a
   per-device random key, hash it at rest, and rotate on revocation.
4. **At-rest encryption** — enable Postgres encryption at rest and
   application-level encryption for free-text fields if the regulation
   demands it (e.g., HIPAA PHI).
5. **Backups & retention** — automate WAL archival, define retention per
   data class, and document the recovery procedure.
6. **MFA** — add TOTP for all non-patient roles.
7. **Pen test & dependency scanning** — run `npm audit` / Snyk / SCA in CI;
   address every High/Critical before release.
8. **PII minimization** — limit what the AI worker logs and what it sends
   to OpenAI; add a per-org opt-in to use external LLMs.

## Reporting a vulnerability

Email the maintainer privately. Do not open public issues for security
reports.
