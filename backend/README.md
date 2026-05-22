# Backend (Express + PostgreSQL)

Express API, WebSocket server (same port), and PostgreSQL access layer with
row-level security. See the [root README](../README.md) for the full stack.

## Run

```
npm install
cp .env.example .env
npm run seed     # creates schema + demo data (idempotent)
npm run dev      # http://localhost:4000
npm run smoke    # end-to-end smoke test
```

## Endpoints

See [`src/routes/README.md`](src/routes/README.md) and
[`routes.http`](routes.http) for a request playbook.

## Security highlights

- JWT with issuer/audience claims; production refuses to start with a weak
  secret.
- `bcryptjs` password hashing (cost 12) + 12-char / 3-class password policy.
- `helmet`, HSTS in production, CORS allow-list (`CORS_ORIGINS`).
- `express-rate-limit`: 30 auth req / 15 min, 600 req / min globally.
- WebSocket connections require a JWT (`?token=...` or `Sec-WebSocket-Protocol`).
- Postgres row-level security; `admin` and `service` are the only bypass roles.
- Audit log on auth, admin user-create, and access grants.
