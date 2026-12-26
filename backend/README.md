# backend (NestJS)

The game server: checks the moves, saves the games and accounts in PostgreSQL, and asks an AI for its answer:
Medium and Hard over HTTP (`../ai_service`, network + MCTS; Hard with a stronger network, 400 and 1600
simulations per move) or
Easy inside this server (`src/opponents/minmax.ts`).

API (all under `/api`): `POST /game/create`, `POST /game/move`, `POST /game/undo`, `POST /game/exit`,
`POST /game/hint`, `GET /game/mine`, `GET /game/record`, `GET /game/:id`, `GET /game/:id/replay`, `GET /game/:id/analysis/:moveNo`, `GET /health`; see `src/game/game.controller.ts`.
Accounts: `GET /auth/me`, `POST /auth/register`, `/auth/login`, `/auth/logout`, `/auth/password`, `/auth/delete`; see
`src/auth/auth.controller.ts`. They need a database.

```powershell
npm ci                 # once
npm run start:dev      # http://localhost:3001, restarts when a file changes
npm test               # unit tests
npm run test:e2e       # HTTP tests + database tests (skipped without a database)
```

Settings (environment variables): `PORT` (3001), `AI_URL` (http://localhost:8000),
`AI_TIMEOUT_MS` (30000),
`DATABASE_URL` (PostgreSQL; empty = no database: games live only in memory and are gone after a restart). On the laptop, copy `.env.example` to `.env` and put your
password there. When it starts, the backend applies the files in `migrations/` that the database doesn't have yet.
 The whole app runs with `docker compose up` from the gomoku folder.
