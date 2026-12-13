# The website (Nuxt) as a Docker image (stage 3, milestone 7e). Build from the frontend folder:
#   docker build -t gomoku-frontend frontend                      the server
#   docker build --target test -t gomoku-frontend-test frontend   the same + runs its tests
# Normally docker compose (../compose.yaml) builds and starts it.
#
# Settings (environment variables): PORT (3000), NUXT_BACKEND_URL (where the backend is).

# ---------- build: all packages + `nuxt build` -> .output/ (a self-contained server) ----------
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: the "postinstall" (nuxt prepare) needs the code, which isn't copied yet;
# `nuxt build` below does that step anyway
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

# ---------- test: docker build --target test ----------
FROM build AS test
CMD ["sh", "-c", "npm test && npm run typecheck"]

# ---------- server (the default) ----------
FROM node:24-slim AS server
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000
WORKDIR /app
# .output holds the server AND the few packages it needs: no npm install at all
COPY --from=build /app/.output ./.output

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:3000/').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

CMD ["node", ".output/server/index.mjs"]
