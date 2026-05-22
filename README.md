# Smart Health Monitoring Platform (MVP)

End-to-end demo stack for the ring + wrist wearable system:

- Ring -> Wrist -> Backend -> Database -> Dashboard + AI worker
- Realtime updates over WebSocket
- Patient-scoped chat with AI suggestions

## Quick Start (Docker)

1. Copy env templates:

```
copy backend\.env.example backend\.env
copy worker\.env.example worker\.env
copy frontend\.env.example frontend\.env
```

2. Start services:

```
docker compose up --build
```

3. Seed demo data:

```
docker compose exec backend node scripts/seed.js
```

4. (Optional) Send demo vitals:

```
docker compose exec backend node scripts/demo_ingest.js
```

4b. Run smoke tests (API + WebSocket + RBAC):

```
docker compose exec backend node scripts/smoke_test.js
```

5. Open the dashboard:

```
http://localhost:3000
```

## Demo Credentials

- Admin (no patient data access): admin@demo.local / admin123
- Doctor: doctor@demo.local / doctor123
- Caregiver: caregiver@demo.local / care123
- Patient: patient1@demo.local / patient123

The seed step prints the Patient 1 ID in the backend logs. Patient logins auto-fill the ID; clinicians can paste it if needed.
Clinician view is available at http://localhost:3000/clinician.
Caregiver view is available at http://localhost:3000/caregiver.

## Local Dev (No Docker)

Backend:

```
cd backend
npm install
copy .env.example .env
npm run seed
npm run dev
```

For local dev (no Docker), edit backend/.env and worker/.env to use DB_HOST=localhost.

Worker:

```
cd worker
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
uvicorn app:app --host 0.0.0.0 --port 5001
```

Frontend:

```
cd frontend
npm install
copy .env.example .env
npm run dev
```

Smoke test (after backend + worker + DB are running):

```
cd backend
npm run smoke
```

## Verification Checklist

- Login in the dashboard with the patient user
- Start demo ingestion to see vitals update in real time
- Send a chat message and confirm an AI response
- Trigger an alert (e.g., set high HR in demo script)
- Run the smoke test to confirm admin access is blocked

## Notes

- The AI worker uses OpenAI if configured. If no API key is provided, it falls back to a deterministic stub.
- Admin role does not see patient data by default.
- Database row-level security (RLS) is enforced using session context variables set by the backend and worker.

## Database

PostgreSQL (with pgvector) runs in the Docker `db` service. The schema is defined in [backend/sql/schema.sql](backend/sql/schema.sql).

Check tables:

```
docker compose exec db psql -U app -d health -c "\dt"
```

Inspect data:

```
docker compose exec db psql -U app -d health -c "SELECT * FROM patients LIMIT 5;"
```

Data is stored in the Docker volume `jawwad_db_data` (managed by Docker).

## Protocols

- REST API over HTTP/HTTPS (use HTTPS in production).
- Realtime updates over WebSocket (use `wss://` behind TLS in production).

## Backend Health Checks

```
curl http://localhost:4000/health
```

Logs:

```
docker compose logs backend
```
