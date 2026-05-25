# Flutter Mobile App Integration Plan — Smart Health Monitor

> **Scope:** All 4 roles (admin, doctor, patient, caregiver) | Same nginx proxy | FCM push notifications

## Context

The Smart Health Monitor platform currently has a **web dashboard** (Next.js), a **REST API + WebSocket backend** (Node.js/Express), a **Python AI worker**, and a **PostgreSQL + Redis** data layer — all orchestrated via Docker. The user needs a **Flutter mobile app** that connects to this existing system with full bidirectional real-time sync: dashboard changes appear on mobile, and mobile data inputs appear on the dashboard.

---

## Critical Architecture Decision: API Gateway, NOT Direct Database

**The mobile app MUST connect through the existing REST API + WebSocket — never directly to PostgreSQL.**

Reasons:
- The backend enforces **Row-Level Security** via transaction-scoped `set_config('app.role', ...)` in `backend/src/db.js`. Replicating this in Dart is fragile and a security risk.
- Business logic (caregiver data redaction, AI analysis triggers, WebSocket broadcasts, Redis cache invalidation, audit logging) all live in backend middleware. Direct DB skips all of it.
- `docker-compose.prod.yml` hides port 5432 behind nginx — exposing it publicly destroys the security boundary.
- The backend's 30+ endpoints already cover every data operation the mobile app needs.

**Connecting point:** `https://your-domain.com/api/*` (REST) + `wss://your-domain.com/ws` (WebSocket) — same nginx entry point the web frontend uses.

---

## Part A: Flutter Project Setup

### A1. Project location — monorepo

Add `mobile/` as a top-level directory alongside `backend/`, `frontend/`, `worker/`:

```
smart_watch_bio_health_tech/
  backend/
  frontend/
  worker/
  nginx/
  mobile/           <-- new Flutter project
    android/
    ios/
    lib/
      core/          <-- API client, auth, WebSocket, models, config
      features/      <-- screens grouped by role (patient, clinician, caregiver, admin)
      shared/        <-- reusable widgets, theme, navigation
    test/
    pubspec.yaml
```

### A2. Create the project

```powershell
cd C:\Users\skjaw\smart_watch_bio_health_tech
flutter create --org com.smarthealthmonitor --project-name health_monitor mobile
```

### A3. Key Flutter packages

| Category | Package | Purpose |
|----------|---------|---------|
| State mgmt | `flutter_bloc` | Stream-based state (natural fit for WebSocket events) |
| HTTP | `dio` | Interceptors for JWT attach, token refresh, retry |
| WebSocket | `web_socket_channel` | Real-time vitals/alerts (same protocol as web frontend) |
| Secure storage | `flutter_secure_storage` | Store JWT in Android Keystore (not SharedPreferences) |
| Biometrics | `local_auth` | Fingerprint/face gate on app resume |
| Push | `firebase_messaging` | FCM for background critical alerts |
| Offline cache | `drift` | SQLite for last-known vitals/alerts when offline |
| Charts | `fl_chart` | Heart rate, SpO2, temperature graphs |
| Navigation | `go_router` | Deep links for caregiver invite acceptance |
| File picker | `file_picker` | PDF selection for RAG chat upload |

### A4. Dev environment connectivity

| Scenario | API Base URL | Notes |
|----------|-------------|-------|
| Android emulator | `http://10.0.2.2:4000` | Emulator maps `10.0.2.2` to host `localhost` |
| iOS simulator | `http://localhost:4000` | Direct access to host |
| Physical device on LAN | `http://192.168.x.x:4000` | Use host machine's LAN IP |
| Production | `https://your-domain.com/api` | Through nginx TLS proxy |

Configure via build flavors (`dev`, `staging`, `prod`) in `android/app/build.gradle`.

---

## Part B: Required Backend Changes

### B1. Refresh token endpoint (critical for mobile)

Current JWT has 8h TTL with no refresh mechanism. Mobile users must not re-login every 8 hours.

**New table** in `backend/sql/schema.sql`:
```sql
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  device_fingerprint text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
```

**New endpoints** in `backend/src/routes/auth.js`:
- `POST /auth/refresh` — accepts `{refreshToken}`, validates hash against DB, issues new access + refresh token pair (rotation)
- `POST /auth/revoke-token` — revokes a refresh token on explicit logout

**Modify login/register responses** to include a `refreshToken` alongside the existing `token`.

### B2. Push notification infrastructure

When the app is backgrounded, WebSocket dies. Critical health alerts need FCM push.

**New table** in `backend/sql/schema.sql`:
```sql
CREATE TABLE IF NOT EXISTS push_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  fcm_token text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('android', 'ios')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, fcm_token)
);
```

**New route file** `backend/src/routes/notifications.js`:
- `POST /notifications/register-device` — stores FCM token for authenticated user
- `DELETE /notifications/unregister-device` — removes token on logout

**New module** `backend/src/lib/push.js`:
- Uses `firebase-admin` SDK to send FCM messages
- Called from `backend/src/lib/ai_monitor.js` after the email alert logic (line ~125) — when a critical alert fires, push to all registered devices for that patient + their caregivers

**New dependency:** `firebase-admin` in `backend/package.json`

**New env var:** `FCM_SERVICE_ACCOUNT_PATH` pointing to the Firebase service account JSON

### B3. Cursor-based pagination

