// Smoke test: is the RUNNING app (docker compose up) wired together correctly? Goes through the website
// like a browser: site -> backend -> AI service and database. Exits with code 1 on the first problem
// (CI shows ✗). For the database it makes an account with a random name, and deletes it again.
//
//   node tools/smoke_test.mjs                          against http://127.0.0.1:3000
//   node tools/smoke_test.mjs http://127.0.0.1:3080
//
// ("Smoke test": switch it on and see if smoke comes out. It checks that everything is connected,
// not that every rule is right; the unit tests do that.)

import { randomUUID } from 'node:crypto';

const SITE = process.argv[2] ?? 'http://127.0.0.1:3000';

let cookie = ''; // the login, which a browser would remember by itself

async function call(method, path, body) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${SITE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  for (const line of res.headers.getSetCookie()) cookie = line.split(';')[0];
  const text = await res.text();
  return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}

class Failed extends Error {}

function check(ok, what, detail = '') {
  if (!ok) throw new Failed(`✗ ${what} ${detail}`);
  console.log(`✓ ${what}`);
}

// exitCode instead of process.exit(): exit() while a connection is still open crashes Node on Windows
async function main() {
  const page = await call('GET', '/');
  check(page.status === 200 && page.text.includes('Gomoku'), 'the site serves its page');

  const health = await call('GET', '/api/health');
  check(health.status === 200 && health.json?.ok === true, 'site -> backend (/api/health)', health.text);

  // medium AI: you play Black, the AI (network + MCTS in the AI service) answers
  const medium = await call('POST', '/api/game/create', { humanColor: 'black', opponent: 'medium' });
  check(medium.status === 201, 'create a game vs the medium AI', medium.text);
  let move = await call('POST', '/api/game/move', { gameId: medium.json.gameId, row: 7, col: 7 });
  check(move.status === 200 && move.json.moves.length === 2, 'backend -> AI service: book move', move.text);
  move = await call('POST', '/api/game/move', { gameId: medium.json.gameId, row: 7, col: 8 });
  check(
    move.status === 200 && typeof move.json.aiMove?.q === 'number',
    'backend -> AI service: a searched move with a win estimate',
    move.text,
  );

  // easy AI: you play White, the backend's MinMax opens
  const weak = await call('POST', '/api/game/create', { humanColor: 'white', opponent: 'easy' });
  check(weak.status === 201 && weak.json.moves.length === 1, 'the easy AI opens as Black', weak.text);

  // errors are clean: no stack traces
  const bad = await call('POST', '/api/game/move', { gameId: medium.json.gameId, row: 99, col: 7 });
  check(bad.status === 400 && !bad.text.includes('at '), 'a bad move -> 400 without internals', bad.text);

  await database();

  console.log('smoke test passed');
}

async function database() {
  const me = await call('GET', '/api/auth/me');
  check(me.json?.available === true, 'the backend has a database', me.text);

  const username = `smoke-${randomUUID().slice(0, 8)}`;
  const password = randomUUID();
  const account = await call('POST', '/api/auth/register', { username, password });
  check(account.status === 201 && cookie !== '', 'make an account', account.text);
  try {
    const game = await call('POST', '/api/game/create', { humanColor: 'black', opponent: 'easy' });
    const move = await call('POST', '/api/game/move', { gameId: game.json?.gameId, row: 7, col: 7 });
    check(move.status === 200, 'play a move as this account', move.text);
    const mine = await call('GET', '/api/game/mine');
    check(mine.json?.length === 1 && mine.json[0].gameId === game.json.gameId, 'the game is in "My games"', mine.text);
    const replay = await call('GET', `/api/game/${game.json.gameId}/replay`);
    check(replay.status === 200 && replay.json?.stones?.length === 2, 'both stones were saved', replay.text);
  } finally {
    const gone = await call('POST', '/api/auth/delete', { password });
    check(gone.status === 204, 'delete the account again', gone.text);
  }
}

main().catch((e) => {
  console.error(e instanceof Failed ? e.message : e);
  process.exitCode = 1;
});
