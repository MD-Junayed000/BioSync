# Production gaps (still open)

This is the honest list of items that are **not yet** production-grade in
this repo, why they matter, and what needs to land before a regulated
healthcare deployment. Anything not in this file is considered shipped.

## 1. Secrets management

| Gap | Why it matters | Suggested fix |
|---|---|---|
| `.env` files for SMTP_PASS, JWT_SECRET, HF token | Plain-text on disk, easy to leak via image layers or git mistake | Move to AWS Secrets Manager / HashiCorp Vault / Doppler. The backend reads at boot, never writes them to disk. |
| HF token in `ai_config` Postgres rows (plain) | Anyone with admin DB access can extract it | Encrypt-at-rest column (pgcrypto with a KMS-managed key) or move to a secrets backend |
| No JWT signing key rotation | Compromised key = forge any session for `JWT_TTL` | Sign a short-lived access token (15 min) with a current key id; rotate weekly; verify against the most recent N keys |
| No HSM / customer-managed KMS | TLS keys, JWT keys, DB encryption keys all live on disk | At minimum AWS KMS / GCP KMS for envelope encryption of column-level keys |

## 2. Authentication & session

| Gap | Why it matters | Suggested fix |
|---|---|---|
| No 2FA / MFA for any role | Stolen password = full access | TOTP for clinician+admin (mandatory), optional for patient |
| No refresh token / silent renewal | 8-hour JWT means a stolen token is useful for 8 hours | 15-min access token + rotating refresh token in `httpOnly + Secure + SameSite=Strict` cookie |
| No session revocation | Admin can't kick a compromised user without rotating JWT_SECRET (which logs out everybody) | Maintain a per-user `tokens_invalid_before` timestamp; reject any token older than that |
| No device fingerprint / risk scoring on login | Credential stuffing detection is "best-effort audit log only" | Score logins (geo, ASN, device, velocity) and require step-up auth on anomaly |

## 3. Data security

| Gap | Why it matters | Suggested fix |
|---|---|---|
| No PHI column-level encryption | A compromised DB role can read every patient's vitals | Encrypt `patients.display_name`, `chat_messages.content`, `vitals_*.payload` with envelope encryption. Decrypt only in API code. |
| No field-level redaction in audit log | `audit_logs.metadata` may contain PII | Schema-validate metadata; reject keys not on an allow-list |
| No data retention policy | Healthcare regs (HIPAA, GDPR) require retention windows | Periodic job that deletes/anonymises records older than configured TTL per data class |
| No consent registry | We can't prove an individual user agreed to processing | `consents` table tracking version of ToS / Privacy each user accepted, with timestamp and IP |
| Backups are implicit (Docker volume only) | Volume corruption = total loss | `pg_dump` to S3 with versioning + lifecycle; document RPO/RTO; periodic restore drills |
| No PITR (point-in-time recovery) | We can recover backup snapshots but not "5 minutes before the bad migration" | Enable WAL archiving (e.g. Postgres `wal-g` to S3) |

## 4. Transport & network

| Gap | Why it matters | Suggested fix |
|---|---|---|
| Self-signed dev cert | Every browser warns; HSTS preload disabled in dev | Real Let's Encrypt cert via certbot DNS-01 (the nginx Dockerfile already has the path mounted) |
| HSTS preload + OCSP stapling commented out | Required for an A on SSL Labs | Re-enable in `nginx.conf` once a real cert is installed (the file has TODO markers) |
| `client_max_body_size 12M` is the only DDoS guard | Anyone can spam `/api/*` and exhaust resources | Add `limit_req_zone` per-IP, `limit_conn`, and a real WAF (Cloudflare / AWS WAF / nginx + ModSecurity) |
| No mTLS between backend ↔ worker | A compromised container on the docker network can call the worker as `service` | mTLS with internal CA, or run worker on a separate network namespace |
| No outbound egress allow-list | Worker can call any IP — handy for HF, but also for a smuggled crypto miner | egress firewall (e.g. `--network=internal` plus a `proxy` container with explicit allow-list) |

## 5. Observability

