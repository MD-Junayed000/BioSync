# Smart Health Monitoring Platform

Industrial-grade wearable health monitoring system with cloud-based AI assistance.  
BSc Project — Department of ETE, CUET, Bangladesh.

---

## Architecture Overview

```mermaid
---
config:
  layout: dagre
---
flowchart TB
 subgraph Hardware["🔧 Hardware Layer"]
        Ring["Ring Module\n(nRF52832)\nSpO2 | HR | Temp\nAccelerometer"]
        Wrist["Wrist Module\n(ESP32-S3)\nIMU | GNSS | Display\nBuzzer | Motor"]
  end
 subgraph Edge["🌐 Edge / TLS Termination"]
        Nginx["nginx\nHTTPS (443) | HTTP→HTTPS redirect\nWSS upgrade | Security headers"]
  end
 subgraph Application["Application Layer"]
        Backend["Express Backend\nJWT Auth | RBAC\nWebSocket Hub\nRate Limiting"]
        Worker["FastAPI Worker\nAI Analysis"]
        Frontend["Next.js 14\nApp Router | SSR\nRole-based Pages"]
  end
 subgraph Data["Data Layer"]
        PG["PostgreSQL 16\n+ pgvector\nRow-Level Security"]
        Redis["Redis"]
  end
 subgraph External["☁️ External Services"]
        HF["Hugging Face\nInference API"]
        SMTP["SMTP Provider\nGmail / SendGrid\nMailtrap (test)"]
  end
    Ring -- BLE --> Wrist
    Wrist -- "HTTPS POST\n/api/ingest\n(x-device-key)" --> Nginx
    Browser["Browser\n(Patient/Doctor/Admin)"] -- HTTPS REST\n+ WSS realtime --> Nginx
    Nginx -- /api/* → strip prefix --> Backend
    Nginx -- /ws → upgrade --> Backend
    Nginx -- / → proxy --> Frontend
    Backend <-- SQL + RLS context --> PG
    Backend -- Internal HTTP\n/analyze * --> Worker
    Worker -- Embedding + Chat\ncompletion --> HF
    Backend -- Email notifications --> SMTP
    Worker <-- SQL (service role) --> PG
    Backend <-- GET/SET cache --> Redis

    style Edge fill:#C8E6C9
    style Application fill:#FFE0B2
    style Data fill:#cccccc
```

---

## Architecture Classification: Monolith or Microservice?

### The Answer: Service-Oriented Architecture (SOA) — Neither Pure Monolith Nor Pure Microservice

This system is a **service-oriented architecture (SOA)** that sits between a monolith and a microservice system. It has **4 independently deployable services** (backend, worker, frontend, nginx) sharing **1 database** and communicating over **internal HTTP and WebSocket**.

```mermaid
flowchart LR
    subgraph "Pure Monolith"
        M["Single process\nOne codebase\nOne deployment"]
    end
    
    subgraph "This System (SOA)"
        S["4 services\n2 languages\n1 shared database\nDocker Compose deploy"]
    end
    
    subgraph "Pure Microservice"
        MS["Many services\nEach owns its DB\nEvent-driven\nIndependent deploys"]
    end
    
    M -. "More coupled" .-> S -. "More decoupled" .-> MS
    
    style S fill:#FFE0B2,stroke:#333
```

#### Why It Is NOT a Monolith

| Monolith Characteristic | This System |
|------------------------|-------------|
| Single deployable unit | ❌ 4 separate Docker containers, each with its own Dockerfile |
| Single programming language | ❌ Node.js (backend) + Python (worker) + TypeScript (frontend) |
| Single process | ❌ Each service runs its own process, restarts independently |
| Shared memory/state | ❌ Services communicate only via HTTP, WebSocket, and shared database |
| All-or-nothing scaling | ❌ Worker can be scaled independently of backend |
| Single failure domain | ❌ Worker crashing does not crash the backend or frontend |

#### Why It Is NOT a Pure Microservice

| Microservice Characteristic | This System |
|----------------------------|-------------|
| Each service owns its database | ❌ All services share ONE PostgreSQL instance |
| Event-driven communication | ❌ Synchronous HTTP calls between backend and worker |
| Independent deployment pipelines | ❌ Single `docker compose` deploys everything together |
| Service discovery / registry | ❌ Docker DNS resolves service names directly |
| Per-service data isolation | ❌ Worker reads/writes the same tables as backend |
| Circuit breakers / mesh | ❌ Simple timeout-based error handling |

#### What Makes It SOA (The Middle Ground)

1. **Separate services with clear boundaries**: Backend handles auth/REST/WS, Worker handles AI/ML, Frontend handles UI, nginx handles edge security
2. **Shared data layer**: All services access the same PostgreSQL — no data duplication, no sync issues
3. **Synchronous internal communication**: Backend calls Worker via HTTP (not message queues)
4. **Single deployment unit**: `docker compose up` brings everything together
5. **Independent restartability**: Any service can crash/restart without taking down others
6. **Mixed languages**: Uses the best language for each concern (Node for I/O, Python for AI)

---

### Complete Interaction Map: How Every Component Talks to Every Other

```mermaid
flowchart TB
    %% External actors
    Ring["🔧 Ring Module\n(nRF52832)"]
    Wrist["🔧 Wrist Module\n(ESP32-S3)"]
    Browser["🖥️ Browser\n(Patient/Doctor/Admin/Caregiver)"]
    HF["☁️ HuggingFace\nInference API"]
    SMTP["☁️ SMTP\n(Gmail/SendGrid)"]

    %% Internal services
    Nginx["nginx\n:443 / :80"]
    Backend["Express Backend\n:4000"]
    Worker["FastAPI Worker\n:5001"]
    Frontend["Next.js Frontend\n:3000"]
    PG[("PostgreSQL 16\n+ pgvector\n:5432")]
    Redis[("Redis 7\n:6379")]

    %% Hardware to Edge
    Ring -- "① BLE\n(SpO2, HR, Temp)" --> Wrist
    Wrist -- "② HTTPS POST /api/ingest\nHeader: x-device-key" --> Nginx

    %% Browser to Edge
    Browser -- "③ HTTPS REST\n(login, data, admin)" --> Nginx
    Browser -- "④ WSS /ws?token=JWT\n(real-time feed)" --> Nginx

    %% Edge to Application
    Nginx -- "⑤ HTTP /auth/*, /patients/*, /admin/*\n(strip /api/ prefix)" --> Backend
    Nginx -- "⑥ WS upgrade /ws\n(proxy_read_timeout 1h)" --> Backend
    Nginx -- "⑦ HTTP / (all other paths)\n(proxy to frontend)" --> Frontend

    %% Backend to Data
    Backend -- "⑧ SQL queries\n(connection pool max=20)\n+ RLS context per txn" --> PG
    Backend -- "⑨ GET/SET/DEL\n(vitals cache 30s, verdict 5m)" --> Redis

    %% Backend to Worker
    Backend -- "⑩ POST /analyze\n(on each vitals ingest)" --> Worker
    Backend -- "⑪ POST /health-verdict\n(on patient dashboard load)" --> Worker
    Backend -- "⑫ POST /chat\n(legacy AI chat)" --> Worker
    Backend -- "⑬ POST /rag/new-chat\n     POST /rag/chat\n     POST /rag/upload-pdf\n     GET /rag/chats/:id\n     GET /rag/messages/:id" --> Worker

    %% Worker to Data
    Worker -- "⑭ SQL queries\n(service role, bypasses RLS)\nINSERT alerts, ai_insights,\nrag_documents, rag_chat_messages" --> PG

    %% Worker to External
    Worker -- "⑮ HTTPS POST\nEmbed: api-inference.huggingface.co\nChat: router.huggingface.co/v1/chat/completions" --> HF

    %% Backend to External
    Backend -- "⑯ SMTP\n(welcome, login alert,\ncritical alert, caregiver invite)" --> SMTP

    %% Backend to Browser (push)
    Backend -. "⑰ WS push\n{type:'vitals'}\n{type:'alert'}\n{type:'chat'}" .-> Browser

    style Nginx fill:#C8E6C9
    style Backend fill:#FFE0B2
    style Worker fill:#FFE0B2
    style Frontend fill:#FFE0B2
    style PG fill:#BBDEFB
    style Redis fill:#BBDEFB
```

