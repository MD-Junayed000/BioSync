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

---

## License & Attribution

BSc Project by Md. Shahriar Kibria Jawwad (ID: 2008024)  
Supervisor: Dr. Nursadul Mamun, Assistant Professor  
Department of Electronics and Telecommunication Engineering  
Chittagong University of Engineering & Technology (CUET)
