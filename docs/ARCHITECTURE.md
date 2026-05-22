# Architecture

This document describes how the Smart Health Monitoring Platform is put
together, why each major piece was chosen over its alternatives, and how
data flows through the system end-to-end.

The diagrams use [Mermaid](https://mermaid.js.org/) and render directly on
GitHub.

---

## 1. System overview

```mermaid
flowchart LR
  subgraph Wearables
    Ring[Ring Module<br/>SpO2 + temp]
    Wrist[Wrist Module<br/>HR + motion + steps]
    Ring -- BLE --> Wrist
  end

  Wrist -- HTTPS / device API key --> Nginx

  subgraph Edge
    Nginx[nginx<br/>TLS termination<br/>reverse proxy]
  end

  Browser[Browser<br/>Next.js client] -- HTTPS / WSS --> Nginx

  subgraph Application
    Backend[Express API<br/>+ ws WebSocket]
    Worker[FastAPI worker<br/>RAG + analyze]
    Frontend[Next.js dashboard]
  end

  subgraph Data
    DB[(PostgreSQL 16<br/>+ pgvector + RLS)]
  end

  subgraph External
    HF[Hugging Face<br/>Inference API]
  end

  Nginx -- /api/* --> Backend
  Nginx -- /ws --> Backend
  Nginx -- / --> Frontend
  Backend <--> DB
  Worker <--> DB
  Backend -- internal HTTP --> Worker
  Worker -- HTTPS --> HF
```

### Why this shape

- **Single public entrypoint (nginx).** Centralises TLS, HSTS, CSP, rate
  limit hooks, and access logs. Backend and frontend speak plain HTTP on
  the internal network and never see TLS material.
- **API and AI separated.** The Express backend stays small and synchronous
  (auth, RBAC, REST, WebSocket). All ML / heavy work lives in a Python
  service. They scale independently.
- **One database.** Multi-tenant patient data, RAG documents, and audit log
  all live in PostgreSQL with row-level security. Operationally simpler
  than running a separate vector DB; pgvector handles the search workload.
- **External LLMs are optional.** The worker has graceful fallbacks so the
  full stack runs without HuggingFace or OpenAI credentials.

---

## 2. Tech choices vs. alternatives

| Layer | Choice | Alternatives considered | Why we picked it |
|-------|--------|--------------------------|------------------|
| **Reverse proxy** | nginx | Caddy, Traefik, HAProxy, AWS ALB | Battle-tested, smallest image, every operator already knows it. WebSocket upgrade and OCSP stapling work out of the box. |
| **Backend lang** | Node.js + Express | Go, Java/Spring, Python/FastAPI | Same language as the frontend (less context-switching), strong ecosystem for JWT/RBAC/WS, easy to containerise. |
| **WebSocket** | `ws` | Socket.IO, SSE | We do not need fallbacks or rooms; raw WebSocket is the simplest contract and works through any proxy. |
| **AuthN** | JWT (HS256) | Sessions + cookies, OAuth/OIDC | Stateless across replicas, no server-side session store, fits the SPA model. JWT signed with strong secret + `iss`/`aud` claims. |
| **AuthZ** | RBAC + Postgres RLS | Application-only checks, attribute-based access | Defence-in-depth: even a SQL bug in app code cannot leak another patient's data because RLS rejects the row server-side. |
| **DB** | PostgreSQL 16 + pgvector | MySQL, MongoDB, DynamoDB, Pinecone, Weaviate | One engine for relational + vector. RLS, JSONB, and `pgvector` cover everything we need. No second database to back up, monitor, or learn. |
| **Worker** | Python + FastAPI | Node.js worker, Java, Rust | Python wins on AI/ML library coverage (`pypdf`, `numpy`, OpenAI SDK, HF clients). FastAPI gives Pydantic validation and async I/O. |
| **Embeddings** | HF `BAAI/bge-large-en-v1.5` (1024-d), OpenAI fallback | Sentence-Transformers locally, Cohere | BGE-large is open-weight, top-tier MTEB scores, served by HF without local GPU. Switchable from the admin UI. |
| **LLM** | HF `meta-llama/Llama-3.1-8B-Instruct`, OpenAI fallback | Local Ollama, Mistral 7B | Llama 3.1 8B Instruct is strong for medical-style Q&A and is served on the HF router with an OpenAI-compatible endpoint. |
| **Frontend** | Next.js 14 App Router | Vite + React, Remix, plain CRA | App Router gives RSC where useful, easy SSR for SEO of marketing pages, route-based code splitting, and same-origin API calls when behind nginx. |
| **Container orchestration** | Docker Compose | Kubernetes, ECS, Nomad | Compose is the right tool for one-machine demos and small deployments. Migration to Kubernetes is straightforward; the service boundaries map 1:1 to deployments. |
| **Logging** | morgan (HTTP) + console | Pino + Loki, ELK | Local stdout is enough for the demo. The format is JSON-friendly so it can be shipped later. |

---

## 3. Layered architecture

```mermaid
flowchart TB
  subgraph "Presentation"
    UI["Next.js pages\n(/login, /patient,\n/clinician, /admin)"]
    Comp["RoleGuard, Topbar,\nfetch helpers"]
  end

  subgraph "Edge"
    NX["nginx\nTLS, HSTS, CSP,\nrate-limit hints"]
  end

  subgraph "API"
    Auth["Auth routes\nJWT, bcrypt, rate-limited"]
    Patients["Patient routes\nrequirePatientAccess"]
    Admin["Admin routes\nmetrics, usage, RAG config"]
    Ingest["Ingest route\nx-device-key"]
    WS["WebSocket hub\nJWT + per-subscribe RBAC"]
  end

  subgraph "AI"
    Analyze["/analyze\nrule-based alerts"]
    Chat["/chat\nshort-term memory"]
    RAG["/rag/*\nPDF chunk + cosine"]
  end

  subgraph "Data"
    PG[("PostgreSQL\n+ pgvector\n+ RLS")]
  end

  UI --> Comp --> NX
  NX --> Auth
  NX --> Patients
  NX --> Admin
  NX --> Ingest
  NX --> WS

  Patients --> Analyze
  Patients --> Chat
  Patients --> RAG
  Auth --> PG
  Patients --> PG
  Admin --> PG
  Ingest --> PG
  WS --> PG
  Analyze --> PG
  Chat --> PG
  RAG --> PG
```

### Trust boundaries

| Boundary | Who is on each side | What protects it |
|----------|--------------------|------------------|
| Internet ↔ nginx | Anyone vs. our nodes | TLS 1.2/1.3, HSTS, CORS allow-list, rate limits |
| nginx ↔ backend | Public traffic vs. our service | `app.set("trust proxy", 1)` + `X-Forwarded-*` headers |
| Backend ↔ worker | Authenticated REST vs. internal AI | Worker only reachable via Docker network in prod (`docker-compose.prod.yml` drops the host port) |
| Backend ↔ DB | Backend pool vs. DB | Connection limited (max=20), per-request RLS context (`app.role`, `app.user_id`, `app.patient_id`) |
| User ↔ user inside DB | Patient A vs. patient B | RLS USING clause: only `patient_access` rows or `app.role IN ('service','admin')` see other patients' data |
| Chat session ↔ chat session | RAG chat XYZ vs. RAG chat ABC | Per-`chat_id` filter + RLS policy on `rag_documents`, `rag_chat_messages` |

---

## 4. Key request flows

### 4.1 Login

```mermaid
sequenceDiagram
  autonumber
  participant U as Browser
  participant N as nginx
  participant B as Backend (/auth/login)
  participant D as Postgres

  U->>N: POST /api/auth/login {email,password}
  N->>B: POST /auth/login (X-Forwarded-For added)
  B->>D: SELECT * FROM users WHERE lower(email)=...
  D-->>B: row (or none)
  Note over B: bcrypt.compare always runs<br/>(constant-ish time, no enumeration)
  B->>D: INSERT audit_logs (auth.login or auth.login_failed)
  B-->>N: 200 {token, user} or 401
  N-->>U: same
  Note over U: stores token under shm.token,<br/>navigates to homeForRole(role)
```

### 4.2 Realtime vitals

```mermaid
sequenceDiagram
  autonumber
  participant W as Wrist module
  participant N as nginx
  participant B as Backend
  participant D as Postgres
  participant Wkr as Worker
  participant UI as Browser

  W->>N: POST /api/ingest {raw, derived}<br/>x-device-key: KEY
  N->>B: forward
  B->>D: lookup device by api_key (RLS=service)
  B->>D: insert vitals_raw + vitals_derived
  par broadcast to live subscribers
    B-->>UI: ws push {type:'vitals', data}
  and notify worker
    B->>Wkr: POST /analyze {patient_id}
    Wkr->>D: SELECT latest vitals (RLS=service)
    Wkr->>D: INSERT alerts + ai_insights
    Wkr-->>B: alerts list
    B-->>UI: ws push {type:'alert', data} (per alert)
  end
```

### 4.3 RAG chat (PDF upload + isolated session query)

```mermaid
sequenceDiagram
  autonumber
  participant UI as Browser
  participant N as nginx
  participant B as Backend
  participant Wkr as Worker
  participant HF as Hugging Face
  participant D as Postgres

  Note over UI: User clicks "New Chat"
  UI->>N: POST /api/patients/:id/rag/new-chat
  N->>B: forward
  B->>Wkr: POST /rag/new-chat
  Wkr->>D: INSERT rag_chats
  Wkr-->>B: {chat_id}
  B-->>UI: {chat_id}

  Note over UI: User uploads PDF
  UI->>N: POST /api/patients/:id/rag/upload-pdf<br/>multipart {chat_id, file}
  N->>B: forward
  B->>B: multer parses 8MB cap, validates pdf MIME
  B->>Wkr: re-emits multipart to /rag/upload-pdf
  Wkr->>Wkr: pypdf.extract + chunk(500, overlap=50)
  loop per chunk
    Wkr->>HF: embed(chunk) [bge-large-en-v1.5]
    HF-->>Wkr: vector(1024)
    Wkr->>D: INSERT rag_documents (chat_id, vector)
  end
  Wkr-->>B: {chunks: N, skipped: M}
  B-->>UI: {chunks, skipped}

  Note over UI: User asks a question
  UI->>N: POST /api/patients/:id/rag/chat {chat_id, message}
  N->>B: forward
  B->>Wkr: POST /rag/chat
  Wkr->>D: INSERT rag_chat_messages (user)
  Wkr->>HF: embed(question)
  Wkr->>D: ORDER BY embedding <=> q_emb LIMIT 5<br/>WHERE chat_id = THIS_CHAT
  D-->>Wkr: relevant chunks (only this chat)
  Wkr->>D: SELECT last 10 messages WHERE chat_id = THIS_CHAT
  Wkr->>HF: chat.completions(messages, system + context)
  HF-->>Wkr: assistant reply
  Wkr->>D: INSERT rag_chat_messages (assistant)
  Wkr-->>B: {reply}
  B-->>UI: {reply}
```

### 4.4 Why isolation works

The RLS policy on `rag_documents` and `rag_chat_messages` requires either
`current_setting('app.role') IN ('service','admin')` (only the worker and
admin), or `chat_id` to belong to a `rag_chats` row owned by the current
user. The query inside `find_relevant_chunks` further filters by
`chat_id = $1`, so even if RLS were misconfigured the cross-chat join is
impossible. This is the **defence-in-depth pattern**: at least two
independent checks protect every read.

---

## 5. Database schema (data layer)

```mermaid
erDiagram
  orgs ||--o{ patients : has
  orgs ||--o{ users : has
  patients ||--o{ devices : owns
  patients ||--o{ vitals_raw : produces
  patients ||--o{ vitals_derived : produces
  patients ||--o{ alerts : has
  patients ||--o{ ai_insights : has
  users ||--o{ patient_access : grants
  patients ||--o{ patient_access : grants
  users ||--o{ audit_logs : "actor"
  users ||--o{ rag_chats : "owns"
  rag_chats ||--o{ rag_chat_messages : has
  rag_chats ||--o{ rag_documents : has
  patients ||--o{ chat_sessions : "(legacy)"
  chat_sessions ||--o{ chat_messages : has
  chat_messages ||--o{ chat_embeddings : has
```

Patient-scoped tables (`patients`, `devices`, `vitals_*`, `alerts`,
`ai_insights`, `chat_sessions`, `chat_messages`, `chat_embeddings`,
`rag_chats`, `rag_chat_messages`, `rag_documents`) all have RLS enabled.
Bypass roles are `service` (workers and seed scripts) and `admin` (system
owner). Every query opens a transaction, sets `app.role`, `app.user_id`,
`app.patient_id`, runs the work, and commits — see
[`backend/src/db.js`](../backend/src/db.js).

---

## 6. Threat model summary

| Threat | Mitigation |
|--------|-----------|
| Brute-force / credential stuffing | `express-rate-limit` 30 req / 15 min on `/auth/*`; bcrypt cost 12; 12-char / 3-class password policy |
| User enumeration via timing | Login always runs `bcrypt.compare` even when the email doesn't exist |
| Privilege escalation | `/auth/register` is hard-coded to `role=patient`; admins are created only via `/admin/users` (admin-only) |
| Cross-tenant data leak | RLS policies on every patient-scoped table; admin only via `app.role` context |
| WebSocket abuse | Connection requires JWT (`?token=` or `Sec-WebSocket-Protocol`); `subscribe` checks RBAC server-side |
| CSRF | API uses `Authorization: Bearer` (not cookies). When behind nginx the SPA + API share an origin so even cookie attacks are limited. |
| Unencrypted transport | nginx forces HTTPS, sends HSTS preload header |
| Stack-trace leakage | Express error handler returns generic 500; details only in stdout logs |
| Long-running upstream | `fetchWithTimeout()` everywhere the backend calls the worker; bounded `pg.Pool` connection budget |
| Memory exhaustion via uploads | `multer` 8 MB cap on backend, `MAX_BYTES = 10 MB` ceiling in worker |
| Embedding model swap breaks DB writes | Worker checks dimension before insert and skips with a log line instead of crashing |
| `0.0.0.0` bind / wrong env on local dev | README documents `localhost` vs `0.0.0.0`, `db` vs `localhost` for `DB_HOST` |

See [`SECURITY.md`](../SECURITY.md) for the full posture.

---

## 7. Deployment topology

```mermaid
flowchart LR
  subgraph "Public"
    User
    Wearable
  end

  subgraph "Host (Linux VM)"
    direction TB
    NX["nginx\n:80, :443"]
    BE["backend\n:4000 (internal)"]
    FE["frontend\n:3000 (internal)"]
    Wkr["worker\n:5001 (internal)"]
    DB["postgres\n:5432 (internal)"]
  end

  subgraph "Block storage"
    Volume["db_data volume"]
  end

  Volume --- DB

  User -- HTTPS/WSS --> NX
  Wearable -- HTTPS --> NX
  NX --> FE
  NX --> BE
  BE --> Wkr
  BE --> DB
  Wkr --> DB
```

Production deploy uses the prod overlay:

```bash
./nginx/dev-cert.sh                # local self-signed
docker compose \
  -f docker-compose.yml \
  -f docker-compose.prod.yml \
  up --build
```

The overlay (a) adds `nginx`, and (b) sets `ports: !reset null` on the
backend, frontend, worker and db services so only nginx (80/443) is
reachable from the host.

---

## 8. Where to look in the code

| Concern | File |
|---------|------|
| nginx config | [`nginx/nginx.conf`](../nginx/nginx.conf) |
| Compose (dev) | [`docker-compose.yml`](../docker-compose.yml) |
| Compose (prod overlay) | [`docker-compose.prod.yml`](../docker-compose.prod.yml) |
| Schema + RLS | [`backend/sql/schema.sql`](../backend/sql/schema.sql) |
| RLS context per request | [`backend/src/db.js`](../backend/src/db.js) |
| Auth (JWT, password policy) | [`backend/src/auth.js`](../backend/src/auth.js) |
| Public registration | [`backend/src/routes/auth.js`](../backend/src/routes/auth.js) |
| Patient & RAG endpoints | [`backend/src/routes/patients.js`](../backend/src/routes/patients.js) |
| Admin endpoints | [`backend/src/routes/admin.js`](../backend/src/routes/admin.js) |
| WebSocket hub | [`backend/src/ws.js`](../backend/src/ws.js) |
| AI provider abstraction | [`worker/ai.py`](../worker/ai.py) |
| RAG worker logic | [`worker/app.py`](../worker/app.py) |
| Worker DB helpers | [`worker/db.py`](../worker/db.py) |
| Frontend session helper | [`frontend/lib/api.ts`](../frontend/lib/api.ts) |
| Role-based route guard | [`frontend/components/RoleGuard.tsx`](../frontend/components/RoleGuard.tsx) |
