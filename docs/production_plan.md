# 🏭 Production Deployment Plan — Smart Health Monitoring Platform

## Executive Summary

The project is **architecturally sound** and well-designed for production — the code quality, security patterns (RLS, JWT, rate limiting), and Docker orchestration are strong. However, there are **critical gaps** between the current state and a production-ready deployment. This document is the complete roadmap.

---

## 📊 Current State Assessment

| Layer | Status | Production Ready? |
|-------|--------|:-:|
| Backend (Express + WS) | ✅ Solid | 80% |
| Frontend (Next.js 14) | ✅ Functional | 75% |
| Worker (FastAPI + RAG) | ✅ Working | 70% |
| Database (PG + pgvector + RLS) | ✅ Strong security model | 75% |
| nginx (TLS + reverse proxy) | ✅ Config exists | 60% |
| CI/CD | ❌ None | 0% |
| Secrets Management | ❌ Plain `.env` files | 10% |
| Monitoring/Observability | ❌ Logs to stdout only | 5% |
| Domain + TLS | ❌ Self-signed dev certs | 0% |
| Compliance (HIPAA/GDPR) | ❌ Not certified | 0% |

---

## 🚀 PHASE 1: Infrastructure & Hosting (Week 1-2)

### Why AWS?

For a **healthcare platform handling PHI** (Protected Health Information), AWS is the best choice because:

1. **HIPAA-eligible services** — AWS signs BAAs (Business Associate Agreements) for EC2, RDS, S3, ECS, etc.
2. **Managed PostgreSQL (RDS)** — Automated backups, encryption at rest, PITR, patching
3. **Secrets Manager** — No more `.env` files on disk
4. **CloudWatch/CloudTrail** — Audit logging required by HIPAA
5. **WAF + Shield** — DDoS protection built-in
6. **ACM (Certificate Manager)** — Free SSL/TLS certificates

### Recommended AWS Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        AWS Cloud (ap-south-1)                    │
│                                                                 │
│  ┌──────────────┐                                               │
│  │  Route 53    │ ← Your domain (e.g., healthmonitor.com)       │
│  └──────┬───────┘                                               │
│         │                                                        │
│  ┌──────▼───────┐                                               │
│  │  CloudFront  │ ← CDN + DDoS (AWS Shield)                    │
│  └──────┬───────┘                                               │
│         │                                                        │
│  ┌──────▼───────┐     ┌─────────────┐                          │
│  │     ALB      │────►│  ECS Fargate │ (backend, frontend,     │
│  │ (HTTPS/WSS)  │     │  containers  │  worker, nginx)          │
│  └──────────────┘     └──────┬──────┘                          │
│                              │                                   │
│         ┌────────────────────┼────────────────────┐             │
│         │                    │                    │              │
│  ┌──────▼──────┐  ┌─────────▼────────┐  ┌──────▼──────┐      │
│  │   RDS PG16  │  │  ElastiCache     │  │  Secrets    │       │
│  │ + pgvector  │  │  (Redis)         │  │  Manager    │       │
│  │ Multi-AZ    │  │                   │  │             │       │
│  └─────────────┘  └──────────────────┘  └─────────────┘       │
│                                                                 │
│  ┌─────────────┐  ┌──────────────────┐                         │
│  │     S3      │  │   CloudWatch     │                         │
│  │  (backups,  │  │  (logs/metrics)  │                         │
│  │   uploads)  │  │                  │                         │
│  └─────────────┘  └──────────────────┘                         │
└─────────────────────────────────────────────────────────────────┘
```

### Cost Estimate (Minimal Production — ap-south-1 Mumbai)

| Service | Spec | Monthly Cost (USD) |
|---------|------|--:|
| EC2 (or ECS Fargate) | 2 vCPU, 4GB RAM | ~$35-60 |
| RDS PostgreSQL | db.t4g.micro, Multi-AZ | ~$30-50 |
| ElastiCache Redis | cache.t4g.micro | ~$15 |
| ALB | 1 LB + traffic | ~$20 |
| Route 53 | Hosted zone + queries | ~$1 |
| S3 | Backups + PDFs | ~$5 |
| ACM (SSL) | Free | $0 |
| Secrets Manager | 5 secrets | ~$3 |
| CloudWatch | Basic | ~$5 |
| **Domain name** | .com/.health | $10-50/year |
| **TOTAL** | | **~$120-210/month** |

### Budget Alternative: Single EC2 Instance

If budget is tight (academic project), run everything on **one EC2 t3.medium**:

```
1 x t3.medium (2 vCPU, 4 GB) = ~$30/month (On-Demand)
+ EBS 30GB gp3 = ~$3/month
+ Elastic IP = Free (when attached)
= ~$33/month total
```

---

## 🌐 PHASE 2: Domain & DNS (Day 1)

### Domain Purchase — Required

For production a domain is **mandatory**. Options:

| Registrar | Example Domain | Cost/Year |
|-----------|---------------|-----------|
| Namecheap | `smarthealth.tech` | ~$5 |
| Cloudflare | `biohealthmonitor.com` | ~$10 |
| AWS Route 53 | `smarthealth.health` | ~$50 |
| GoDaddy | `healthwatch.io` | ~$35 |

**Recommended:** Register via **Cloudflare** (cheapest renewal, free CDN + DDoS).

### DNS Setup

```
A     @              → EC2 Elastic IP (or ALB IP)
A     api            → Same (nginx routes internally)
CNAME www            → @
CNAME _acme-challenge → certbot validation
```

---

## 🔒 PHASE 3: Solving the Nginx + TLS Problem (Week 1)

The existing `nginx.conf` is **already production-ready** structurally. Here is what needs to change:

### Step 1: Replace Self-Signed Certs with Let's Encrypt

The nginx config already has the ACME challenge location:
```nginx
location /.well-known/acme-challenge/ {
    root /var/www/certbot;
}
```

Add a `certbot` service in the production compose:

```yaml
# Add to docker-compose.prod.yml
services:
  certbot:
    image: certbot/certbot
    volumes:
      - ./nginx/certs:/etc/letsencrypt
      - ./nginx/certbot:/var/www/certbot
    entrypoint: "/bin/sh -c 'trap exit TERM; while :; do certbot renew; sleep 12h & wait $${!}; done;'"
