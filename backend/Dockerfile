# The NestJS backend as a Docker image (stage 3, milestone 7e). Build from the backend folder:
#   docker build -t gomoku-backend backend                      the server
#   docker build --target test -t gomoku-backend-test backend   the same + runs its tests
# Normally docker compose (../compose.yaml) builds and starts it.
#
# Settings (environment variables): PORT (3001), AI_URL (where the AI service is), AI_TIMEOUT_MS.

# ---------- build: all packages (TypeScript, Nest CLI, Jest...) + compile src/ -> dist/ ----------
FROM node:24-slim AS build
WORKDIR /app
# packages BEFORE the code, so changing a .ts file doesn't reinstall them (cached layer)
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---------- test: docker build --target test ----------
FROM build AS test
CMD ["sh", "-c", "npm test && npm run test:e2e"]

# ---------- server (the default): only what running needs ----------
FROM node:24-slim AS server
ENV NODE_ENV=production
WORKDIR /app
# --omit=dev: no TypeScript, Jest, ESLint... in the image (smaller, fewer things that could be attacked)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# the SQL files the backend applies to its database when it starts
COPY migrations ./migrations

# the node image already has an ordinary user called "node": don't run as root
USER node
EXPOSE 3001

# slim images have no curl: Node asks /api/health itself
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

CMD ["node", "dist/main.js"]
