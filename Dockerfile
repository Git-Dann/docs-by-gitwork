FROM node:26-alpine AS base
RUN apk add --no-cache libc6-compat openssl

# ── deps ─────────────────────────────────────────────────────────────────────
FROM base AS deps
WORKDIR /app
COPY package*.json ./
COPY .npmrc ./
COPY prisma ./prisma/
# The editor is a vendored npm WORKSPACE (§225). `npm ci` needs each workspace's
# own package.json present to link it, so these are copied before the install —
# the sources themselves arrive with the `COPY . .` in the builder stage, which
# keeps this layer cacheable across ordinary edits to the editor.
COPY vendor/docx-editor/packages/core/package.json ./vendor/docx-editor/packages/core/
COPY vendor/docx-editor/packages/react/package.json ./vendor/docx-editor/packages/react/
RUN npm ci

# ── builder ──────────────────────────────────────────────────────────────────
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
# The vendored editor's workspace tree, which carries a NESTED node_modules (§227).
# `npm ci` puts a dependency whose version conflicts with the root's inside the workspace that
# asked for it — here Tailwind v3, because the root is on v4 — and the line above copies ONLY
# /app/node_modules. Without this the nested copy never reaches the builder, PostCSS resolves
# `tailwindcss` to the root v4, and `build:editor` dies with "trying to use tailwindcss directly
# as a PostCSS plugin". Copying the whole /app/vendor tree rather than the one package that needs
# it today keeps this correct if another workspace gains a conflicting dep later.
# Must come BEFORE `COPY . .` so the real sources win over the deps stage's package.json stubs;
# `.dockerignore` excludes `**/node_modules`, so that copy cannot clobber what we just placed.
COPY --from=deps /app/vendor ./vendor
COPY . .

# Generate Prisma client only — db push happens at container start via entrypoint
RUN npx prisma generate

# What this image is built with, for Settings → Dependencies (§252): every dependency at the
# version package-lock.json resolved, read at runtime because the standalone output carries no
# lockfile. Never fails the build; on any problem it writes a placeholder the panel explains.
RUN npx tsx deploy/dependency-snapshot.ts --out /app/dependency-snapshot.json

ENV NEXT_TELEMETRY_DISABLED=1

# Dummy vars so next build doesn't crash without real env at build time
ENV DATABASE_URL="postgresql://dummy:dummy@localhost/dummy"
ENV DIRECT_URL="postgresql://dummy:dummy@localhost/dummy"

# Deploy provenance for the client bundle — the sidebar footer + /context read these to show
# "v{pkg}.{run} · {build-time}". Sourced from the GHA workflow's build metadata
# (deploy.yml → BUILD_TIME, APP_VERSION). APP_VERSION auto-increments the patch segment via
# github.run_number so every push shows a new number without editing package.json.
ARG BUILD_TIME=""
ARG APP_VERSION=""
ENV NEXT_PUBLIC_BUILD_TIME=$BUILD_TIME
ENV NEXT_PUBLIC_APP_VERSION=$APP_VERSION

# Raise the build heap. The default was fine for years and is no longer: the app
# now has ~100 routes and the Next build worker started dying with "Ineffective
# mark-compacts near heap limit — JavaScript heap out of memory / SIGABRT",
# failing deploys at random depending on what a commit touched (2026-08-04). Node
# defaults to roughly half of host memory capped near 4GB, which the runner was
# already hitting, so this has to be set explicitly and above that.
#
# Builder stage only — the runtime container doesn't need it, and a stray large
# heap there would just reserve memory the app never uses.
ENV NODE_OPTIONS=--max-old-space-size=8192

# next build's own typecheck and lint are skipped here (next.config.ts): CI has already run tsc and
# ESLint on the PR, and repeating them in this stage ran the runner out of memory — "cannot allocate
# memory" at "Linting and checking validity of types" (9 Dec 2026), failing #1012's deploy.
ENV NEXT_SKIP_BUILD_CHECKS=1

RUN npm run build

# ── runner ───────────────────────────────────────────────────────────────────
FROM base AS runner
WORKDIR /app

# Native Chromium for the PDF export route (src/app/api/proposals/[id]/pdf).
# @sparticuz/chromium's bundled binary is glibc-linked (built for AWS Lambda's Amazon
# Linux) and CANNOT run on this musl-libc Alpine base — no missing library is
# installable to fix that, the two libc ABIs are incompatible outright ("Error
# loading shared library libnspr4.so / libnss3.so ... needed by /tmp/chromium").
# Installing Alpine's own native Chromium and pointing puppeteer-core at it (see
# PUPPETEER_EXECUTABLE_PATH below, read in the route) is Puppeteer's own documented
# fix for exactly this Alpine case — https://pptr.dev/troubleshooting.
RUN apk add --no-cache \
  chromium \
  nss \
  freetype \
  harfbuzz \
  ca-certificates \
  ttf-freefont
# git: Pulse's code-health measure takes a shallow clone of the repository it is scanning
# (src/server/code-health/clone.ts). Read-only; nothing in a checkout is ever executed.
RUN apk add --no-cache git
# pg_dump/pg_restore for the off-site database backup (src/server/db-backup.ts). Must be at
# least the server's major version (17, docker-compose.yml), or pg_dump refuses to run.
RUN apk add --no-cache postgresql17-client
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Deploy provenance (passed by the deploy workflow) — surfaced at /api/health
ARG COMMIT_SHA=""
ARG BUILD_TIME=""
ENV COMMIT_SHA=$COMMIT_SHA
ENV BUILD_TIME=$BUILD_TIME

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# Settings → Dependencies (§252): the snapshot written in the builder stage above.
COPY --from=builder --chown=nextjs:nodejs /app/dependency-snapshot.json ./dependency-snapshot.json

# Generated Prisma client for runtime queries. The `prisma` CLI is NOT included —
# schema changes are applied manually via `docker exec` (see docker-entrypoint.sh),
# so the deep CLI dep chain (@prisma/config → effect → fast-check) isn't needed.
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder /app/prisma ./prisma
# Where the deploy's `npx prisma db push` finds the database (§495).
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts

# Entrypoint: run prisma db push then start the app
COPY --chown=nextjs:nodejs docker-entrypoint.sh ./
RUN chmod +x docker-entrypoint.sh

USER nextjs

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

ENTRYPOINT ["./docker-entrypoint.sh"]
