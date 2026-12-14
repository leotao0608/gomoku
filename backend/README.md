# backend (NestJS)

The game server: keeps the games (in memory), checks the moves, and asks an AI for its answer:
Medium and Hard over HTTP (`../ai_service`, network + MCTS; 400 and 1600 simulations per move) or
Easy inside this server (`src/opponents/minmax.ts`).

API (all under `/api`): `POST /game/create`, `POST /game/move`, `GET /game/:id`, `GET /health`;
see `src/game/game.controller.ts`.

```powershell
npm ci                 # once
npm run start:dev      # http://localhost:3001, restarts when a file changes
npm test               # unit tests
npm run test:e2e       # HTTP tests
```

Settings (environment variables): `PORT` (3001), `AI_URL` (http://localhost:8000),
`AI_TIMEOUT_MS` (10000). The whole app runs with `docker compose up` from the gomoku folder.
