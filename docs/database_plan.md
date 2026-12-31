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

## Tables

`games`: one row per game

| column | meaning |
|---|---|
| `id` | the random game id (uuid) |
| `human_color` | black / white |
| `opponent` | easy / medium / hard |
| `status` | playing / black_won / white_won / tie (the same words as in the code) |
| `ai_model` | which network played; empty for easy, which has none |
| `player_id` | a guest's game: which browser it belongs to; empty for games from before D5 |
| `user_id` | which account the game belongs to; empty for guests (never both) |
| `created_at`, `finished_at` | `finished_at` is empty while the game is running |

`moves`: one row per stone

| column | meaning |
|---|---|
| `game_id`, `move_no` | together the primary key |
| `row_no`, `col_no` | 0-14; unique within a game |
| `q`, `think_ms` | the AI's estimate and time; empty for the human's moves |

`users`: one row per account

| column | meaning |
|---|---|
| `id` | a random uuid |
| `username` | 3-20 letters, digits, `_`, `-`; unique, and "Leo" = "leo" |
| `password_hash` | never the password itself (`backend/src/auth/password.ts`) |
| `created_at` | when the account was made |
| `is_admin` | the site's owner, who reads all messages (D8); only set by hand |

`sessions`: one row per login (one browser)

| column | meaning |
|---|---|
| `token_hash` | the hash of the random token in the browser's cookie |
| `user_id` | who is logged in with it |
| `created_at`, `expires_at` | a login lasts 30 days |

`conversations`: one row for each "Contact us" or "Report a bug"

| column | meaning |
|---|---|
| `id` | a random uuid |
| `kind`, `category` | contact / bug; only a bug has a category |
| `user_id` | who wrote; empty for guests |
| `name`, `email` | required for contact, optional for a bug |
| `details` | for bugs: the browser, the window size, the game |
| `done` | nothing more to do; false again when the visitor writes again |
| `created_at` | when it was sent |

`messages`: one row per message in a conversation

| column | meaning |
|---|---|
| `id` | counts up, so it is also the order |
| `conversation_id` | which conversation |
| `from_admin` | true: the owner's answer |
| `body` | the text |
| `created_at`, `read_at` | `read_at` is empty until the other side opens it |

## Steps

- [x] **D1.** Create the database and both tables by hand, try queries and the constraints in psql
- [x] **D2.** The backend connects to the database and applies missing migrations
  - `backend/src/database/`: DatabaseService (connection pool, `query`, `transaction`) and `migrate.ts`; the table
    `schema_migrations` remembers which files have run. The driver is `pg`.
  - The address is `DATABASE_URL` in `backend/.env` (never in git; see `.env.example`). Without it the backend
    still runs, without a database.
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
- [x] **D4.** Replay on the website, with a win-rate chart (step 4 of 7h in `project_plan.md`)
  - `GET /api/game/:id/replay` gives every stone, with the AI's estimate and thinking time.
  - Way in: a Replay button when a game is over (the page still knows the game's id). Older games: D5.
  - Under the board: a slider and two arrows (or the arrow keys). Beside it: the win-rate chart (click or drag
    in it to go to a move). Easy has no chart, because that AI estimates nothing.
  - "Show AI suggestions" in a replay: `GET /api/game/:id/analysis/:moveNo` gives the AI's best three moves and says
    how good yours was. Two questions to the AI service: before your move (`/suggest`) and after it (`/move`: what
    your move is worth; often known already from the saved `q`).
  - The same button during a game: `POST /api/game/hint` gives the best three moves for you now. They stay until you
    play.
  - Undo during a game: `POST /api/game/undo` takes back your last move and the AI's answer, also in the database, so
    the replay only shows the moves that stayed. As often as you like, but not after the game. The delete runs in a
    transaction that only goes through if exactly two stones were deleted.
  - Exit Game: `POST /api/game/exit` deletes an unfinished game, after the question "Exit this game?". So "My games"
    has an unfinished game only if you closed the page or signed out without exiting. A finished game always stays.
  - `/suggest` searches the second and third move further, until each has a quarter of the simulations. In a normal
    search they often get fewer than 10, and their win rate is a guess (20% shown, really 7%). Only one move comes
    back when there is no real choice: the first two moves of a game (opening book), a win or a forced block.
  - The limits, measured in 37 positions (400 simulations): the AI's own suggestion "loses" up to 4 points of win
    rate (noise), strong moves up to 1, random moves mostly 7-75. So under 5 points = good, 15 or more = mistake.
    (Measured before `/suggest` existed. Now both moves are valued in the same way, which removes most of the noise.)
  - The answers are not saved: opening the same replay again asks the AI again.
  - Explore mode: click an empty point in a replay and play on from there against the AI. `POST /api/game/try` answers
    one move, `POST /api/game/try/hint` gives the best three. Nothing is saved, the game itself never changes: the
    page sends the game's id, the step where trying started and all tried stones, and the backend checks them again
    each time. Only for finished games, and only when it is your turn ("It's not your turn." otherwise).
    You can go back among the tried stones, but not before the position where trying started: quit first.
  - In explore mode the AI uses the network of that game's opponent (Easy: Medium's), always with 400 simulations.
  - [ ] Later: a limit for hints, e.g. three per game (needs a counter in `games`; an undo must not give hints back)
