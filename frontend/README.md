# Frontend (Next.js 14, App Router)

Role-aware dashboard. The home route resolves to one of:

| Path          | Role required |
| ------------- | ------------- |
| `/login`      | public        |
| `/register`   | public (creates `patient` only) |
| `/patient`    | `patient`     |
| `/clinician`  | `doctor`      |
| `/caregiver`  | `caregiver`   |
| `/admin`      | `admin` (system owner) |

## Run

```
npm install
cp .env.example .env
npm run dev   # http://localhost:3000
```

## Auth

- Tokens are stored under `localStorage["shm.token"]`. The cached user shape
  is under `localStorage["shm.user"]`.
- `RoleGuard` re-validates the session against `/auth/me` on every page load
  and redirects unauthorized users.
- WebSocket connections are authenticated by appending `?token=<jwt>`.