---

### Interaction Matrix (Who Talks to Whom)

| From → To | nginx | Backend | Worker | Frontend | PostgreSQL | Redis | HuggingFace | SMTP | Browser |
|-----------|:-----:|:-------:|:------:|:--------:|:----------:|:-----:|:-----------:|:----:|:-------:|
| **Ring/Wrist** | HTTPS | — | — | — | — | — | — | — | — |
| **Browser** | HTTPS/WSS | — | — | — | — | — | — | — | — |
| **nginx** | — | HTTP/WS | — | HTTP | — | — | — | — | — |
| **Backend** | — | — | HTTP | — | SQL | TCP | — | SMTP | WS push |
| **Worker** | — | — | — | — | SQL | — | HTTPS | — | — |
| **Frontend** | — | — | — | — | — | — | — | — | HTML/JS |

**Key observations from the matrix:**
- **nginx is the single entry point**: Nothing from the outside reaches backend, worker, or frontend directly (in production mode)
- **Backend is the orchestrator**: It talks to every other internal component (Worker, PostgreSQL, Redis, Browser via WS, SMTP)
- **Worker is focused**: It only talks to PostgreSQL (for data) and HuggingFace (for AI). It never talks to Redis, nginx, or the browser directly
- **Frontend is passive**: It only serves HTML/JS to the browser. It makes no server-side calls to other services at runtime (all API calls happen client-side through nginx)
- **No circular dependencies**: Data flows in a clear direction — Browser → nginx → Backend → Worker → HuggingFace

---

### Communication Protocols Between Services

| Connection | Protocol | Port | Auth Method | Timeout | Direction |
|-----------|----------|------|-------------|---------|-----------|
| Browser → nginx | HTTPS (TLS 1.2/1.3) | 443 | — | — | Request/Response |
| Browser → nginx | WSS | 443 | JWT in query param | 1 hour | Bidirectional persistent |
| Wrist → nginx | HTTPS | 443 | x-device-key header | — | Request/Response |
| nginx → Backend | HTTP | 4000 | X-Forwarded-For | 60s | Request/Response |
| nginx → Backend | WS | 4000 | — (upgrade) | 1 hour | Bidirectional |
| nginx → Frontend | HTTP | 3000 | — | — | Request/Response |
| Backend → Worker | HTTP | 5001 | None (internal network) | 10-120s | Request/Response |
| Backend → PostgreSQL | TCP (pg wire) | 5432 | Username/password | 5s connect | Request/Response |
| Backend → Redis | TCP (RESP) | 6379 | Optional password | 3 retries | Request/Response |
| Backend → SMTP | TCP (SMTP) | 587 | Username/password | — | Fire-and-forget |
| Backend → Browser | WS | — | JWT verified on connect | — | Server push |
| Worker → PostgreSQL | TCP (pg wire) | 5432 | Username/password | — | Request/Response |
| Worker → HuggingFace | HTTPS | 443 | Bearer token | 60-90s | Request/Response |

---

### Data Ownership and Shared State

```mermaid
flowchart TB
    subgraph PostgreSQL["PostgreSQL (Shared Database)"]
        direction TB
        BE_OWNS["Backend writes/reads:\n• users\n• patients\n• devices\n• vitals_raw\n• vitals_derived\n• patient_access\n• audit_logs\n• caregiver_invites\n• notification_prefs\n• support_messages"]
        
        W_OWNS["Worker writes/reads:\n• alerts\n• ai_insights\n• chat_sessions\n• chat_messages\n• chat_embeddings\n• rag_chats\n• rag_chat_messages\n• rag_documents\n• ai_config"]
        
        BOTH["Both read:\n• patients (display_name)\n• vitals_derived (for analysis)\n• ai_config (for provider settings)"]
    end
    
    subgraph Redis["Redis (Backend Only)"]
        direction TB
        R_KEYS["• vitals:latest:{patientId} — 30s TTL\n• ai:verdict:{patientId} — 5min TTL\n• admin:metrics — 30s TTL\n• patient:summary:{patientId} — 60s TTL\n• alerts:recent:{patientId} — 60s TTL"]
    end
    
    Backend --> BE_OWNS
    Backend --> BOTH
    Worker --> W_OWNS
    Worker --> BOTH
    Backend --> R_KEYS
    
    style PostgreSQL fill:#BBDEFB
    style Redis fill:#C8E6C9
```

**Why shared database works here (and when it would not):**
- ✅ Works: Small team, single deployment, < 100 concurrent users, services are tightly coupled in business logic
- ❌ Would NOT work: 50+ developers, independent release schedules per service, services need different consistency guarantees, or you need to scale database writes independently

---

### Failure Isolation: What Happens When Each Service Dies

| Service Down | Impact | Degradation Behavior |
|-------------|--------|---------------------|
| **nginx** | 🔴 Total outage | Nothing is reachable from outside. No mitigation possible. |
| **Backend** | 🔴 Major outage | No REST API, no WebSocket, no ingestion. Frontend serves stale pages. |
| **Worker** | 🟡 AI features unavailable | Vitals still ingest and display. Health verdicts fall back to rule-based. RAG chat returns error. |
| **Frontend** | 🟡 Dashboard unavailable | API still works for devices. WebSocket still pushes data. Devices still ingest. |
| **PostgreSQL** | 🔴 Total data outage | Nothing works. All reads/writes fail. Backend returns 500. |
| **Redis** | 🟢 Slight slowdown | All cache methods return null. App falls through to PostgreSQL. No user-visible errors. |
| **HuggingFace** | 🟢 AI fallback mode | Embeddings return null (RAG upload fails). Chat returns "demo mode" response. Verdicts use rule-based only. |
| **SMTP** | 🟢 Emails silently fail | Logs warning. No user-facing impact. All auth/data flows continue. |

---

## Complete System Flow: How It Works End-to-End

This section explains the full lifecycle of every major operation in the platform, from the moment a user or device initiates an action to the final response or UI update.

### From User Query to Response: The Complete Data Flow

#### Flow A: Patient Registration & Login

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as nginx (TLS)
    participant BE as Express Backend
    participant DB as PostgreSQL
    participant R as Redis
    participant E as Email Service

    B->>N: POST /api/auth/login (HTTPS)
    N->>N: Terminate TLS, add X-Forwarded-For
    N->>BE: POST /auth/login (strip /api/ prefix)
    BE->>BE: Validate email format + password policy<br/>(12+ chars, 3/4 character classes)
    BE->>DB: SELECT from users (RLS context = 'service')
    Note over BE: Always runs bcrypt.compare<br/>(timing-safe, prevents user enumeration)
    BE->>BE: bcrypt.compare(password, hash) — cost 12
    BE->>BE: Sign JWT (HS256, 8h TTL, iss/aud claims)
    BE->>DB: INSERT audit_log (auth.login, IP + user-agent)
    BE->>E: Fire-and-forget login alert email
    BE-->>N: 200 {token, user}
    N-->>B: HTTPS response
    B->>B: Store token in localStorage (shm.token)<br/>Navigate to role-based homepage