```

### Step 2: Initial Certificate Generation

```bash
# On the production server:
docker compose run --rm certbot certonly \
  --webroot --webroot-path=/var/www/certbot \
  -d yourdomain.com -d www.yourdomain.com \
  --email your@email.com --agree-tos --no-eff-email
```

### Step 3: Update nginx cert paths

```nginx
ssl_certificate     /etc/letsencrypt/live/yourdomain.com/fullchain.pem;
ssl_certificate_key /etc/letsencrypt/live/yourdomain.com/privkey.pem;
```

### Step 4: Add Missing Production Hardening to nginx.conf

```nginx
# ADD these inside the HTTPS server block:

# HSTS Preload (uncomment once cert is real)
add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;

# OCSP Stapling
ssl_stapling on;
ssl_stapling_verify on;
resolver 8.8.8.8 8.8.4.4 valid=300s;

# Rate limiting zones (place in http{} block)
limit_req_zone $binary_remote_addr zone=api:10m rate=30r/s;
limit_req_zone $binary_remote_addr zone=auth:10m rate=5r/m;

# Apply to API location
location /api/ {
    limit_req zone=api burst=50 nodelay;
    # ... existing proxy_pass config ...
}
```

---

## 🔐 PHASE 4: Code Changes Required (Week 2-3)

### Change 1: Secrets Management — CRITICAL

**Current:** `.env` files with plaintext passwords  
**Required:** AWS Secrets Manager or environment injection

```javascript
// backend/src/secrets.js (new file)
const { SecretsManagerClient, GetSecretValueCommand } = require("@aws-sdk/client-secrets-manager");

const client = new SecretsManagerClient({ region: process.env.AWS_REGION || "ap-south-1" });

async function getSecret(secretName) {
  const command = new GetSecretValueCommand({ SecretId: secretName });
  const response = await client.send(command);
  return JSON.parse(response.SecretString);
}

module.exports = { getSecret };
```

### Change 2: Ensure `next.config.js` Has Standalone Output

The frontend Dockerfile expects standalone output:

```javascript
// frontend/next.config.js — ensure this exists:
module.exports = {
  output: 'standalone',
  // ... other config
}
```

### Change 3: Environment-Specific Configuration

Update `frontend/.env.production`:
```
NEXT_PUBLIC_API_BASE_URL=
NEXT_PUBLIC_WS_URL=
```
(Empty = same origin, correct when behind nginx)

### Change 4: Database Connection Pooling for Production

```javascript
// Update backend/src/db.js pool config:
const pool = new Pool({
  ...config.db,
  max: 20,                       // Connection pool size
  idleTimeoutMillis: 30000,      // Close idle connections after 30s
  connectionTimeoutMillis: 5000, // Fail fast if can't connect
  ssl: config.isProd ? { rejectUnauthorized: true } : false, // RDS requires SSL
});
```

### Change 5: Health Check Improvements

```javascript
// backend/src/index.js — enhance the /health endpoint:
app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({
      ok: true,
      service: "backend",
      db: "connected",
      redis: cache.isConnected() ? "connected" : "disconnected",
    });
  } catch (err) {
    res.status(503).json({ ok: false, error: "db unreachable" });
  }
});
```

### Change 6: Remove Hardcoded HF Token from schema.sql

The `INSERT INTO ai_config` in `backend/sql/schema.sql` contains a hardcoded HuggingFace token. This must be removed and injected via environment variables or the admin panel at runtime.

---

## 🔄 PHASE 5: CI/CD Pipeline (Week 3)

### GitHub Actions Workflow

Create `.github/workflows/deploy.yml`:

```yaml
name: CI/CD Pipeline

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

