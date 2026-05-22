# ── Stage 1: deps ─────────────────────────────────────────────────────────────
# Install production + dev deps in a throwaway layer so the final image only
# contains what Next.js "standalone" output needs.
FROM node:20-alpine AS deps
WORKDIR /app

# Copy lockfile if it exists (package-lock.json is optional for first-time
# local builds; generated after the first `npm install` on the developer's
# machine and committed to the repo).
COPY package.json package-lock.json* ./

# --legacy-peer-deps tolerates minor version mismatches (e.g. React 18 peer
# checks in some Next 14 plugin packages). Remove once a lockfile is present.
RUN npm install --legacy-peer-deps --no-audit --no-fund


# ── Stage 2: builder ──────────────────────────────────────────────────────────
# Compile the Next.js app. Build-time env vars that must be baked in are
# injected here via ARG/ENV; runtime env vars are read by the container.
FROM node:20-alpine AS builder
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Make sure the directories the runner stage copies always exist, even on
# repos that haven't created a public/ folder yet. `mkdir -p` is a no-op
# if the directory already exists.
RUN mkdir -p public

# NEXT_PUBLIC_* vars are inlined at build time. We default to the values used
# when the app runs directly against the backend (dev / no nginx).
# Override these ARGs in docker-compose or with --build-arg for production.
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:4000
ARG NEXT_PUBLIC_WS_URL=ws://localhost:4000
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
ENV NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL

# Disable Next.js telemetry inside Docker builds.
ENV NEXT_TELEMETRY_DISABLED=1

RUN npm run build


# ── Stage 3: runner ───────────────────────────────────────────────────────────
# Copy only the standalone output — no source, no node_modules.
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Non-root user for least-privilege execution.
RUN addgroup --system --gid 1001 nodejs \
 && adduser  --system --uid 1001 nextjs

# Copy the self-contained server output produced by "output: standalone".
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

USER nextjs
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

CMD ["node", "server.js"]