```

**Step-by-step breakdown:**

1. **Browser sends POST /api/auth/login or /register** to nginx over HTTPS (port 443)
2. **nginx terminates TLS**, adds `X-Forwarded-For` header with the real client IP, strips the `/api/` prefix, and forwards the plain HTTP request to the Express backend on port 4000
3. **Backend validates input**: email format check, password policy enforcement (minimum 12 characters, must contain 3 of 4 character classes: uppercase, lowercase, digit, special)
4. **Password hashing**: bcrypt with cost factor 12 for registration; on login, `bcrypt.compare` always runs even if the user does not exist (timing-safe comparison prevents user enumeration via response time differences)
5. **Database lookup**: `SELECT` from users table with the RLS context set to the `service` role (bypasses row-level security for auth operations)
6. **On success**: a JWT is signed using HS256 with an 8-hour TTL and includes `iss` (issuer) and `aud` (audience) claims. The token is returned to the browser
7. **Audit log**: an entry is inserted into `audit_logs` with the event type (`auth.login` or `auth.login_failed`), the client IP, and the user-agent string
8. **Email notification**: a fire-and-forget login alert is dispatched via nodemailer (or stubbed to the console if SMTP is not configured)
9. **Browser stores the token** in `localStorage` under the key `shm.token` and navigates the user to their role-based homepage (`/patient`, `/clinician`, `/admin`, or `/caregiver`)

---

#### Flow B: Real-Time Vitals Ingestion (Hardware to Dashboard)

```mermaid
sequenceDiagram
    participant Ring as Ring Module (nRF52832)
    participant Wrist as Wrist Module (ESP32-S3)
    participant N as nginx
    participant BE as Backend
    participant DB as PostgreSQL
    participant R as Redis
    participant W as Worker
    participant UI as Browser

    Ring->>Wrist: BLE (SpO2, HR, Temp)
    Wrist->>Wrist: Add IMU/GNSS data
    Wrist->>N: HTTPS POST /api/ingest<br/>Header: x-device-key
    N->>BE: Forward (strip /api/)
    BE->>DB: Validate device key against devices table
    BE->>DB: INSERT vitals_raw (JSONB) + vitals_derived (parsed)
    BE->>R: SET vitals:latest:{patientId} (TTL 30s)
    
    par WebSocket Broadcast
        BE-->>UI: WS {type:"vitals", data:{...}}
    and Async AI Analysis
        BE->>W: POST /analyze {patient_id}
        W->>DB: Apply thresholds + INSERT alerts
        W-->>BE: {alerts: [...]}
    end
    
    alt Alerts Generated
        BE-->>UI: WS {type:"alert", data:{...}}
    end

    Note over W: Every 5 min: ai_monitor cron<br/>re-analyzes all patients with<br/>vitals in last 24h
```

**Step-by-step breakdown:**

1. **Ring module (nRF52832)** collects SpO2, heart rate, and temperature readings from its onboard sensors
2. **Wrist module (ESP32-S3)** receives the ring data over BLE, supplements it with IMU (motion/steps) and GNSS (location) data, then posts the combined payload to `POST /api/ingest` with an `x-device-key` header for authentication
3. **nginx forwards** the request to the backend after stripping the `/api/` prefix
4. **Backend validates the device key** by checking it against the `devices` table in PostgreSQL
5. **Data is stored in two tables**:
   - `vitals_raw`: the full JSONB payload exactly as received (schema flexibility)
   - `vitals_derived`: parsed and normalized values (HR, SpO2, temperature, motion magnitude, step count) for fast querying
6. **Redis cache is updated**: the key `vitals:latest:{patientId}` is set with a 30-second TTL so dashboard loads are instant
7. **WebSocket broadcast**: the backend pushes `{type:"vitals", data:{...}}` to all browsers that have subscribed to this patient's feed
8. **Async AI analysis**: the backend calls the worker at `POST /analyze` with the patient_id
9. **Worker applies rule-based thresholds**: HR > 120 or < 45 bpm, SpO2 < 92%, Temp > 38.0C. If any threshold is breached, alerts are inserted into the `alerts` table
10. **If alerts are generated**, the backend broadcasts `{type:"alert", data:{...}}` via WebSocket to all subscribed clients
11. **Every 5 minutes**: the `ai_monitor` cron job re-analyzes all patients who have had vitals ingested in the last 24 hours, and sends email alerts for any high-severity findings

---

#### Flow C: AI Health Verdict

```mermaid
sequenceDiagram
    participant B as Browser
    participant BE as Backend
    participant R as Redis
    participant DB as PostgreSQL
    participant W as Worker
    participant HF as HuggingFace API

    B->>BE: GET /api/patients/:id/health-verdict
    BE->>R: Check cache (ai:verdict:{patientId})
    
    alt Cache Hit (< 5 min old)
        R-->>BE: Cached verdict
        BE-->>B: Return cached result
    else Cache Miss
        R-->>BE: null
        BE->>DB: Fetch latest 5 vitals + 5 alerts
        BE->>W: POST /health-verdict {vitals, patient_name}
        W->>W: Rule-based classification<br/>(stable/attention/critical)
        
        alt HuggingFace Token Configured
            W->>HF: Llama-3.1-8B-Instruct prompt
            HF-->>W: Natural-language summary
        else No AI Provider
            W->>W: Generate rule-based summary text
        end
        
        W-->>BE: {status, summary, recommendations, severity}
        BE->>R: Cache result (TTL 5 min)
        BE-->>B: Return verdict
    end
```

**Step-by-step breakdown:**

1. **Browser requests** `GET /api/patients/:id/health-verdict`
2. **Backend checks Redis** for a cached verdict at key `ai:verdict:{patientId}` (5-minute TTL)
3. **On cache hit**: the cached verdict is returned immediately (sub-millisecond)
4. **On cache miss**: the backend fetches the latest 5 vitals readings and 5 alerts from PostgreSQL
5. **Backend calls the worker** at `POST /health-verdict` with the vitals array and the patient's display name
6. **Worker performs rule-based analysis**: classifies the patient status as `stable`, `attention`, or `critical` with an associated severity level
7. **If a HuggingFace token is configured**: the worker generates a natural-language summary using Llama-3.1-8B-Instruct via the HuggingFace Inference API router
8. **Fallback**: if no AI provider is available, the worker returns a structured rule-based summary text
9. **Result is cached in Redis** with a 5-minute TTL to reduce redundant AI calls
10. **Verdict is returned to the browser** with status, summary, recommendations, severity, and timestamp

---

#### Flow D: RAG Chat with PDF Knowledge

```mermaid
sequenceDiagram
    participant B as Browser
    participant BE as Backend
    participant W as Worker
    participant DB as PostgreSQL (pgvector)
    participant HF as HuggingFace API

    Note over B,BE: Step 1: Create isolated chat session
    B->>BE: POST /rag/new-chat
    BE->>DB: INSERT rag_chats (new session)
    BE-->>B: {chat_id}

    Note over B,W: Step 2: Upload PDF knowledge
    B->>BE: POST /rag/upload-pdf (multipart, 8MB cap)
    BE->>BE: Multer validates (PDF MIME only)
    BE->>W: Forward PDF binary
    W->>W: pypdf extracts text
    W->>W: Split into 500-char chunks (50-char overlap)
    W->>HF: Embed each chunk (BAAI/bge-large-en-v1.5, 1024-dim)
    W->>DB: INSERT rag_documents (vectors scoped by chat_id)
    W-->>BE: {chunk_count}

    Note over B,HF: Step 3: Ask question with retrieval
    B->>BE: POST /rag/chat {chat_id, message}
    BE->>W: Forward question + chat_id + patient_id
    W->>HF: Embed query (same model)
    W->>DB: Cosine similarity search (<=>) top-5 chunks<br/>WHERE chat_id = this chat only
    W->>DB: Load last 10 messages from THIS chat
    W->>DB: Load patient's current vitals
    W->>W: Build prompt: system + vitals + chunks + history
    W->>HF: Llama-3.1-8B-Instruct completion
    HF-->>W: AI response
    W->>DB: Save message pair (user + assistant)
    W-->>BE: {response}
    BE-->>B: {response}