- [x] **D5.** "My games": a list per browser, without a login
  - Each browser gets a random id, saved with its games (a new column in `games`). The list shows the games
    with that id, and a click opens the replay from D4. After D6, the list can follow the account instead.
  - The page makes the id up (`frontend/app/composables/player.ts`, kept in localStorage) and sends it in the header
    `X-Player-Id`. Whoever knows an id can see its games, so it is never in an address (those end up in logs).
  - `GET /api/game/mine` gives the newest 50 games. "My games" is in the account menu, for guests on the start
    screen: a finished game opens its replay, an unfinished one goes on where you left it.
  - Another browser, or cleared browser data = an empty list. Only accounts (D6) can solve that.
  - [x] `003_add_player_id.sql`: the new column
  - [x] `INSERT_GAME` saves the id
  - [x] `FIND_GAMES` finds the games
  - [ ] Later: a button that shows more games (the list stops at 50)
  - [ ] Later: show the number of moves, and leave out games without any (needs JOIN and COUNT)
- [x] **D6.** Accounts: register, log in, log out
  - Username + password, no email. So a forgotten password can't be reset by the player. Guests can still play.
  - Games never move: a game belongs to the account that was logged in when it started, or else to the browser. "My
    games" shows the account's games while logged in, and the browser's own games after logging out.
  - Passwords: scrypt with a salt, slow on purpose (~0.3 s). At most 10 tries per minute and address.
  - Logins: a random token in a cookie that scripts can't read (httpOnly) and other websites can't use (SameSite). It
    is https-only when the site runs on https. The database has only the token's hash.
  - Change password: logs out all other browsers. Delete account: also deletes its games (ON DELETE CASCADE).
  - The record (won / lost / draw per level) counts all finished games of the account, above "My games".
  - On the page: "Sign in / Sign up" or your name in the top right corner, next to the settings. A click on the name
    opens "My games", the account settings and "Sign out". Without a database the page shows nothing about accounts.
- [x] **D7.** PostgreSQL in Docker Compose, in CI and on the server, with backups
  - [x] Written (2026-12-26): a `db` container (PostgreSQL 18) in `compose.yaml` and `deploy/compose.yaml`. On the server
    the backend's user is not the administrator, and its random password is only in the server's `.env`.
  - [x] CI has a PostgreSQL too: the 100 HTTP and database tests all run there (before, the database ones were skipped).
    CI also starts the server's version, makes a backup, deletes all games and puts the backup back.
  - [x] Backups: `deploy/backup.sh` saves the database every day and keeps two weeks; `deploy/restore.sh` puts one back.
    They are on the same server, so copy them to the laptop as well (`deploy/README.md`).
  - [x] First start on the server (2026-12-26). From outside only 22, 80 and 443 answer; 5432 is closed.
- [x] **D8.** Messages to the site's owner (before D7, because the page needed it)
  - At the bottom of the page: "Contact us" and "Report a bug?". Guests can write too. Without a database both are
    hidden. Only messages between a visitor and the owner: visitors writing to each other would need blocking,
    reporting and somebody who checks the reports.
  - "Messages" in the account menu: visitors see their own conversations with the answers, the owner sees all of them,
    answers, and marks them as done. A guest can only be answered by email. The red number counts conversations with
    something new; it is loaded with the page, not live.
  - The owner is the account with `is_admin`. No request can set it, only SQL:
    `UPDATE users SET is_admin = true WHERE username = '...';`
  - Who may read what is a condition in the queries (`c.user_id = $1 OR $2`, `backend/src/messages/`), not only a hidden
    button. Somebody else's conversation is a 404, like one that doesn't exist.
  - Deleting an account deletes its conversations. Against spam: 5 new messages and 20 answers per minute and address.
  - [ ] Later: an email to the owner when something new arrives (an email service with an HTTPS API; DigitalOcean blocks
    the normal email ports)
