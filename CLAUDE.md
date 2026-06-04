# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

### Start the full stack

```bash
# Dev mode — all ports exposed (backend :4000, frontend :3000, worker :5001, db :5432, redis :6379)
docker compose up --build

# Prod mode — only nginx (:80/:443) and pgAdmin (:5050) exposed
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build
```

### One-time setup (required before first run)

```bash
# Generate TLS certs (needed for nginx prod mode)
./nginx/dev-cert.sh          # Linux/macOS/Git Bash
.\nginx\dev-cert.ps1          # Windows PowerShell

# Copy env templates
cp backend/.env.example backend/.env
cp worker/.env.example   worker/.env
cp frontend/.env.example frontend/.env
```

### Database & data

```bash
docker compose exec backend npm run seed          # seed demo users + data
docker compose exec backend npm run seed -- --force  # re-seed (wipes existing)
docker compose exec backend npm run demo:ingest   # inject synthetic vitals
docker compose exec backend npm run smoke         # smoke test (auth + vitals + WS)
```

### Debugging individual services

```bash
docker compose logs backend     # Express API logs
docker compose logs worker      # FastAPI AI worker logs
docker compose logs frontend    # Next.js logs
docker compose exec redis redis-cli KEYS "*"   # inspect cache
curl http://localhost:4000/health              # backend health + redis status
```

### Frontend dev (without Docker)

```bash
cd frontend && npm install && npm run dev      # requires backend running separately
```

### Backend dev (without Docker)

```bash
cd backend && npm install && node src/index.js  # needs DB_HOST=localhost in .env
```

---

## Architecture

### Service map

| Service | Port (dev) | Role |
|---|---|---|
| `backend` | 4000 | Express REST API + WebSocket hub, JWT auth, RBAC |
| `worker` | 5001 | FastAPI Python — AI analysis, RAG chat, health verdicts |
| `frontend` | 3000 | Next.js 14 App Router dashboard |
| `db` | 5432 | PostgreSQL 16 + pgvector + Row-Level Security |
| `redis` | 6379 | Cache layer (optional — app degrades gracefully if down) |
| `nginx` | 80/443 | TLS termination, reverse proxy (prod mode only) |

In prod mode, the `docker-compose.prod.yml` overlay removes the host port bindings from backend/frontend/worker/db so only nginx is reachable from outside.

### Request routing (prod/nginx mode)

```
Browser/Device  ──HTTPS──►  nginx  ──/api/*──►  backend (strips /api prefix)
                            nginx  ──/ws──────►  backend (WS upgrade)
                            nginx  ──/──────────►  frontend
backend  ──internal HTTP──►  worker  (never public)
```

### Database: RLS context pattern

Every query that touches patient data runs inside a transaction with Postgres session variables set by `backend/src/db.js`:

```js
withUser(req.user, async (client) => { ... })   // sets app.role, app.user_id, app.patient_id
withService(async (client) => { ... })           // sets app.role = 'service' (bypasses RLS)
```

RLS policies on every patient-scoped table check `current_setting('app.role')` and `current_setting('app.patient_id')`. Even if application code has a bug, the DB rejects cross-patient reads at the row level.

### Auth & RBAC

- JWT HS256, 8h TTL, `iss`/`aud` claims enforced everywhere. JWT claims include `sub` (user id), `role`, `orgId`, `patientId`.
- Four roles: `admin`, `doctor`, `caregiver`, `patient`. `admin` is system owner.
- `authMiddleware` in `backend/src/auth.js` parses `Authorization: Bearer` and populates `req.user`.
- `requirePatientAccess` checks `patient_access` table for doctors/caregivers; patients can only access their own `patientId`.
- Public registration (`POST /auth/register`) hard-codes `role = patient`.

### WebSocket protocol