```

**Step-by-step breakdown:**

1. **User creates a new chat session** (`POST /rag/new-chat`). Each chat is completely isolated from all other chats - documents uploaded to one chat are invisible to others
2. **User uploads a PDF**: the backend's multer middleware validates the upload (8MB size cap, PDF MIME type only), then forwards the file to the worker
3. **Worker processes the PDF**:
   - `pypdf` extracts the raw text content
   - Text is split into 500-character chunks with 50-character overlap (ensures no context is lost at boundaries)
   - Each chunk is embedded using HuggingFace's BAAI/bge-large-en-v1.5 model (produces 1024-dimensional vectors)
   - Vectors are stored in the `rag_documents` table, scoped to the specific `chat_id`
4. **User asks a question**: the query is sent to the worker along with the `chat_id` and `patient_id`
5. **Retrieval step**:
   - The question is embedded using the same model
   - A cosine similarity search (`<=>` operator in pgvector) finds the top-5 most relevant chunks FROM THIS CHAT ONLY
   - The last 10 messages from this specific chat are loaded for conversation memory
   - The patient's current vitals are always included in the system prompt (regardless of whether a PDF was uploaded)
6. **Generation step**: the system prompt + relevant chunks + conversation history + vitals context are sent to Llama-3.1-8B-Instruct via the HuggingFace router
7. **Response is saved** as a message pair (user question + assistant answer) and returned to the browser

---

#### Flow E: WebSocket Real-Time Connection

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as nginx
    participant BE as Backend
    participant DB as PostgreSQL

    B->>N: WSS UPGRADE /ws?token=JWT
    N->>BE: WS UPGRADE (proxy_read_timeout 1h)
    BE->>BE: Verify JWT (same iss/aud/secret as REST)
    
    B->>BE: {type:"subscribe", patientId:"xxx"}
    BE->>DB: Check RBAC permissions
    Note over BE: admin = all patients<br/>patient = own data only<br/>doctor/caregiver = check patient_access table
    
    alt Authorized
        BE->>BE: Add socket to subscription map
        BE-->>B: {type:"subscribed", patientId:"xxx"}
    else Unauthorized
        BE-->>B: {type:"error", message:"access denied"}
    end

    loop On vitals ingest or alert
        BE-->>B: {type:"vitals", data:{...}}
        BE-->>B: {type:"alert", data:{...}}
    end

    Note over N: Connection persists<br/>(nginx proxy_read_timeout 1h)
```

**Step-by-step breakdown:**

1. **Browser opens a WebSocket connection**: `wss://host/ws?token=JWT`
2. **nginx upgrades** the HTTP connection to a WebSocket and forwards it to the backend (configured with `proxy_read_timeout` of 1 hour)
3. **Backend verifies the JWT** using the same secret, issuer, and audience claims as the REST authentication middleware
4. **Client sends a subscribe message**: `{type:"subscribe", patientId:"xxx"}`
5. **Backend checks RBAC permissions**:
   - `admin` role: can subscribe to any patient
   - `patient` role: can only subscribe to their own data
   - `doctor` or `caregiver` role: checks the `patient_access` table for an active access grant
6. **On successful subscription**: the socket is added to an internal subscription map keyed by `patientId`
7. **Backend broadcasts** to all matching subscriptions whenever vitals are ingested or alerts are generated
8. **Connection persists** for the full session (nginx enforces a 1-hour read timeout before closing idle connections)

---

### What Each Component Does

#### nginx (Edge/TLS Termination)

| Responsibility | Detail |
|---------------|--------|
| TLS termination | TLS 1.2/1.3 with modern cipher suite (ECDHE+AESGCM) |
| HTTP redirect | All port 80 traffic redirected to HTTPS (port 443) |
| WebSocket upgrade | Detects `/ws` path, sets `Upgrade` and `Connection` headers for proxying |
| Prefix stripping | Removes `/api/` prefix before forwarding to backend |
| Security headers | CSP, X-Frame-Options DENY, X-Content-Type-Options nosniff, HSTS, Referrer-Policy |
| Body size limit | `client_max_body_size 12m` (covers PDF uploads) |
| Compression | Gzip enabled for text/json/css/js responses |
| Connection pooling | Keepalive connections to upstream services (pool of 32) |

#### Express Backend (API Gateway + Business Logic)

| Responsibility | Detail |
|---------------|--------|
| JWT authentication | Verifies token on every request (except public endpoints) |
| RBAC enforcement | Role-based access control: admin, doctor, caregiver, patient |
| Rate limiting | 30 req/15min on auth endpoints, 600 req/min general |
| Database pool | PostgreSQL connection pool (max 20 connections, 5s acquire timeout) |
| RLS context | Sets `app.role`, `app.user_id`, `app.patient_id` per transaction |
| WebSocket hub | Maintains subscription map, broadcasts events on ingest/alert |
| Device validation | Verifies `x-device-key` header against the `devices` table |
| Worker proxy | Forwards AI requests to the FastAPI worker with timeout protection (`fetchWithTimeout`) |
| Email service | Sends welcome, login alert, caregiver invite, and critical alert emails via nodemailer |
| AI monitor cron | Every 5 minutes: scans patients, triggers analysis, sends notifications |
| Audit logging | Records all auth events with IP address and user-agent |

#### FastAPI Worker (AI/ML Service)

| Responsibility | Detail |
|---------------|--------|
| Health analysis (`/analyze`) | Rule-based threshold checks on HR, SpO2, temperature |
| Health verdict (`/health-verdict`) | Classifies patient status (stable/attention/critical) with severity |
| RAG chat (`/rag/chat`) | Retrieval-augmented generation with per-chat PDF knowledge isolation |
| PDF processing (`/rag/upload-pdf`) | Text extraction via pypdf, chunking (500 char / 50 overlap), embedding |
| Embedding generation | HuggingFace BAAI/bge-large-en-v1.5 (1024-dim) with OpenAI fallback |
| Chat completion | HuggingFace Llama-3.1-8B-Instruct with OpenAI GPT-4o-mini fallback |
| Graceful degradation | Returns structured demo responses when no AI provider is configured |
| Database access | Direct PostgreSQL connection with service role (bypasses RLS for cross-patient analysis) |

#### Next.js 14 Frontend (Dashboard UI)

| Responsibility | Detail |
|---------------|--------|
| Rendering | App Router with server-side rendering for initial page loads |
| Role-based routing | Separate page trees: `/patient`, `/clinician`, `/admin`, `/caregiver` |
| Access control | `RoleGuard` component redirects unauthorized users to login |
| Real-time updates | WebSocket client subscribes to patient vitals feed, updates UI live |
| Session management | Token + user object stored in localStorage; injected into all API calls |
| API integration | Helper functions in `lib/api.ts` with automatic Bearer token injection |

#### PostgreSQL 16 + pgvector (Data Layer)

| Responsibility | Detail |
|---------------|--------|
| Relational storage | Users, patients, vitals, alerts, audit logs, access control |
| Vector storage | pgvector extension stores 1024-dim embeddings for RAG document chunks |
| Row-Level Security | Every patient-scoped table has RLS policies enforced at query time |
| RLS context | Set per-transaction to prevent cross-tenant data access even on application bugs |
| Schema flexibility | JSONB columns for raw device payloads (no schema migration needed for new sensors) |
| Performance | Indexes on `(patient_id, ts)` for fast time-series queries |

#### Redis 7 (Cache Layer)

| Responsibility | Detail |
|---------------|--------|
| Vitals cache | `vitals:latest:{patientId}` with 30s TTL, refreshed on each ingestion |
| Verdict cache | `ai:verdict:{patientId}` with 5 min TTL, reduces redundant AI calls |
| Metrics cache | `admin:metrics` with 30s TTL for dashboard stats |
| Graceful degradation | All methods return `null` when Redis is down; the app works without it |
| Persistence | `appendonly` mode for crash recovery |
| Memory management | 256MB max with `allkeys-lru` eviction policy |
| Performance | Sub-millisecond reads compared to 2-5ms PostgreSQL query latency |

---

### Alternatives Considered and Why This Architecture Wins

#### Why Node.js + Express instead of Go, Django, or Spring Boot?

| Alternative | Pros | Cons (for this project) |
|-------------|------|------------------------|
| **Go** | Faster raw throughput, compiled binary | Smaller ecosystem for web auth patterns, less library support for JWT/WebSocket/bcrypt |
| **Django** | Full-stack batteries-included | Python GIL limits WebSocket concurrency, heavier than needed |
| **Spring Boot** | Enterprise-grade, strong typing | Heavy JVM startup time, overkill for this scale, verbose boilerplate |
| **Express (chosen)** | Same language as frontend (TypeScript/JS), massive ecosystem, non-blocking I/O | Single-threaded (mitigated by async patterns) |

**Why Express wins here:**
- Same language as the frontend reduces context-switching for the development team
- Massive ecosystem for JWT (`jsonwebtoken`), WebSocket (`ws`), bcrypt, and rate-limiting
- Non-blocking I/O handles concurrent WebSocket connections efficiently without threads
- Express is minimal and unopinionated: no framework magic to debug when something goes wrong