env:
  AWS_REGION: ap-south-1
  ECR_REPOSITORY_BACKEND: health-backend
  ECR_REPOSITORY_FRONTEND: health-frontend
  ECR_REPOSITORY_WORKER: health-worker

jobs:
  # ─── LINT & TYPE CHECK ───────────────────────────────────────
  quality:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: cd frontend && npm ci && npx tsc --noEmit
      - run: cd backend && npm ci

  # ─── SECURITY SCAN ──────────────────────────────────────────
  security:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Run Trivy vulnerability scanner
        uses: aquasecurity/trivy-action@master
        with:
          scan-type: 'fs'
          scan-ref: '.'
          severity: 'CRITICAL,HIGH'

  # ─── BUILD & PUSH IMAGES ────────────────────────────────────
  build:
    needs: [quality, security]
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    permissions:
      id-token: write
      contents: read
    steps:
      - uses: actions/checkout@v4

      - name: Configure AWS credentials
        uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ secrets.AWS_ROLE_ARN }}
          aws-region: ${{ env.AWS_REGION }}

      - name: Login to ECR
        id: login-ecr
        uses: aws-actions/amazon-ecr-login@v2

      - name: Build & push backend
        run: |
          docker build -t ${{ steps.login-ecr.outputs.registry }}/${{ env.ECR_REPOSITORY_BACKEND }}:${{ github.sha }} ./backend
          docker push ${{ steps.login-ecr.outputs.registry }}/${{ env.ECR_REPOSITORY_BACKEND }}:${{ github.sha }}

      - name: Build & push frontend
        run: |
          docker build \
            --build-arg NEXT_PUBLIC_API_BASE_URL="" \
            --build-arg NEXT_PUBLIC_WS_URL="" \
            -t ${{ steps.login-ecr.outputs.registry }}/${{ env.ECR_REPOSITORY_FRONTEND }}:${{ github.sha }} ./frontend
          docker push ${{ steps.login-ecr.outputs.registry }}/${{ env.ECR_REPOSITORY_FRONTEND }}:${{ github.sha }}

      - name: Build & push worker
        run: |
          docker build -t ${{ steps.login-ecr.outputs.registry }}/${{ env.ECR_REPOSITORY_WORKER }}:${{ github.sha }} ./worker
          docker push ${{ steps.login-ecr.outputs.registry }}/${{ env.ECR_REPOSITORY_WORKER }}:${{ github.sha }}

  # ─── DEPLOY ─────────────────────────────────────────────────
  deploy:
    needs: build
    runs-on: ubuntu-latest
    steps:
      - name: Deploy to ECS / EC2
        run: |
          # Option A: ECS - update service with new task definition
          # Option B: EC2 - SSH and docker compose pull + up
          echo "Deploying ${{ github.sha }}"
```

---

## 📋 PHASE 6: Complete Step-by-Step Deployment Checklist

### Week 1: Infrastructure Setup

| # | Task | How |
|:-:|------|-----|
| 1 | Purchase domain | Cloudflare/Namecheap (~$10) |
| 2 | Create AWS account | aws.amazon.com → Free Tier eligible |
| 3 | Launch EC2 instance | t3.medium, Ubuntu 22.04, 30GB EBS |
| 4 | Assign Elastic IP | EC2 → Elastic IPs → Allocate |
| 5 | Configure Security Group | Allow inbound 80, 443, 22 (your IP only) |
| 6 | Point domain → Elastic IP | A record in DNS |
| 7 | SSH into server | Install Docker + Docker Compose |
| 8 | Clone repo to server | `git clone` the repository |
| 9 | Generate real TLS certs | Certbot + Let's Encrypt (steps above) |
| 10 | Create `.env` files | With REAL secrets (strong JWT, real DB creds) |

### Week 2: Application Hardening

| # | Task | Details |
|:-:|------|---------|
| 11 | Update `nginx.conf` | Enable HSTS, OCSP, rate limiting |
| 12 | Set `NODE_ENV=production` | Backend refuses weak secrets |
| 13 | Change DB password | Strong random, not `app/app` |
| 14 | Generate JWT secret | `openssl rand -hex 48` |
| 15 | Configure SMTP | Gmail App Password or SendGrid |
| 16 | Update CORS_ORIGINS | `https://yourdomain.com` only |
| 17 | Set `APP_BASE_URL` | `https://yourdomain.com` |
| 18 | Run schema migration | `docker exec db psql -U app -d health -f /schema.sql` |
| 19 | Seed admin user | `docker exec backend node scripts/seed.js` |
| 20 | Smoke test | `curl https://yourdomain.com/api/health` |

