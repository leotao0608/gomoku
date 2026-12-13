// Load test (stage 3, milestone 7e): N games played AT THE SAME TIME against the running app, through
// the website's /api like a browser would. Reports how long players wait for the AI's answers.
//
//   node tools/load_test.mjs                       10 games vs the strong AI on http://127.0.0.1:3000
//   node tools/load_test.mjs --games 20 --site http://127.0.0.1:3080 --opponent weak
//
// Each "player" is simple: a random empty point next to its own stones (each game has its own random
// sequence, so the games differ). Needs Node 18+ (built-in fetch). Changes nothing except creating
// games, which the backend forgets after 2 hours.

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []),
);
const GAMES = Number(args.games ?? 10);
const SITE = args.site ?? 'http://127.0.0.1:3000';
const OPPONENT = args.opponent ?? 'strong';
const MAX_MOVES = Number(args['max-moves'] ?? 40); // your moves per game at most

/** A small seeded random generator, so a run can be repeated exactly. */
function random(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

async function post(path, body) {
  const start = performance.now();
  try {
    const res = await fetch(`${SITE}/api/game/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null), ms: performance.now() - start };
  } catch {
    return { status: 0, body: null, ms: performance.now() - start }; // couldn't connect at all
  }
}

function pickMove(board, mine, rand) {
  const near = [];
  const empty = [];
  for (let r = 0; r < 15; r++)
    for (let c = 0; c < 15; c++) {
      if (board[r][c] !== 0) continue;
      empty.push([r, c]);
      let touches = false;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (board[r + dr]?.[c + dc] === mine) touches = true;
      if (touches) near.push([r, c]);
    }
  const options = near.length ? near : empty.filter(([r, c]) => Math.abs(r - 7) <= 2 && Math.abs(c - 7) <= 2);
  return (options.length ? options : empty)[Math.floor(rand() * (options.length || empty.length))];
}

const waits = []; // ms per /move request whose answer included an AI move (the player waited for the AI)
const errors = {}; // HTTP status -> count
const results = {};

async function playOne(i) {
  const rand = random(1000 + i);
  const created = await post('create', { humanColor: 'black', opponent: OPPONENT });
  if (created.status !== 201) {
    errors[created.status] = (errors[created.status] ?? 0) + 1;
    return;
  }
  let game = created.body;
  let failedInARow = 0;
  for (let n = 0; n < MAX_MOVES && game.status === 'playing'; n++) {
    const [row, col] = pickMove(game.board, 1, rand);
    const res = await post('move', { gameId: game.gameId, row, col });
    if (res.status !== 200) {
      errors[res.status] = (errors[res.status] ?? 0) + 1;
      if (res.status !== 503) return;
      // 503: the move was taken back. Like a person, wait a moment before trying again; give up the
      // game after 5 failures in a row
      if (++failedInARow >= 5) {
        results.gave_up = (results.gave_up ?? 0) + 1;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
      continue;
    }
    failedInARow = 0;
    game = res.body;
    if (game.aiMove) waits.push(res.ms);
  }
  results[game.status] = (results[game.status] ?? 0) + 1;
}

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
const s = (ms) => `${(ms / 1000).toFixed(2)} s`;

console.log(`${GAMES} games at once vs the ${OPPONENT} AI on ${SITE} ...`);
const t0 = performance.now();
await Promise.all(Array.from({ length: GAMES }, (_, i) => playOne(i)));
const total = (performance.now() - t0) / 1000;

const sorted = [...waits].sort((a, b) => a - b);
const avg = sorted.reduce((a, b) => a + b, 0) / (sorted.length || 1);
console.log(`done in ${total.toFixed(1)} s: ${sorted.length} AI moves, ${(sorted.length / total).toFixed(1)} AI moves/s`);
console.log(`results: ${JSON.stringify(results)}   errors: ${JSON.stringify(errors)}`);
if (sorted.length) {
  console.log(
    `wait for the AI per move: average ${s(avg)}, median ${s(pct(sorted, 50))}, ` +
      `95% under ${s(pct(sorted, 95))}, slowest ${s(sorted[sorted.length - 1])}`,
  );
}