---

#### Why Python FastAPI for the worker instead of doing AI in Node.js?

| Alternative | Pros | Cons (for this project) |
|-------------|------|------------------------|
| **Node.js worker** | Same language as backend | Poor library support for PDF extraction and embedding generation |
| **Single monolith** | Simpler deployment | AI latency (2-10s) would block REST responses for all users |
| **FastAPI (chosen)** | Python dominates AI/ML ecosystem, async I/O, Pydantic validation | Adds a second language to the stack |

**Why FastAPI wins here:**
- Python dominates the AI/ML ecosystem: pypdf, numpy, HuggingFace SDK, OpenAI SDK are all first-class
- FastAPI provides Pydantic validation + async I/O for handling concurrent embedding requests
- Separation of concerns: the backend stays fast for REST/WS while the worker handles slow AI calls
- If the worker is slow or down, the backend still serves vitals instantly (decoupled architecture)

---

#### Why PostgreSQL + pgvector instead of MongoDB + Pinecone?

| Alternative | Pros | Cons (for this project) |
|-------------|------|------------------------|
| **MongoDB** | Flexible schema, easy horizontal scaling | No RLS equivalent, eventual consistency issues for health data |
| **Pinecone/Weaviate** | Purpose-built vector search, managed service | Adds another database to operate, increases latency (network hop), costs money |
| **PostgreSQL + pgvector (chosen)** | One database for everything, ACID, RLS, relational + vector | Vector search slower than dedicated engines at >1M vectors |

**Why PostgreSQL + pgvector wins here:**
- ONE database to backup, monitor, tune, and learn (operational simplicity)
- pgvector handles cosine similarity search within the same ACID transaction as relational queries
- RLS enforces multi-tenant isolation at the database level (defense-in-depth)
- Relational model fits structured data perfectly (users, vitals, access control)
- JSONB handles semi-structured raw payloads where schema flexibility is needed
- At current scale (< 100K vectors), pgvector performance is more than sufficient

---

#### Why WebSocket instead of Server-Sent Events (SSE) or Polling?

| Alternative | Pros | Cons (for this project) |
|-------------|------|------------------------|
| **Polling (every 2s)** | Simplest implementation | 12-30 HTTP requests/min per patient, high latency, wastes bandwidth |
| **Server-Sent Events** | Built into browsers, auto-reconnect | One-directional only, needs separate endpoint for subscribe commands |
| **Socket.IO** | Rooms/namespaces, fallback transports | Unnecessary abstraction when raw WS works perfectly |
| **WebSocket (chosen)** | Bidirectional, single persistent connection, sub-100ms latency | Requires upgrade handling in proxy |

**Why WebSocket wins here:**
- Bidirectional: client can send subscribe/unsubscribe commands without new HTTP requests
- Single persistent connection per client versus 12-30 HTTP requests/min with polling
- Lower latency: data is pushed within milliseconds of ingestion
- nginx natively supports WebSocket upgrade with minimal configuration

---

#### Why Redis cache instead of in-process cache (Map) or no cache?

| Alternative | Pros | Cons (for this project) |
|-------------|------|------------------------|
| **No cache** | Simplest architecture | Every dashboard load hits PostgreSQL with 5+ queries |
| **In-process Map** | Zero latency, no extra service | Lost on restart, not shared across replicas, unbounded memory growth |
| **Redis (chosen)** | Shared across instances, survives restarts, TTL-based expiry | Adds one more service to operate |

**Why Redis wins here:**
- Shared across multiple backend instances (enables future horizontal scaling)
- Survives process restarts (appendonly persistence)
- Sub-millisecond latency versus 2-5ms PostgreSQL queries
- TTL-based expiry automatically prevents stale data
- Graceful degradation: the app works without Redis (just slower)

---

#### Why nginx instead of serving directly from Express?

| Alternative | Pros | Cons (for this project) |
|-------------|------|------------------------|
| **Direct Express** | One fewer service, simpler dev setup | Every concern (TLS, headers, gzip, timeouts) must be coded in JS |
| **Caddy** | Automatic HTTPS, simpler config | Less battle-tested for WebSocket proxying at scale |
| **nginx (chosen)** | Industry standard, C-level performance, battle-tested WebSocket upgrade | Configuration syntax has a learning curve |

**Why nginx wins here:**
- TLS termination in one place (certificates managed once)
- Security headers enforced regardless of application bugs
- WebSocket upgrade handling is battle-tested across millions of deployments
- Static file serving and gzip handled at C level (faster than Node.js)
- Future-proof: can add WAF rules, geo-blocking, or swap to Cloudflare/ALB without changing the application

---

#### Why Docker Compose instead of Kubernetes?

| Alternative | Pros | Cons (for this project) |
|-------------|------|------------------------|
| **Bare metal** | No containerization overhead | No isolation, dependency conflicts, no reproducible builds |
| **Kubernetes** | Auto-scaling, self-healing, rolling deploys | Massive operational overhead for a university/small deployment |
| **Docker Compose (chosen)** | One-command startup, health checks, restart policies | Single-machine only (sufficient for this scale) |

**Why Docker Compose wins here:**
- Correct tool for single-machine deployment and development
- All 6 services start with one command (`docker compose up`)
- Health checks + restart policies provide basic resilience
- Prod overlay pattern: same base config, different port exposure
- Migration path to Kubernetes is straightforward (each service maps to 1 deployment)

---

#### Why This is the BEST Approach Overall

```mermaid
flowchart LR
    subgraph Security["Defense-in-Depth Security"]
        TLS["TLS at Edge"]
        JWT["JWT at API"]
        RLS["RLS at Database"]
    end
    
    subgraph Degradation["Graceful Degradation"]
        R_DOWN["Redis down?<br/>App works (slower)"]
        W_DOWN["Worker down?<br/>Vitals still display"]
        AI_OFF["AI not configured?<br/>Demo mode"]
    end
    
    subgraph Separation["Clear Separation of Concerns"]
        S1["nginx = TLS + headers"]
        S2["Backend = REST + WS + auth"]
        S3["Worker = AI/ML"]
        S4["PostgreSQL = persistence"]
        S5["Redis = speed"]
    end

    TLS --> JWT --> RLS
```

1. **Defense-in-depth security**: TLS at edge + JWT at API + RLS at database = 3 independent barriers. Compromising one layer does not expose data.

2. **Graceful degradation at every layer**: Redis down? The app works, just slower. Worker down? Vitals still display instantly. AI not configured? Demo mode activates automatically.

3. **Clear separation of concerns**: Each service has ONE job and can be debugged, restarted, or scaled independently without affecting others.

4. **Minimal operational complexity**: One database (PostgreSQL), one cache (Redis), one proxy (nginx). No distributed consensus, no message brokers, no multi-region coordination.

5. **Production-ready patterns**: The architecture maps directly to cloud deployment. nginx becomes an ALB, compose services become ECS tasks or Kubernetes pods. No architectural rewrite needed.

6. **Real-time without complexity**: WebSocket push eliminates polling overhead. Worker async calls do not block API responses. Users see data within 100ms of ingestion.

7. **Privacy by design**: RLS + RBAC + per-chat isolation mean data access is enforced at every layer, not just the API. Even a SQL injection cannot access another patient's data due to row-level policies.

---

## Service Architecture & Ports

| Service | Technology | Dev Port | Prod Port | Purpose |
|---------|-----------|----------|-----------|---------|
| `nginx` | nginx 1.27 Alpine | — | 80, 443 | TLS termination, reverse proxy, security headers |
| `db` | PostgreSQL 16 + pgvector | 5432 | internal | Relational + vector data store with RLS |
| `redis` | Redis 7 Alpine | 6379 | internal | In-memory cache for vitals, verdicts, metrics |
| `backend` | Node.js 20 + Express | 4000 | internal | REST API, WebSocket, JWT auth, RBAC |
| `worker` | Python 3.10 + FastAPI | 5001 | internal | AI analysis, RAG chat, health verdicts |
| `frontend` | Next.js 14 (App Router) | 3000 | internal | Role-based dashboard UI |
| `pgadmin` | pgAdmin 4 | 5050 | 5050 | PostgreSQL GUI (always accessible) |

