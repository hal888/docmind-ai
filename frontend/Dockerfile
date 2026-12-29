# ---------------------------------------------------------------------------
# DocMind AI — Frontend multi-stage image (Vite SPA + Nginx reverse proxy)
#
# Defaults to VITE_API_BASE_URL=/api so frontend and backend share one origin
# (no CORS issues, SSE streaming works cleanly through container Nginx).
# ---------------------------------------------------------------------------

FROM node:20-alpine AS builder

WORKDIR /app

ARG VITE_API_BASE_URL=/api
ARG VITE_TURNSTILE_SITE_KEY=
ARG VITE_SENTRY_DSN=
ARG NPM_REGISTRY=https://registry.npmmirror.com

ENV VITE_API_BASE_URL=${VITE_API_BASE_URL} \
    VITE_TURNSTILE_SITE_KEY=${VITE_TURNSTILE_SITE_KEY} \
    VITE_SENTRY_DSN=${VITE_SENTRY_DSN}

COPY package.json package-lock.json* ./
RUN npm config set registry "${NPM_REGISTRY}" \
    && npm install --legacy-peer-deps

COPY . .
RUN npm run build

FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null 2>&1 || exit 1

