# Smart Health Monitoring Platform

End-to-end reference stack for a wearable health-monitoring product:

```
Ring  ─┐
       │  BLE / serial
Wrist ─┴──► Backend (Express + Postgres) ──► Worker (FastAPI + OpenAI)
                       │                          │
                       ├── REST + WebSocket ──────┤
                       ▼                          ▼
                  Next.js Dashboard          AI insights / chat
```

| Service   | Tech                                | Default port |
| --------- | ----------------------------------- | ------------ |
| `db`      | PostgreSQL 16 + `pgvector`          | 5432         |
| `backend` | Node.js 20 + Express + `ws`         | 4000         |
| `worker`  | Python 3.10 + FastAPI + `openai`    | 5001         |
| `frontend`| Next.js 14 (App Router)             | 3000         |

---

## 1. Prerequisites

- Docker 24+ and Docker Compose v2 (recommended path), **or**
- Node.js 20 + Python 3.10 + a local PostgreSQL with `pgvector`.

---

## 2. Quick start (Docker)

```bash
cp backend/.env.example  backend/.env
cp worker/.env.example   worker/.env
cp frontend/.env.example frontend/.env

docker compose up --build              # start db + backend + worker + frontend
docker compose exec backend npm run seed   # idempotent demo data
docker compose exec backend npm run smoke  # end-to-end smoke test
```

Open the dashboard at <http://localhost:3000> and sign in.

### Demo credentials (development only)

| Role      | Email                | Password           |
| --------- | -------------------- | ------------------ |
| admin (owner) | admin@demo.local     | `AdminDemo!2026`  |
| doctor    | doctor@demo.local    | `DoctorDemo!2026` |
| caregiver | caregiver@demo.local | `CareDemo!2026`   |
| patient   | patient1@demo.local  | `PatientDemo!2026`|

> **Rotate every credential before any non-local deployment.**

---

## 3. Project layout

```
backend/    Express API + WebSocket, PostgreSQL access, RLS context
  src/
    routes/        # auth, admin, patients, clinicians, ingest
    auth.js        # JWT, RBAC, password policy, audit log
    db.js          # pg Pool + per-request RLS context
    ws.js          # JWT-authenticated WebSocket hub
  sql/schema.sql   # tables, indexes, RLS policies
  scripts/         # seed, smoke_test, demo_ingest
worker/     FastAPI service for analyze + chat (OpenAI optional)
frontend/   Next.js role-aware dashboard (login, register, role pages)
docker-compose.yml
```

---

## 4. Architecture answers (FAQ)

### 4.1 Which database is used? Where is the data?

**PostgreSQL 16** with the **`pgvector`** extension. It runs as the `db`
service in `docker-compose.yml`, image `pgvector/pgvector:pg16`. Persistent
data lives in the named Docker volume `db_data`
(`/var/lib/postgresql/data` inside the container).

To inspect it:

```bash
# list every table
docker compose exec db psql -U app -d health -c "\dt"

# row counts
docker compose exec db psql -U app -d health -c \
  "SELECT relname, n_live_tup FROM pg_stat_user_tables ORDER BY relname;"

# sample rows
docker compose exec db psql -U app -d health -c \
  "SELECT id, display_name, created_at FROM patients LIMIT 5;"
```

The schema lives in [`backend/sql/schema.sql`](backend/sql/schema.sql) and
includes Row-Level Security (RLS) policies on every patient-scoped table.

### 4.2 Which protocol — HTTP or TCP?

The system uses **HTTP/1.1** (REST JSON) for the API, **WebSocket** (`ws://`
or `wss://`) for live vitals/alerts, and the **PostgreSQL wire protocol**
(over TCP) inside the private network. There is no raw-TCP application
protocol.

For production, terminate **HTTPS / WSS** at a reverse proxy (nginx, ALB,
Cloudflare). HSTS is enabled when `NODE_ENV=production`.

### 4.3 How do I see whether the backend is working?

```bash
# Health probe
curl -sS http://localhost:4000/health | jq
# => { "ok": true, "service": "backend", "env": "development" }

# Live logs
docker compose logs -f backend

# End-to-end smoke (auth, RBAC, RLS, WebSocket, ingestion)
docker compose exec backend npm run smoke
```

### 4.4 Where is the patient/caregiver section?

The dashboard auto-routes by role:

| Path          | Who sees it                       |
| ------------- | --------------------------------- |
| `/login`      | public                            |
| `/register`   | public (creates a `patient` only) |
| `/patient`    | logged-in `patient`               |
| `/clinician`  | logged-in `doctor`                |
| `/caregiver`  | logged-in `caregiver`             |
| `/admin`      | logged-in `admin` (system owner)  |

### 4.5 Owner / admin role

`admin` **is** the system owner. There is one privileged role, with full
access to every patient record (RLS bypass), user management, audit log,
and access-grant management. The previous "admin role cannot see patient
data" split has been removed.

### 4.6 What about a "get-token" endpoint?