---

## Step-by-Step Setup Guide

### Prerequisites

- **Docker Desktop** 24+ with Docker Compose v2.24+
- **Git** (for cloning)
- **OpenSSL** (for TLS cert generation — bundled with Git on Windows)

### Step 1: Clone the Repository

```bash
git clone https://github.com/MD-Junayed000/smart_watch_bio_health_tech.git
cd smart_watch_bio_health_tech
```

### Step 2: Configure Environment Variables

```bash
# Copy example env files
cp backend/.env.example  backend/.env
cp worker/.env.example   worker/.env
cp frontend/.env.example frontend/.env
```

**Edit `backend/.env`** — Critical settings:

```env
# Generate a strong JWT secret:
# node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
JWT_SECRET=<your-64-char-hex-secret>

# Email (Gmail example — requires App Password):
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-16-char-app-password
SMTP_FROM=Smart Health Monitor <your-email@gmail.com>
```

> **Gmail App Password:** Go to https://myaccount.google.com/apppasswords → Generate → use the 16-char code as `SMTP_PASS`.

### Step 3: Generate TLS Certificates

```bash
# Linux / macOS / Git Bash on Windows:
./nginx/dev-cert.sh

# Windows PowerShell:
.\nginx\dev-cert.ps1
```

This creates self-signed certs in `nginx/certs/`. Browsers will warn about untrusted cert — accept it for local development.

### Step 4: Start All Services

**Development mode** (all ports exposed, direct access):
```bash
docker compose up --build
```

**Production mode** (only nginx + pgAdmin exposed):
```bash
# Linux / macOS / Git Bash:
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build

# Windows PowerShell:
docker compose `
  -f docker-compose.yml `
  -f docker-compose.prod.yml `
  up --build
```

### Step 5: Wait for All Services to Be Healthy

Watch the logs. You should see:
```
db-1        | database system is ready to accept connections
redis-1     | Ready to accept connections
worker-1    | Uvicorn running on http://0.0.0.0:5001
backend-1   | Backend listening on 4000 (env=development)
backend-1   | [redis] connected
frontend-1  | ✓ Ready in XXXms
nginx-1     | (starts after backend + frontend are healthy)
```

### Step 6: Seed Demo Data

```bash
docker compose exec backend npm run seed
```

### Step 7: Access the Application

| URL | Purpose |
|-----|---------|
| https://localhost/ | Dashboard (prod mode via nginx) |
| http://localhost:3000 | Dashboard (dev mode direct) |
| http://localhost:5050 | pgAdmin (database GUI) |
| http://localhost:4000/health | Backend health check |

### Step 8: Run Smoke Test

```bash
docker compose exec backend npm run smoke
```

---

## pgAdmin Setup (Database Visualization)

pgAdmin runs at **http://localhost:5050** in both dev and prod modes.

### Login Credentials
- **Email:** `admin@admin.com`
- **Password:** `admin`

### Connect to the Database

1. Open http://localhost:5050
2. Click **"Add New Server"**
3. **General tab:**
   - Name: `Smart Health DB`
4. **Connection tab:**
   - Host: `db` (Docker service name, NOT localhost)
   - Port: `5432`
   - Maintenance database: `health`
   - Username: `app`
   - Password: `app`
5. Click **Save**

You can now browse all 19+ tables, run SQL queries, and inspect pgvector indexes.

---

## Demo Credentials

| Role | Email | Password |
|------|-------|----------|
| Admin (Owner) | admin@demo.local | `AdminDemo!2026` |
| Doctor | doctor@demo.local | `DoctorDemo!2026` |
| Caregiver | caregiver@demo.local | `CareDemo!2026` |
| Patient | patient1@demo.local | `PatientDemo!2026` |

> **If login shows "Invalid credentials":** `docker compose exec backend npm run seed -- --force`

---

## Email Notification System

The platform sends emails for the following events:

| Event | Recipient | Content |
|-------|-----------|---------|
| **Registration** | New user | Welcome email with login link |
| **Login** | User | Sign-in alert with IP, device, timestamp |
| **Caregiver Invite** | Invited email | Acceptance link with 7-day expiry |
| **Critical Health Alert** | Patient | Full alert details + dashboard link |
| **Critical Health Alert** | Assigned caregiver | High-level severity only (privacy) |

### Configuration

**Stub mode (default):** When `SMTP_HOST` is empty, emails are printed to the backend log (useful for development).

**Real delivery:** Set SMTP variables in `backend/.env`:

```env
# Gmail (with App Password)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-email@gmail.com
SMTP_PASS=abcd-efgh-ijkl-mnop
SMTP_FROM=Smart Health Monitor <your-email@gmail.com>
```

Other providers: Mailtrap (testing), SendGrid, Mailgun, AWS SES.

---

## Caregiver System

### How It Works

1. **Patient invites** a caregiver by entering their email on the Patient Dashboard
2. **Email is sent** with a one-time acceptance link (expires in 7 days)
3. **Caregiver clicks the link** → sets a password (if new) or links existing account
4. **Caregiver dashboard** shows only: status (stable/needs_attention), alert counts, critical alerts
5. **Patient can revoke** access at any time from their dashboard
6. **Admin can audit** all patient↔caregiver mappings (but cannot create caregivers)

### Privacy Design

| Data | Patient sees | Caregiver sees | Doctor sees |
|------|-------------|----------------|-------------|
| Raw vitals (HR, SpO2, temp) | ✅ Full | ❌ Hidden | ✅ Full |
| Vitals history | ✅ Full | ❌ Hidden | ✅ Full |
| AI insights | ✅ Full | ❌ Hidden | ✅ Full |
| Health status | ✅ Detailed | ✅ High-level only | ✅ Detailed |
| Critical alerts | ✅ Full text | ✅ Severity only | ✅ Full text |
| Chat/RAG history | ✅ Own chats | ❌ Hidden | ❌ Hidden |

---

## AI Health Verdict System

Each patient gets an AI-generated health verdict based on their current vitals:

```
GET /patients/:id/health-verdict
```

**Response example:**
```json
{
  "status": "attention",
  "summary": "Jane Doe: Elevated heart rate (105 bpm). Monitor closely.",
  "recommendations": [
    "Monitor symptoms closely over the next hour",
    "Rest and stay hydrated",
    "Contact your doctor if symptoms worsen"
  ],
  "severity": "medium",
  "timestamp": "2026-05-23T14:30:00Z"
}
```

**How it works:**
1. Fetches latest 5 vitals readings from the database
2. Applies rule-based analysis (thresholds for HR, SpO2, temperature)
3. If AI models are configured (HF token), generates a natural-language summary
4. Caches the verdict in Redis (5 min TTL) for fast reads
5. Broadcasts critical alerts to patient + caregiver via email

---

## Protocol Explanation: HTTPS vs WSS

### Why Two Protocols?

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as nginx (TLS)
    participant BE as Backend
    participant DB as PostgreSQL

    Note over B,N: HTTPS — Request/Response (REST API)
    B->>N: HTTPS POST /api/auth/login
    N->>BE: HTTP POST /auth/login
    BE->>DB: SELECT user
    DB-->>BE: user row
    BE-->>N: {token, user}
    N-->>B: {token, user}

    Note over B,N: WSS — Persistent Bidirectional (Real-time)
    B->>N: WSS UPGRADE /ws?token=JWT
    N->>BE: WS UPGRADE (Connection kept alive)
    B->>BE: {"type":"subscribe","patientId":"xxx"}
    Note over BE: Validates RBAC, adds to subscription map
    
    loop Every vitals ingestion
        BE-->>B: {"type":"vitals","data":{...}}
        BE-->>B: {"type":"alert","data":{...}}
    end
```

### HTTPS (REST API)
- **Pattern:** Request → Response (stateless)
- **Used for:** Login, registration, fetching data, admin operations, PDF uploads
- **Direction:** Client initiates → Server responds
- **Why:** Standard HTTP is perfect for CRUD operations. Each request is independent.

