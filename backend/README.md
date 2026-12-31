# backend (NestJS)

The game server: checks the moves, saves the games, accounts and messages in PostgreSQL, and asks an AI for its answer:
Medium and Hard over HTTP (`../ai_service`, network + MCTS; Hard with a stronger network, 400 and 800
simulations per move) or
Easy inside this server (`src/opponents/minmax.ts`).

API (all under `/api`): `POST /game/create`, `POST /game/move`, `POST /game/undo`, `POST /game/exit`,
`POST /game/hint`, `POST /game/try`, `POST /game/try/hint`, `GET /game/mine`, `GET /game/record`, `GET /game/:id`, `GET /game/:id/replay`, `GET /game/:id/analysis/:moveNo`, `GET /health`; see `src/game/game.controller.ts`.
Accounts: `GET /auth/me`, `POST /auth/register`, `/auth/login`, `/auth/logout`, `/auth/password`, `/auth/delete`; see
`src/auth/auth.controller.ts`. They need a database.
Messages to the site's owner: `POST /messages`, `GET /messages`, `GET /messages/unread`, `POST /messages/:id/open`,
`/messages/:id/reply`, `/messages/:id/done`; see `src/messages/messages.controller.ts`. The owner is the account with
`is_admin`, which is only set by hand in the database: `UPDATE users SET is_admin = true WHERE username = '...';`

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