There is no `/get-token` endpoint. The previous code stored the JWT under
`localStorage["demo-token"]`; that has been removed in favor of a proper
`session` helper that stores the token under `localStorage["shm.token"]`,
the user record under `localStorage["shm.user"]`, and clears both on
sign-out. Tokens are obtained only via `POST /auth/login` or
`POST /auth/register`.

---

## 5. Configuration

Every service reads its own `.env`. Key variables:

### `backend/.env`

| Variable        | Required | Notes |
| --------------- | -------- | --------------------------------------------- |
| `NODE_ENV`      | yes      | `development` \| `production`                 |
| `JWT_SECRET`    | yes      | >= 32 chars in production (server refuses to start otherwise) |
| `JWT_ISSUER`    | no       | Defaults to `smart-health-monitor`            |
| `JWT_AUDIENCE`  | no       | Defaults to `smart-health-monitor-clients`    |
| `JWT_TTL`       | no       | Defaults to `8h`                              |
| `CORS_ORIGINS`  | yes      | Comma-separated allow-list                    |
| `DB_*`          | yes      | Postgres connection                           |
| `AI_WORKER_URL` | yes      | URL of the FastAPI worker                     |
| `DEMO_DEVICE_KEY` | dev    | Pre-shared key the seed creates for the demo device |

Generate a strong secret:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### `frontend/.env`

| Variable                  | Notes                                  |
| ------------------------- | -------------------------------------- |
| `NEXT_PUBLIC_API_BASE_URL`| `http://localhost:4000` in dev. **Use HTTPS in prod.** |
| `NEXT_PUBLIC_WS_URL`      | `ws://localhost:4000` in dev. **Use WSS in prod.**     |

---

## 6. Data security

See [SECURITY.md](SECURITY.md) for the full posture. In summary:

- **Transport**: HTTPS + WSS in production, HSTS preload, CORS allow-list.
- **AuthN**: JWT (HS256) with `iss` / `aud` claims, 8-hour TTL, hardened
  secret check at startup. WebSocket connections require a JWT.
- **AuthZ**: 4 roles (`admin`, `doctor`, `caregiver`, `patient`) backed by:
  - express-level `requireRole` middleware,
  - express-level `requirePatientAccess` middleware (with admin bypass),
  - **Postgres Row-Level Security** policies on every patient-scoped table,
    enforced by `app.role`, `app.user_id`, `app.patient_id` session vars
    set per request.
- **Passwords**: `bcryptjs` cost 12; policy = 12+ chars and 3 of 4 classes;
  duplicate-email check; constant-time-ish login (always runs bcrypt).
- **Privilege escalation**: public `/auth/register` is hard-coded to
  `role=patient`. Privileged users are created only by an admin via
  `POST /admin/users`.
- **Rate limiting**: `express-rate-limit` — 30 auth req / 15 min and
  600 req / min globally.
- **Headers**: `helmet` defaults + HSTS in production.
- **Audit log**: all auth events (login / login_failed / register / logout)
  and admin actions (`user_created`, `access_granted`) are written to
  `audit_logs` with `ip` and `user-agent`.
- **Secrets**: `.env*` files are gitignored; `.env.example` ships
  documented placeholders only.
- **Device ingestion**: pre-shared `x-device-key` header, looked up in
  `devices.api_key`. Replace per-device in production and rotate.

---

## 7. Running without Docker

### Backend

```bash
cd backend
npm install
cp .env.example .env   # set DB_HOST=localhost
npm run seed
npm run dev            # http://localhost:4000
```

### Worker

```bash
cd worker
python -m venv .venv
source .venv/bin/activate ##Linux/macOS
.\.venv\Scripts\Activate.ps1 ##windows
pip install -r requirements.txt
cp .env.example .env   # set DB_HOST=localhost
uvicorn app:app --host 0.0.0.0 --port 5001
```

### Frontend

```bash
cd frontend
npm install
cp .env.example .env
npm run dev            # http://localhost:3000
```

---

## 8. Verification checklist

- [ ] `curl http://localhost:4000/health` returns `{ ok: true }`.
- [ ] `npm run smoke` (in `backend/`) prints `Smoke test passed.`.
- [ ] Login as patient → `/patient` shows live vitals after
      `npm run demo:ingest`.
- [ ] Login as doctor → `/clinician` lists assigned patients.
- [ ] Login as caregiver → `/caregiver` lists loved ones.
- [ ] Login as admin → `/admin` shows metrics, audit log, user list.
- [ ] Register a new account → role is `patient`; cannot escalate.
- [ ] WebSocket without a token is rejected (`4401 unauthorized`).

---

## 9. Hardware references

- `BOM_RingModule_Ring Schematic_2026-05-16.xlsx` — ring module BoM
- `BOM_WristModule_Wrist Schematic_2026-05-22.xlsx` — wrist module BoM
- `SCH_Ring Schematic_2026-05-16.pdf` — ring schematic
- `SCH_Wrist Schematic_2026-05-21.pdf` — wrist schematic
- `PROJECT_PROPOSAL_2008024.pdf` — original project proposal