### WSS (WebSocket Secure)
- **Pattern:** Persistent bidirectional connection
- **Used for:** Live vitals push, real-time alert notifications
- **Direction:** Server pushes data to client without client asking
- **Why:** Polling every second would create 60 requests/min per patient. WebSocket sends data only when there's something new — zero wasted bandwidth.

### Traffic Flow
```
Browser ──── HTTPS ────► nginx ──── HTTP ────► Backend (REST endpoints)
Browser ──── WSS  ────► nginx ──── WS   ────► Backend (WebSocket hub)
Backend ──── HTTP ────► Worker (internal, never public)
Backend ──── TCP  ────► PostgreSQL (internal)
Backend ──── TCP  ────► Redis (internal)
```

**Key insight:** nginx terminates TLS (HTTPS/WSS) on the edge. Internal services communicate over plain HTTP/WS/TCP — they never handle encryption. This is the standard "TLS termination at reverse proxy" pattern used by AWS ALB, Cloudflare, etc.

---

## Redis Caching Strategy

### Why Redis?

Without Redis, every dashboard load hits PostgreSQL:
- Latest vitals: `SELECT * FROM vitals_derived ORDER BY ts DESC LIMIT 1` 
- Patient summary: 4 queries (vitals + alerts + insights + chat)
- Admin metrics: 4 COUNT(*) queries

With Redis (in-memory, sub-millisecond reads):
- **Cache hit:** 0.1ms response time
- **Cache miss:** Falls through to PostgreSQL, result cached for next request
- **Invalidation:** On new data (ingest), relevant cache keys are deleted

### Cache Keys & TTLs

| Key Pattern | TTL | Invalidated by |
|-------------|-----|----------------|
| `vitals:latest:{patientId}` | 30s | New vitals ingestion |
| `patient:summary:{patientId}` | 60s | New vitals/alerts |
| `ai:verdict:{patientId}` | 5 min | AI monitor cron tick |
| `admin:metrics` | 30s | Time-based expiry |
| `alerts:recent:{patientId}` | 60s | New alert |

### Graceful Degradation

Redis is **optional**. If Redis is down:
- All cache methods return `null` (cache miss)
- App falls through to PostgreSQL
- No errors thrown to users
- Logs a warning for operators

```javascript
// cache.js — graceful fallback example
const get = async (key) => {
  if (!connected) return null;  // Redis down? Return cache miss.
  try { return JSON.parse(await client.get(key)); }
  catch { return null; }
};
```

---

## Rate Limiting

### Implementation

Rate limiting is implemented using `express-rate-limit` at the Express middleware level:

```javascript
// Aggressive on auth (brute-force protection)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,   // 15-minute window
  max: 30,                      // 30 requests per window per IP
  standardHeaders: true,        // RateLimit-* headers
  message: { error: "Too many auth attempts, try again later." },
});

// General API (DDoS basic protection)
const generalLimiter = rateLimit({
  windowMs: 60 * 1000,         // 1-minute window  
  max: 600,                     // 600 requests per window per IP
  standardHeaders: true,
});
```

### How It Works

1. **IP Identification:** `trust proxy = 1` means Express reads the real client IP from `X-Forwarded-For` (set by nginx)
2. **Sliding Window:** Tracks request count per IP in a rolling time window
3. **Headers Returned:** `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`
4. **429 Response:** When limit exceeded, returns JSON error (not HTML)

### Rate Limit Tiers

| Endpoint | Limit | Window | Why |
|----------|-------|--------|-----|
| `/auth/*` | 30 | 15 min | Prevents brute-force login |
| All other routes | 600 | 1 min | General DDoS protection |
| Device ingest | No extra limit | — | Devices send every 2-5s; general limit suffices |

---

## Do We Need a Message Broker?

### Current Architecture (No Broker)

```
Device → Backend → PostgreSQL + Redis + WebSocket broadcast
                → Worker (sync HTTP call per ingestion)
```

### Analysis

| Factor | Current State | When You Need a Broker |
|--------|--------------|----------------------|
| **Users** | < 1,000 concurrent | > 10,000 concurrent |
| **Ingestion rate** | 1 reading / 2-5 sec per device | > 100K events/sec total |
| **Worker coupling** | Backend waits for worker response | Worker must be independently scalable |
| **Delivery guarantee** | Best-effort (if worker down, alert lost) | Must never lose a critical alert |
| **Horizontal scaling** | Single backend instance | Multiple backend replicas |

### Verdict: **NOT NEEDED NOW, but plan for it**

For the current scale (university project, < 100 devices), the direct HTTP call pattern works perfectly:
- Simple to debug
- No additional infrastructure
- Sub-second latency

**When to add a broker (RabbitMQ or Apache Kafka):**
- When you have **> 1,000 concurrent devices** pushing data
- When you need **guaranteed delivery** (no lost critical alerts)
- When you want to **horizontally scale** backends independently
- When you need **event replay** (audit compliance)

**Recommended broker:** RabbitMQ for this use-case (simpler than Kafka, supports message acknowledgment, dead-letter queues for failed deliveries).

---

## Real-Time Data Flow

### How Vitals Reach the Dashboard

```mermaid
sequenceDiagram
    participant D as Wrist Device
    participant N as nginx
    participant B as Backend
    participant DB as PostgreSQL
    participant R as Redis
    participant W as Worker
    participant UI as Browser (Patient)

    D->>N: POST /api/ingest {vitals}<br/>Header: x-device-key
    N->>B: Forward (strip /api prefix)
    B->>DB: Validate device key
    B->>DB: INSERT vitals_raw + vitals_derived
    B->>R: Cache latest vitals (TTL 30s)
    
    par WebSocket Push
        B-->>UI: WS {"type":"vitals","data":{...}}
    and AI Analysis
        B->>W: POST /analyze {patient_id}
        W->>DB: Analyze + insert alerts
        W-->>B: {alerts: [...]}
        B-->>UI: WS {"type":"alert","data":{...}}
    end
    
    Note over UI: Dashboard updates in <100ms
```

### Key Design Decisions

1. **WebSocket > Polling:** Device sends data every 2-5 seconds. With polling, the browser would make 12-30 requests/min per patient. WebSocket: 0 requests — server pushes when data arrives.

2. **Redis cache on ingest:** When the dashboard loads (HTTP GET), it first checks Redis for the latest vitals. If cache hit → 0.1ms response. If miss → query PostgreSQL → cache result.

3. **Async AI analysis:** The `/analyze` call to the worker happens *after* the vitals are stored and broadcast. If the worker is slow/down, vitals still display instantly.

---

## Database Schema (ER Diagram)

```mermaid
erDiagram
    orgs ||--o{ patients : has
    orgs ||--o{ users : has
    patients ||--o{ devices : owns
    patients ||--o{ vitals_raw : produces
    patients ||--o{ vitals_derived : produces
    patients ||--o{ alerts : has
    patients ||--o{ ai_insights : has
    patients ||--o{ caregiver_invites : "invited for"
    users ||--o{ patient_access : grants
    patients ||--o{ patient_access : "access to"
    users ||--o{ audit_logs : "actor"
    users ||--o{ rag_chats : "owns"
    rag_chats ||--o{ rag_chat_messages : has
    rag_chats ||--o{ rag_documents : has
    patients ||--o{ chat_sessions : "(legacy)"
    chat_sessions ||--o{ chat_messages : has
```

---

## Security Controls

| Control | Implementation |
|---------|---------------|
| **TLS** | nginx terminates TLS 1.2/1.3, modern cipher suite |
| **JWT** | HS256, 8h TTL, iss/aud claims, 32+ char secret enforced |
| **Passwords** | bcrypt cost 12, 12+ chars, 3/4 character classes |
| **RLS** | Every patient-scoped table has Row-Level Security |
| **Rate Limiting** | 30 auth/15min, 600 general/min |
| **RBAC** | 4 roles (admin, doctor, caregiver, patient) |
| **Timing-safe** | Login always runs bcrypt (no user enumeration) |
| **Audit Trail** | All auth events + admin actions logged with IP/UA |
| **WebSocket Auth** | JWT required for connection + per-subscribe RBAC |
| **Input Validation** | express.json 256kb limit, multer 8MB, email/password validators |
| **Security Headers** | CSP, X-Frame-Options DENY, nosniff, referrer policy |

