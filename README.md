# Smart Health Monitoring Platform

End-to-end reference stack for a wearable health-monitoring product:

```
Ring  ─┐
       │  BLE / serial
Wrist ─┴──► nginx (TLS) ──► Backend (Express + Postgres) ──► Worker (FastAPI + HF/OpenAI)
                  │
                  ├── REST + WebSocket ──► Browser (Next.js dashboard)
                  └── HTTPS / WSS only public surface
```

| Service   | Tech                                          | Default port |
| --------- | --------------------------------------------- | ------------ |
| `nginx`   | nginx 1.27 (TLS termination, prod profile)    | 80 / 443     |
| `db`      | PostgreSQL 16 + `pgvector`                    | 5432         |
| `backend` | Node.js 20 + Express + `ws`                   | 4000         |
| `worker`  | Python 3.10 + FastAPI + HuggingFace/OpenAI    | 5001         |
| `frontend`| Next.js 14 (App Router)                       | 3000         |

> See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full system
> architecture, data flows, threat model, and tech-choice rationale.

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
docker compose exec backend npm run seed   # first run: creates demo data
docker compose exec backend npm run smoke  # end-to-end smoke test
```

Open the dashboard at <http://localhost:3000> and sign in.

### Production mode with nginx + TLS

```bash
./nginx/dev-cert.sh                    # local self-signed cert (or mount real Let's Encrypt certs)
docker compose \
  -f docker-compose.yml \
  -f docker-compose.prod.yml \
  up --build
```
#### In Windows PowerShell
```bash
./nginx/dev-cert.sh                    # local self-signed cert (or mount real Let's Encrypt certs)
docker compose `
  -f docker-compose.yml `
  -f docker-compose.prod.yml `
  up --build
```
Now only nginx is reachable from the host (ports 80 + 443). Backend,
frontend, worker, and db talk over the internal Docker network.

Open <https://localhost/> and accept the self-signed cert.

In real deployments, run `certbot` and mount the resulting
`fullchain.pem` + `privkey.pem` into `nginx/certs/`.

See [`nginx/README.md`](nginx/README.md) for full TLS setup details.

### Demo credentials (development only)

| Role      | Email                | Password           |
| --------- | -------------------- | ------------------ |
| admin (owner) | admin@demo.local     | `AdminDemo!2026`  |
| doctor    | doctor@demo.local    | `DoctorDemo!2026` |
| caregiver | caregiver@demo.local | `CareDemo!2026`   |
| patient   | patient1@demo.local  | `PatientDemo!2026`|

> **Rotate every credential before any non-local deployment.**

### If login shows "Invalid credentials"

This happens when the DB was seeded with old passwords from a previous version.
Fix it by force-reseeding:

```bash
docker compose exec backend npm run seed -- --force
```

This drops all demo data and re-creates it with the correct passwords above.

---

## 3. Project layout

```
backend/    Express API + WebSocket, PostgreSQL access, RLS context
  src/
    routes/        # auth, admin, patients, clinicians, ingest
    auth.js        # JWT, RBAC, password policy, audit log
    db.js          # pg Pool + per-request RLS context
    ws.js          # JWT-authenticated WebSocket hub
  sql/schema.sql   # tables, indexes, RLS policies, RAG tables
  scripts/         # seed, smoke_test, demo_ingest
worker/     FastAPI AI service (vitals analysis, chat, RAG with PDF)
frontend/   Next.js role-aware dashboard (login, register, role pages)
docker-compose.yml
```

---

## 4. Architecture answers (FAQ)