1. Connect: `ws://host:4000/ws?token=<JWT>` (or via `Sec-WebSocket-Protocol` header)
2. Server validates JWT on connection; closes with 4401 if invalid.
3. Client sends: `{"type":"subscribe","patientId":"<uuid>"}`
4. Server checks RBAC before registering the subscription.
5. Server pushes: `{"type":"vitals","patientId":"...","data":{ts,heart_rate,spo2,temperature_c,motion,steps}}`
6. Server pushes: `{"type":"alert","patientId":"...","data":{ts,severity,message}}`

### Device data ingestion

`POST /ingest` — authenticated with `x-device-key` header (stored in `devices.api_key`). Body:
```json
{ "ts": "ISO8601", "raw": {}, "derived": { "heart_rate": 72, "spo2": 98, "temperature_c": 36.6, "motion": 0.1, "steps": 0 } }
```
On success: inserts to `vitals_raw` + `vitals_derived`, caches in Redis, broadcasts via WS, calls worker `/analyze` async.

### AI / Worker

Worker runs at `http://worker:5001` (internal). Key endpoints:
- `POST /analyze` — rule-based alerts for one patient; called by backend after every ingest
- `POST /health-verdict` — generates status (stable/attention/critical) + recommendations
- `POST /rag/*` — PDF upload + per-chat-session isolated RAG

Worker is fully optional. When no HF token is configured it falls back to rule-based logic and stub responses. Set `HF_API_TOKEN` in `worker/.env` to activate real AI.

### Redis caching

`backend/src/lib/cache.js` wraps ioredis with graceful fallback (returns `null` on any error). Keys:
- `vitals:latest:{patientId}` — 30s TTL, invalidated on ingest
- `patient:summary:{patientId}` — 60s TTL
- `ai:verdict:{patientId}` — 5-min TTL
- `admin:metrics` — 30s TTL

### Frontend session

Token stored in `localStorage` under keys `shm.token` / `shm.user`. `frontend/lib/api.ts` provides `session`, `apiGet`, `apiPost`, and `wsUrl()` helpers. Route guards in `frontend/components/RoleGuard.tsx`.

---

## Key files

| File | Purpose |
|---|---|
| `backend/src/db.js` | `withUser` / `withService` — RLS transaction wrappers |
| `backend/src/auth.js` | `authMiddleware`, `requirePatientAccess`, `signToken` |
| `backend/src/ws.js` | WebSocket hub — subscribe map, RBAC check, broadcast |
| `backend/src/routes/ingest.js` | Device data ingest pipeline |
| `backend/src/routes/patients.js` | Patient detail, vitals history, alerts, RAG, health-verdict |
| `backend/sql/schema.sql` | All tables, indexes, RLS policies |
| `worker/app.py` | FastAPI endpoints for AI analysis, RAG, health-verdict |
| `worker/ai.py` | HuggingFace / OpenAI abstraction |
| `frontend/lib/api.ts` | Session, fetch helpers, WebSocket URL builder |
| `nginx/nginx.conf` | TLS config, proxy rules, WS upgrade headers |

---

## Demo credentials

| Role | Email | Password |
|---|---|---|
| Admin | `admin@demo.local` | `AdminDemo!2026` |
| Doctor | `doctor@demo.local` | `DoctorDemo!2026` |
| Caregiver | `caregiver@demo.local` | `CareDemo!2026` |
| Patient | `patient1@demo.local` | `PatientDemo!2026` |

Device ingestion key: `demo-device-key` (set in `backend/.env` as `DEMO_DEVICE_KEY`).

---

## Environment notes

- `SMTP_HOST` empty → stub mode (emails printed to backend stdout, not sent)
- `HF_API_TOKEN` absent in worker → AI falls back to rule-based verdicts; RAG chat returns placeholder
- `JWT_SECRET` must be 32+ chars in production; the backend hard-fails on startup if `NODE_ENV=production` and the secret is weak
- `DB_HOST` must be `db` (Docker service name) when running inside Compose; use `localhost` for bare-metal dev