| Gap | Why it matters | Suggested fix |
|---|---|---|
| Logs go to stdout only | Once the container restarts they are gone | Ship to CloudWatch / Loki / ELK with retention |
| No metrics | Can't see latency, error rate, queue depth | Expose Prometheus `/metrics` from backend + worker; Grafana dashboards |
| No distributed tracing | A slow chat turn → who did it? | OpenTelemetry SDK in backend + worker, traces to Tempo / Jaeger |
| No alerting on SLO breach | Operators learn from users that the site is down | Alertmanager on `error_rate > 1%` for 5 min, `worker_latency_p99 > 5s`, etc. |
| No structured audit events for regulators | `audit_logs` is JSONB blob | Define a strict schema (actor, target, action, before, after, ip, ua) and forward to a tamper-evident log (e.g. AWS CloudTrail Lake, append-only) |

## 6. RAG / AI safety

| Gap | Why it matters | Suggested fix |
|---|---|---|
| Patient PDFs are sent verbatim to HF Inference API | Private medical data leaves the cluster | Either run an in-house inference server (vLLM + Llama) or use an HF Enterprise / OpenAI BAA-covered endpoint; redact PHI before send |
| No PII redaction before embedding | The vector itself is reversible enough to leak content | Run a redactor (e.g. Presidio) on chunks before embedding |
| No prompt-injection defence | A PDF can carry "ignore previous instructions" attacks | System prompt isolation, content/instruction separator tokens, output sanitisation, refuse-policy guardrails |
| No model evaluation / regression suite | A new HF model could degrade clinical answers silently | Harness with golden Q&A pairs; admin's "Test connection" is only a smoke test |
| Embedding dimension hard-coded to 1024 | Switching to a different model breaks insertion | A `migrations/` folder that adds a new vector column at the new dimension and dual-writes during the cutover |

## 7. Operational

| Gap | Why it matters | Suggested fix |
|---|---|---|
| No real DB migrations tool | We rebuild schema from `schema.sql` | Adopt `node-pg-migrate` or `Flyway`; CI fails if the migration didn't roll forward and back cleanly |
| `seed.js --force` is destructive without confirmation | One typo on a prod shell wipes data | `--force --i-mean-it` flag + DB-name allow-list (`if database != 'health_dev' refuse`) |
| No CI/CD | Every change is deployed by hand | GitHub Actions: lint, type-check, smoke test against ephemeral compose, build images, push to registry |
| No image scanning | A vulnerable npm dep ships to prod | Trivy / Snyk / Grype as a CI gate |
| No SBOM | Required by many enterprise customers / SLSA-3 | Generate Syft SBOM at build time and attach to the image |
| No load test | We don't know the throughput ceiling | k6 or Artillery scenario covering vitals ingest + RAG chat |
| No chaos test | Don't know what happens when the worker dies mid-RAG | Inject failures and observe; document the user-facing behaviour |

## 8. Compliance

| Regulation | Status |
|---|---|
| HIPAA (US) | Not certified. Missing: BAA with cloud + HF, encryption at rest (column), audit log retention 6+ years, breach notification process, designated security officer, signed risk assessment |
| GDPR (EU) | Not certified. Missing: explicit consent capture, right-to-erasure tooling, DPA, EU residency for processing, DPIA |
| SOC 2 Type II | Not assessed. Would require: documented controls, evidence collection, third-party auditor |
| ISO 27001 | Not assessed |

## 9. Roles still hand-rolled

| Concern | Today | Proper fix |
|---|---|---|
| RBAC | Hard-coded `requireRole(["admin"])` strings sprinkled in route files | A central policy file (Casbin / OPA) the routes consult |
| Patient-access scopes | Either "yes" or "no" via `patient_access`; no concept of read-only vs read-write vs alert-only | `access_level` column already exists; we just don't use it to gate fields per call |
| Audit retention | Forever in Postgres | Tiered: 2 years hot in PG, 10 years cold in S3 Glacier |

## 10. Testing & quality

| Gap | Why it matters |
|---|---|
| No unit tests | Regressions slip in silently |
| Smoke test only validates happy path | Edge cases (token expired, RLS denial, worker timeout) untested |
| No load test | Can't make capacity claims |
| No accessibility audit | Patient-facing app has not been tested with screen readers / keyboard-only nav |

---

When this file is empty, the system is production-ready. Until then, treat
each row as a known unfilled prerequisite for a regulated deployment.
