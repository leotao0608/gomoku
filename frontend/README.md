# frontend (Nuxt)

The website: choose a color and an opponent, play on the board, take moves back, show the win rate and
the AI's suggestions, replay a finished game with the AI's comments, list your games, and log in to an
account. The logic is in `app/composables/useGame.ts` (playing), `useReplay.ts` (replay),
`useMyGames.ts` (the list) and `useAccount.ts` (accounts); the components in `app/components` only draw it.
`/api/...` requests are forwarded to the backend by `server/api/[...path].ts`.

```powershell
npm ci                 # once
npm run dev            # http://localhost:3000 (needs the backend on 3001)
npm test               # tests (Vitest)
npm run typecheck
```

Setting (environment variable): `NUXT_BACKEND_URL` (http://localhost:3001).
The whole app runs with `docker compose up` from the gomoku folder.
