# frontend (Nuxt)

The website: choose a color and an opponent, play on the board, take moves back, show the win rate and
the AI's suggestions, replay a finished game with the AI's comments, try other moves in it, list your games, log in
to an account, and write to the site's owner. The logic is in `app/composables/useGame.ts` (playing), `useReplay.ts`
(replay), `useTryout.ts` (explore mode in a replay), `useMyGames.ts` (the list), `useAccount.ts` (accounts), `useContact.ts` (the forms "Contact us" and "Report a bug")
and `useMessages.ts` (messages and answers); the components in `app/components` only draw it.
`/api/...` requests are forwarded to the backend by `server/api/[...path].ts`.

```powershell
npm ci                 # once
npm run dev            # http://localhost:3000 (needs the backend on 3001)
npm test               # tests (Vitest)
npm run typecheck
```

Setting (environment variable): `NUXT_BACKEND_URL` (http://localhost:3001).
The whole app runs with `docker compose up` from the gomoku folder.