Current vitals/alerts endpoints use `LIMIT` only. Mobile needs cursor-based pagination for infinite scroll.

**Modify** `backend/src/routes/patients.js`:
- Add optional `before` (ISO timestamp) query param to `GET /patients/:id/vitals` and `GET /patients/:id/alerts`
- Query becomes: `WHERE ts < $before ORDER BY ts DESC LIMIT $limit`

### B4. Server timestamp in summary

**Modify** `GET /patients/:id/summary` response to include `server_time: new Date().toISOString()` so the mobile app can calculate data staleness for offline display.

### B5. CORS — no changes needed

Mobile native HTTP requests don't send an `Origin` header. The existing CORS handler in `backend/src/index.js` line 38 already allows origin-less requests: `if (!origin) return callback(null, true)`.

---

## Part C: Security Protocol

### C1. Transport security
- **TLS 1.2+** enforced by nginx (already configured in `nginx/nginx.conf`)
- **Certificate pinning** in the Flutter app — pin the server's SPKI hash using Dio's `SecurityContext`
- **Android network security config** (`android/app/src/main/res/xml/network_security_config.xml`) to block cleartext traffic

### C2. Token security
- **Access token** (JWT, 15-min TTL) stored in `flutter_secure_storage` (Android Keystore / iOS Keychain)
- **Refresh token** (opaque, 30-day TTL, single-use rotation) stored in `flutter_secure_storage`
- **Automatic refresh** via Dio interceptor: on 401 response, call `POST /auth/refresh`, retry original request
- **Logout** revokes refresh token server-side + clears secure storage + unregisters FCM token

### C3. App-level protection
- **Biometric gate** (`local_auth`) on app resume after 5-min background timeout
- **Root/jailbreak detection** — warn but don't block (avoids support overhead)
- **Code obfuscation** — `flutter build apk --obfuscate --split-debug-info=build/debug-info`

### C4. Device identification
- Send a unique device fingerprint in `User-Agent` header so the backend's audit log (`audit_logs` table) can distinguish mobile vs web sessions
- Bind refresh tokens to device fingerprint — reject refresh if device changes

---

## Part D: Real-Time Sync Architecture

```
Mobile App                    Backend                     Web Dashboard
    |                            |                            |
    |-- ws://host?token=JWT ---->|                            |
    |    {subscribe, patientId}  |                            |
    |                            |<-- ws://host?token=JWT ----|
    |                            |    {subscribe, patientId}  |
    |                            |                            |
    |   Device sends POST /ingest (api_key)                   |
    |                            |                            |
    |<-- {type:"vitals", data} --|-- {type:"vitals", data} -->|
    |<-- {type:"alert", data}  --|-- {type:"alert", data}  -->|
    |                            |                            |
    |   (app backgrounded)       |                            |
    |<-- FCM push notification --|                            |
```

**Foreground:** WebSocket connection — identical protocol to web frontend (`backend/src/ws.js`). No backend changes needed.

**Background:** FCM push notifications — new infrastructure (Part B2 above).

**Reconnection:** Exponential backoff (1s, 2s, 4s... max 30s). On reconnect, re-fetch `GET /patients/:id/summary` to fill missed data.

**Offline:** Cache latest vitals, alerts, and health verdict in local SQLite via Drift. Show "Last synced: X min ago" banner. Sync on reconnect.

---

## Part E: Implementation Phases

| Phase | Scope | Duration |
|-------|-------|----------|
| **1. Foundation** | Flutter project, Dio client, secure storage, login/register screens, role-based routing | Week 1-2 |
| **2. Backend additions** | Refresh token endpoint + table, push device table, FCM module, cursor pagination | Week 2-3 (parallel) |
| **3. Core screens** | Patient dashboard with live vitals (WebSocket), alerts, health verdict, clinician patient list | Week 3-4 |
| **4. Advanced features** | RAG chat + PDF upload, caregiver invite flow with deep links, caregiver redacted view | Week 5-6 |
| **5. Push notifications** | Firebase setup, FCM token registration, background alert handling, notification channels | Week 6-7 |
| **6. Hardening** | Cert pinning, biometrics, offline cache, obfuscation, security audit | Week 7-8 |

---

## Part F: Verification Plan

### F1. Registration + email flow
1. Open Flutter app → register new patient → verify 201 from API → verify welcome email received
2. Login with new account → verify JWT stored in secure storage → verify role-based home screen

### F2. Real-time sync
1. Open web dashboard for a patient on the PC
2. Open Flutter app logged in as the same patient on an Android emulator
3. Run `docker compose exec backend node scripts/demo_ingest.js` to inject vitals
4. Verify both web and mobile update simultaneously (WebSocket broadcast)

### F3. Push notifications
1. Background the Flutter app
2. Trigger a critical alert via the AI monitor cron or manual API call
3. Verify FCM push notification appears on the Android device
4. Tap notification → app opens to the alerts screen

### F4. Offline resilience
1. Open app with network → verify data loads
2. Enable airplane mode → verify cached data shows with staleness banner
3. Restore network → verify data refreshes automatically

### F5. Security
1. Verify JWT is NOT in SharedPreferences (only in Keystore via `flutter_secure_storage`)
2. Verify expired access token triggers automatic refresh (not a login prompt)
3. Verify biometric prompt appears after 5-min background
4. Test with Charles Proxy → verify cert pinning rejects the MITM certificate