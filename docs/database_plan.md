# Database plan (PostgreSQL)

Saved games first, then accounts. Before this, a game lived only in the backend's memory
(`backend/src/game/game.service.ts`): it was gone after a restart or 2 idle hours.

## Decisions (2026-12-24)

- **Games before accounts.** Guests can play without logging in, so a game never needs a user. Accounts add
  one column later: `games.user_id`, empty for guests.
- **Hand-written SQL, no ORM** (to practise SQL; the queries are small).
- **Development: the PostgreSQL 18 installed on the laptop.** Docker Compose gets the same major version later.
- **Every change to the tables is a numbered file** in `backend/migrations/`. A file that has been committed
  is never edited again: the next change is a new file.
- **The backend has its own database user** (`gomoku`), not the administrator `postgres`.
- **The board is not stored**: it is rebuilt from the moves.
- I write the SQL myself; Claude reviews it and does most of the NestJS wiring.

## Tables

`games`: one row per game

| column | meaning |
|---|---|
| `id` | the random game id (uuid) |
| `human_color` | black / white |
| `opponent` | easy / medium / hard |
| `status` | playing / black_won / white_won / tie (the same words as in the code) |
| `ai_model` | which network played; empty for easy, which has none |
| `created_at`, `finished_at` | `finished_at` is empty while the game is running |

`moves`: one row per stone

| column | meaning |
|---|---|
| `game_id`, `move_no` | together the primary key |
| `row_no`, `col_no` | 0-14; unique within a game |
| `q`, `think_ms` | the AI's estimate and time; empty for the human's moves |

## Steps

- [x] **D1.** Create the database and both tables by hand, try queries and the constraints in psql
- [x] **D2.** The backend connects to the database and applies missing migrations
  - `backend/src/database/`: DatabaseService (connection pool, `query`, `transaction`) and `migrate.ts`; the table
    `schema_migrations` remembers which files have run. The driver is `pg`.
  - The address is `DATABASE_URL` in `backend/.env` (never in git; see `.env.example`). Without it the backend
    still runs, without a database: Docker Compose and CI have none yet.
  - `npm run test:e2e` tests the migrations and the rules of the tables in a real PostgreSQL. Every test makes its
    own schema and deletes it again, so your own tables are never touched. Skipped without a database.
- [x] **D3.** GameService saves and loads games (same API). Your move and the AI's answer are saved together
  after the AI has answered, so no transaction stays open while it thinks
  - All the SQL is in `backend/src/game/game.repository.ts`. Games being played stay in memory too; one that
    isn't there (after a restart, or 2 idle hours) is loaded from the database.
  - If a turn can't be saved, it is taken back and the player is asked to try again (503). The game is then
    read from the database again, because after a broken connection only the database knows what was saved.
  - `games.ai_model` is filled in with the AI's first move. If the server gets a new network in the middle of a
    game, the first name stays. Games finished before this step have none.
- [ ] **D4.** Replay: move list and win-rate curve on the website (step 4 of 7h in `project_plan.md`)
- [ ] **D5.** "My games": a list per browser, without a login
- [ ] **D6.** Accounts: register, log in, log out
- [ ] **D7.** PostgreSQL in Docker Compose, in CI and on the server, with backups