### Week 3: CI/CD + Monitoring

| # | Task | Details |
|:-:|------|---------|
| 21 | Create GitHub Actions workflow | `.github/workflows/deploy.yml` |
| 22 | Set up ECR or Docker Hub | Image registry for builds |
| 23 | Add secrets to GitHub | `AWS_ROLE_ARN`, `SSH_KEY`, etc. |
| 24 | Set up automated backups | `pg_dump` cron → S3 |
| 25 | Add log shipping | CloudWatch agent or Loki |
| 26 | Configure uptime monitoring | UptimeRobot (free) or AWS health checks |

---

## 🔧 PHASE 7: Priority-Ordered Code Changes

### CRITICAL (Must Do Before Go-Live)

1. **`frontend/next.config.js`** — Verify `output: 'standalone'` is set
2. **`backend/.env`** — Generate real secrets (`JWT_SECRET`, `DB_PASSWORD`)
3. **`nginx/nginx.conf`** — Update cert paths for Let's Encrypt
4. **`docker-compose.prod.yml`** — Add certbot service
5. **Remove HF token from `schema.sql`** — That hardcoded token in the `ai_config` INSERT must go

### HIGH Priority

6. Add database migrations tool (e.g., `node-pg-migrate`)
7. Add SSL to DB connections when using RDS
8. Implement proper logging (pino with JSON output)
9. Add Prometheus `/metrics` endpoint
10. Create automated backup script

### MEDIUM Priority

11. Add unit tests (at least for auth flows)
12. Add rate limiting per-route in nginx
13. Implement refresh token rotation
14. Add TOTP/2FA for admin + doctor roles

---

## 📊 Production Gap Summary

```
CURRENT STATE                       PRODUCTION-READY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
[███████████████░░░░░] 75%          [████████████████████] 100%

Missing (25%):
├── Real TLS certificates
├── Domain + DNS
├── AWS hosting (or equivalent)
├── CI/CD pipeline
├── Secrets management (not .env)
├── Monitoring + alerting
├── Automated DB backups
└── At least basic test coverage
```

---

## 💡 Fastest Path to Production (Recommended)

Given this is a BSc project at CUET:

1. **Buy a cheap domain** ($5-10, Namecheap `.tech`)
2. **Use a single EC2 t3.medium** ($33/month) — all services on one box with Docker Compose
3. **Use Cloudflare free tier** in front for CDN + DDoS + free SSL (can skip Let's Encrypt entirely)
4. **Set up the CI/CD** with GitHub Actions → SSH deploy to EC2
5. **Move the hardcoded HF token out of `schema.sql`** — this is a security incident waiting to happen

This gets the project live in **3-5 days** for under $40/month. The remaining compliance items (HIPAA, MFA, column encryption) can be addressed when scaling toward commercial deployment.

---

## 🖥️ EC2 Server Setup Script (Quick Start)

```bash
#!/bin/bash
# Run on a fresh Ubuntu 22.04 EC2 instance

# Update system
sudo apt update && sudo apt upgrade -y

# Install Docker
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER

# Install Docker Compose v2
sudo apt install -y docker-compose-plugin

# Clone repository
git clone https://github.com/MD-Junayed000/smart_watch_bio_health_tech.git
cd smart_watch_bio_health_tech

# Create production .env files (EDIT THESE with real values)
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
cp worker/.env.example worker/.env

# Generate strong secrets
echo "JWT_SECRET=$(openssl rand -hex 48)" >> backend/.env
echo "DB_PASSWORD=$(openssl rand -hex 24)" >> backend/.env

# Generate self-signed cert for initial boot (replace with Let's Encrypt)
mkdir -p nginx/certs
openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout nginx/certs/privkey.pem \
  -out nginx/certs/fullchain.pem \
  -subj "/CN=yourdomain.com"

# Start production stack
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d

# Verify
curl -k https://localhost/api/health
```

---

## 📝 Post-Launch Monitoring Checklist

- [ ] Uptime monitor pinging `/api/health` every 60s
- [ ] Disk space alert at 80% usage
- [ ] DB connection pool alert when > 80% utilized
- [ ] Email alert delivery working (test with a real address)
- [ ] SSL certificate renewal (auto via certbot or Cloudflare)
- [ ] Daily `pg_dump` backup verified restorable
- [ ] Log rotation configured (prevent disk fill)

---

*Document created: 2026-05-31*  
*Project: Smart Health Monitoring Platform — BSc, Dept. of ETE, CUET*