---

## Troubleshooting

### "ERR_CONNECTION_REFUSED" on https://localhost

**Root cause:** nginx cannot start because:
1. TLS certificates don't exist in `nginx/certs/`
2. Backend/frontend aren't healthy yet (nginx waits for them)

**Fix:**
```bash
# 1. Generate certs first
./nginx/dev-cert.sh   # or .\nginx\dev-cert.ps1 on Windows

# 2. Ensure you see both files:
ls nginx/certs/
# fullchain.pem  privkey.pem

# 3. Restart
docker compose -f docker-compose.yml -f docker-compose.prod.yml down
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build
```

### "service backend is not running"

**Root cause:** Backend failed health check or exited.

**Fix:**
```bash
# Check what's wrong
docker compose logs backend

# Common issues:
# 1. DB not ready yet → just wait, restart policy will recover
# 2. Missing .env → cp backend/.env.example backend/.env
# 3. Seed needed → docker compose exec backend npm run seed
```

### "invalid cluster node while attaching to network"

**Root cause:** Docker Desktop networking glitch (Windows/Mac).

**Fix:**
```bash
docker compose down
docker network prune -f
docker compose up --build
```

### Email not being sent

**Root cause:** `SMTP_HOST` is empty (stub mode).

**Fix:** Edit `backend/.env`:
```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-app-password
```

### pgAdmin can't connect

**Root cause:** Using `localhost` instead of Docker service name.

**Fix:** When adding a server in pgAdmin, use:
- Host: `db` (NOT `localhost`)
- Port: `5432`
- Username: `app`
- Password: `app`

---

## Hardware References

| File | Description |
|------|-------------|
| `SCH_Ring Schematic_2026-05-16.pdf` | Ring module schematic (nRF52832 + sensors) |
| `SCH_Wrist Schematic_2026-05-21.pdf` | Wrist module schematic (ESP32-S3 + peripherals) |
| `BOM_RingModule_Ring Schematic_2026-05-16.xlsx` | Ring Bill of Materials |
| `BOM_WristModule_Wrist Schematic_2026-05-22.xlsx` | Wrist Bill of Materials |
| `PROJECT_PROPOSAL_2008024.pdf` | Original project proposal |

---

## Project Layout

```
├── backend/                  # Express API + WebSocket
│   ├── src/
│   │   ├── routes/           # auth, admin, patients, clinicians, caregivers, ingest
│   │   ├── lib/              # ai_monitor, email, http, cache (Redis)
│   │   ├── auth.js           # JWT, RBAC, password policy, audit
│   │   ├── config.js         # Environment config
│   │   ├── db.js             # PostgreSQL pool + RLS context
│   │   └── ws.js             # WebSocket hub
│   ├── sql/schema.sql        # Tables, indexes, RLS policies
│   └── scripts/              # seed, smoke_test, demo_ingest
├── worker/                   # FastAPI AI service
│   ├── app.py                # Endpoints: /analyze, /health-verdict, /rag/*
│   ├── ai.py                 # HuggingFace/OpenAI abstraction
│   └── db.py                 # Worker DB helpers
├── frontend/                 # Next.js 14 dashboard
│   ├── app/                  # App Router pages
│   ├── components/           # RoleGuard, Topbar
│   └── lib/api.ts            # Session, fetch helpers, WS builder
├── nginx/                    # Reverse proxy
│   ├── nginx.conf            # Full config with WS upgrade
│   ├── dev-cert.sh           # Self-signed cert generator
│   └── certs/                # TLS certificates (gitignored)
├── docker-compose.yml        # Dev mode (all ports exposed)
├── docker-compose.prod.yml   # Prod overlay (nginx only)
└── docs/                     # ARCHITECTURE.md, PRODUCTION_GAPS.md
```

---

## Verification Checklist

```bash
# 1. Health check
curl http://localhost:4000/health
# → {"ok":true,"service":"backend","env":"development","redis":"connected"}

# 2. Smoke test
docker compose exec backend npm run smoke
# → ✅ Smoke test passed.

# 3. Login as patient
# Open http://localhost:3000 → login with patient1@demo.local / PatientDemo!2026
# → See live vitals + AI health verdict + caregiver invite panel

# 4. Login as doctor
# → See patient list with actual display names + full vitals history

# 5. Login as admin
# → See 6 tabs: Overview, Usage, Database, Users, AI Config, Caregivers

# 6. pgAdmin
# Open http://localhost:5050 → login → connect to db → browse tables

# 7. Redis working
curl http://localhost:4000/health | grep redis
# → "redis":"connected"

# 8. Email (check backend logs in stub mode)
docker compose logs backend | grep "email stub"
```

---

---

## How to Verify Redis is Working

### Method 1: Backend Health Check
```bash
curl http://localhost:4000/health
```
Expected output:
```json
{"ok":true,"service":"backend","env":"development","redis":"connected"}
```
If Redis is down, it shows `"redis":"disconnected"` — the app still works (graceful degradation).

### Method 2: Redis CLI Inside Docker
```bash
# Connect to Redis CLI
docker compose exec redis redis-cli

# Inside redis-cli:
PING
# → PONG

# Check what keys are cached
KEYS *
# → Lists all cached keys (e.g., "vitals:latest:xxxx", "admin:metrics")

# Check a specific key
GET admin:metrics
# → JSON string of cached metrics

# Check memory usage
INFO memory
# → Shows used_memory, maxmemory, etc.

# Monitor real-time commands (watch cache hits/sets live)
MONITOR
# → Shows every Redis command as it happens (Ctrl+C to exit)
```

### Method 3: Check Backend Logs
```bash
docker compose logs backend | grep redis
# → Should show: [redis] connected
```

### Method 4: Simulate Cache Flow
```bash
# 1. Send vitals (this caches in Redis)
docker compose exec backend npm run demo:ingest

# 2. Check Redis for cached vitals
docker compose exec redis redis-cli KEYS "vitals:*"
# → Should show vitals:latest:<patient-id>

# 3. Check TTL (should be ~30 seconds)
docker compose exec redis redis-cli TTL "vitals:latest:<patient-id>"
# → Number of seconds remaining
```

---

## PostgreSQL Tables Explained

| Table | Purpose |
|-------|---------|
| `orgs` | Multi-tenant organizations — groups patients and users under one entity |
| `patients` | Patient profiles with display name — the central entity for all health data |
| `users` | All user accounts (admin, doctor, caregiver, patient) with hashed passwords and role |
| `patient_access` | Access control matrix — links which users can see which patients' data |
| `devices` | Registered wearable devices, each with a unique API key for data ingestion |
| `vitals_raw` | Raw sensor payloads (JSONB) exactly as received from the wearable device |
| `vitals_derived` | Parsed/computed vitals (HR, SpO2, temperature, motion, steps) for fast queries |
| `alerts` | AI-generated or rule-based health alerts with severity levels (info/medium/high) |
| `ai_insights` | AI-generated summaries and trend analyses of patient health over time |
| `chat_sessions` | Legacy chat sessions between patients and the AI health assistant |
| `chat_messages` | Individual messages within legacy chat sessions (user + assistant turns) |
| `chat_embeddings` | Vector embeddings of chat messages for semantic similarity search |
| `rag_chats` | Isolated RAG chat sessions — each is independent with its own PDF knowledge |
| `rag_chat_messages` | Messages within a RAG chat session (provides conversation memory) |
| `rag_documents` | PDF chunks with vector embeddings — scoped to a single chat session for isolation |
| `ai_config` | Admin-configurable AI settings (embedding model, chat model, HF token, provider) |
| `audit_logs` | Immutable audit trail of all auth events and admin actions with IP/user-agent |
| `caregiver_invites` | Token-based invitation system for patients to invite caregivers (7-day expiry) |
| `notification_prefs` | Per-user email notification preferences (opt-in/out for different alert types) |

### Key Relationships
```
org → patients → devices → vitals_raw / vitals_derived
org → users → patient_access → patients
patients → alerts, ai_insights, caregiver_invites
users → rag_chats → rag_chat_messages, rag_documents
users → audit_logs
```