> For full diagrams (system overview, data flows, ER diagram) and the
> rationale behind each tech choice, see
> [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

### 4.1 Which database is used? Where is the data?

**PostgreSQL 16** with the **`pgvector`** extension. It runs as the `db`
service in `docker-compose.yml`, image `pgvector/pgvector:pg16`. Persistent
data lives in the named Docker volume `db_data`
(`/var/lib/postgresql/data` inside the container).

To inspect it:

```bash
# list every table
docker compose exec db psql -U app -d health -c "\dt" #to quit use "\q"

# row counts
docker compose exec db psql -U app -d health -c "SELECT relname, n_live_tup FROM pg_stat_user_tables ORDER BY relname;"


# sample rows
docker compose exec db psql -U app -d health -c "SELECT id, display_name, created_at FROM patients LIMIT 5;"
```

The schema lives in [`backend/sql/schema.sql`](backend/sql/schema.sql) and
includes Row-Level Security (RLS) policies on every patient-scoped table.

**How is the database updated?** The backend calls `withUser(req.user, fn)`
or `withService(fn)` which opens a transaction, sets RLS session variables
(`app.role`, `app.user_id`, `app.patient_id`), runs queries, and commits.
Device ingestion writes `vitals_raw` + `vitals_derived`; the worker writes
`alerts`, `ai_insights`, and `chat_messages`.

**Database visualization** is available in the Admin dashboard → "Database"
tab, or via `GET /admin/db-status` (requires admin token).

### 4.2 Which protocol — HTTPS or TCP? What is WSS?

| Protocol | Where used | Notes |
|----------|-----------|-------|
| **HTTP/HTTPS** | REST API (frontend ↔ backend) | JSON over HTTP/1.1. Use HTTPS in production. |
| **WebSocket (WS/WSS)** | Live vitals + alerts push | Persistent bidirectional connection. |
| **PostgreSQL wire** | Backend/worker ↔ DB (internal) | TCP, never exposed publicly. |

**What is WSS?**

WSS = **WebSocket Secure**. It is the encrypted version of WebSocket, just
like HTTPS is the encrypted version of HTTP.

- `ws://localhost:4000` — unencrypted WebSocket (development only)
- `wss://yourdomain.com` — encrypted WebSocket (production)

**How WebSocket works in this project:**

1. The frontend opens a WebSocket connection: `new WebSocket("ws://localhost:4000/?token=JWT_HERE")`
2. The backend verifies the JWT. If invalid → connection closed with `4401`.
3. The client sends `{"type": "subscribe", "patientId": "xxx"}`.
4. The backend checks RBAC (is this user allowed to see this patient?).
5. When new vitals arrive (via `/ingest`), the backend broadcasts to all
   subscribers of that patient in real-time.

**For production**, put a TLS-terminating reverse proxy (nginx, Cloudflare,
AWS ALB) in front that handles `https://` and upgrades `wss://` connections.
The backend behind the proxy still speaks plain `http://` and `ws://`.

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
access-grant management, AI configuration, and database visualization.

### 4.6 What about a "get-token" endpoint?

There is no `/get-token` endpoint. Tokens are obtained only via
`POST /auth/login` or `POST /auth/register`. The frontend stores the JWT
under `localStorage["shm.token"]` and clears it on sign-out.

---

## 5. What is the Worker? Why is it called "Worker"?

The **worker** is a Python (FastAPI) microservice that handles all
**AI/ML-intensive work**:

- **Vitals Analysis** (`POST /analyze`): Checks heart rate, SpO2,
  temperature against thresholds; generates alerts and AI insights.
- **Simple Chat** (`POST /chat`): Patient health assistant using
  conversation history + vector similarity search.
- **RAG Chat** (`POST /rag/chat`): Isolated chat sessions with PDF
  knowledge. Each "New Chat" is completely independent — no access to
  previous chat histories or documents.
- **PDF Ingestion** (`POST /rag/upload-pdf`): Splits PDFs into chunks,
  embeds them, and stores in `rag_documents` scoped to one chat.
- **AI Configuration** (`GET/POST /rag/config`): Admin-configurable
  models and tokens.

**Why "worker"?** It's named "worker" because it performs the
computationally heavy work (ML inference, embedding generation) separately
from the main API server, following the **worker pattern** common in
distributed systems. This keeps the backend (Express) lightweight and
responsive for HTTP/WebSocket traffic.

**The worker is NOT a public-facing service.** Only the backend calls it
internally via `AI_WORKER_URL` (defaults to `http://worker:5001` inside
Docker). Users never hit it directly.

---

## 6. Configuration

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

## 7. Data security

See [SECURITY.md](SECURITY.md) for the full posture. In summary:

- **Transport**: HTTPS + WSS in production, HSTS preload, CORS allow-list.
- **AuthN**: JWT (HS256) with `iss` / `aud` claims, 8-hour TTL, hardened
  secret check at startup. WebSocket connections require a JWT.
- **AuthZ**: 4 roles (`admin`, `doctor`, `caregiver`, `patient`) backed by
  express-level RBAC + Postgres Row-Level Security policies.
- **Passwords**: `bcryptjs` cost 12; policy = 12+ chars and 3 of 4 classes.
- **Rate limiting**: 30 auth req / 15 min, 600 req / min globally.
- **Audit log**: all auth events + admin actions with IP and user-agent.
- **RAG isolation**: each chat session's documents and messages are strictly
  isolated — a "New Chat" has zero access to previous histories.

---

## 8. Running without Docker (local dev)

### Common issues and fixes

#### Issue: `EADDRINUSE: address already in use :::3000`

Another process is already using port 3000. Fix:

```powershell
# Windows PowerShell: find and kill the process
netstat -ano | findstr :3000
taskkill /PID <PID> /F

# Or use a different port:
npx next dev -p 3001
```

#### Issue: `ERR_ADDRESS_INVALID` when opening `http://0.0.0.0:5001/`

`0.0.0.0` means "listen on all network interfaces" — it's a **server-side
bind address**, not a URL you open in a browser. Use `http://localhost:5001`
instead. The worker's health check:

```bash
curl http://localhost:5001/health
# => {"ok": true, "service": "worker"}
```

#### Issue: `DB_HOST` when running outside Docker

Inside Docker, services reference each other by container name (`db`,
`worker`, `backend`). When running locally (without Docker), change `.env`:

```
DB_HOST=localhost          # NOT 'db'
AI_WORKER_URL=http://localhost:5001   # NOT 'http://worker:5001'
```

### Backend

```bash
cd backend
npm install
cp .env.example .env       # edit: DB_HOST=localhost
npm run seed               # or: npm run seed -- --force
npm run dev                # http://localhost:4000
```

### Worker

```bash
cd worker
python -m venv .venv
# Linux/Mac: source .venv/bin/activate
# Windows:   .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env       # edit: DB_HOST=localhost
uvicorn app:app --host 0.0.0.0 --port 5001
# Access at: http://localhost:5001  (NOT 0.0.0.0)
```

### Frontend

```bash
cd frontend
npm install
cp .env.example .env
npm run dev                # http://localhost:3000
```

> **Note:** Next.js is pinned to 14.2.32 to clear earlier security
> advisories. Run `npm audit` to verify there are no new findings before
> a release.

---

## 9. RAG Chat Architecture

The platform includes a full RAG (Retrieval-Augmented Generation) system
powered by PostgreSQL + pgvector:

### Database Tables

| Table | Purpose |
|-------|---------|
| `ai_config` | Model settings (embedding model, chat model, HF token) |
| `rag_chats` | Individual chat sessions (isolated per user) |
| `rag_chat_messages` | Messages per chat session (conversation memory) |
| `rag_documents` | PDF text chunks + vector embeddings (per chat) |

### How it works

1. **New Chat**: Creates an isolated session. No access to other chats.
2. **PDF Upload**: PDF is extracted → split into ~500-char chunks →
   each chunk embedded via HuggingFace → stored in `rag_documents` with
   `chat_id` scope.
3. **Query**: User message is embedded → cosine similarity search against
   ONLY this chat's documents → relevant chunks retrieved.
4. **Memory**: Last 10 messages from this chat provide conversational
   context. Other chats are invisible.
5. **Response**: LLM receives system prompt + PDF context + conversation
   history → generates answer.

### AI Models (configurable via Admin → AI Config)

- **Embedding**: `BAAI/bge-large-en-v1.5` (1024 dimensions)
- **Chat LLM**: `meta-llama/Llama-3.1-8B-Instruct`
- **Provider**: Hugging Face Inference API (or OpenAI as fallback)
- **Token**: Set via Admin panel (stored encrypted-at-rest in `ai_config`)

---

## 10. Verification checklist

- [ ] `curl http://localhost:4000/health` returns `{ ok: true }`.
- [ ] `npm run smoke` (in `backend/`) prints `Smoke test passed.`.
- [ ] Login as patient → `/patient` shows live vitals + chatbot icon.
- [ ] Login as doctor → `/clinician` shows patient detail with vitals history.
- [ ] Login as caregiver → `/caregiver` lists loved ones.
- [ ] Login as admin → `/admin` shows metrics, usage analytics, DB status,
      AI config, and user management.
- [ ] Register a new account → role is `patient`; cannot escalate.
- [ ] WebSocket without a token is rejected (`4401 unauthorized`).

---

## 11. Hardware references

- `BOM_RingModule_Ring Schematic_2026-05-16.xlsx` — ring module BoM
- `BOM_WristModule_Wrist Schematic_2026-05-22.xlsx` — wrist module BoM
- `SCH_Ring Schematic_2026-05-16.pdf` — ring schematic
- `SCH_Wrist Schematic_2026-05-21.pdf` — wrist schematic
- `PROJECT_PROPOSAL_2008024.pdf` — original project proposal
