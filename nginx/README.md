# nginx (TLS-terminating reverse proxy)

This service is the **only public entrypoint** in production. It terminates
TLS, forwards REST traffic to the backend, upgrades WebSocket connections,
and proxies everything else to the Next.js frontend.

```
Internet ───HTTPS/WSS──► nginx (443)
                            │
                            ├── /api/*  ──► backend:4000  (HTTP)
                            ├── /ws     ──► backend:4000  (WS upgrade)
                            └── /*      ──► frontend:3000 (HTTP)
```

## Why a reverse proxy

- **TLS at one place.** Backend and frontend speak plain HTTP on the
  internal Docker network. We only need to manage one cert.
- **Single origin.** The browser sees `https://host/`. Same-origin avoids
  CORS preflight, simplifies CSP, and removes a class of cross-site bugs.
- **Hardening.** HSTS, HTTP/2, modern TLS ciphers, OCSP stapling, security
  headers (CSP, X-Frame-Options, Referrer-Policy, ...) are all centralised.
- **WebSocket safety.** Token-protected `wss://host/ws?token=JWT` works
  through HTTP/1.1 `Upgrade` without any backend code changes.

## Local development with self-signed TLS

```bash
./nginx/dev-cert.sh                 # creates nginx/certs/{fullchain,privkey}.pem
docker compose --profile prod up    # starts nginx alongside the rest
```

Open <https://localhost/>. Your browser will warn about the self-signed
cert — accept it for local testing only.

## Production with Let's Encrypt

The container expects two files at `/etc/nginx/certs/`:

- `fullchain.pem`
- `privkey.pem`

Mount real certs there. The recommended workflow is:

1. Run `certbot` (Docker container or host package) against your real
   hostname with the `webroot` plugin pointing at `/var/www/certbot`.
2. Mount the resulting `/etc/letsencrypt/live/<host>/{fullchain,privkey}.pem`
   into the nginx container at `/etc/nginx/certs/`.
3. Add a cron / systemd timer to reload nginx after each renewal:
   `docker compose exec nginx nginx -s reload`.

## Trust boundary

Inside the Docker network the backend trusts `X-Forwarded-*` headers
(`app.set("trust proxy", 1)`). Do not expose backend or frontend ports on
the host in the production profile — only nginx should be reachable.
