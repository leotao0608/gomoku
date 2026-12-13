// Smoke test: is the RUNNING app (docker compose up) wired together correctly? Goes through the website
// like a browser: site -> backend -> AI service. Exits with code 1 on the first problem (CI shows ✗).
//
//   node tools/smoke_test.mjs                          against http://127.0.0.1:3000
//   node tools/smoke_test.mjs http://127.0.0.1:3080
//
// ("Smoke test": switch it on and see if smoke comes out. It checks that everything is connected,
// not that every rule is right; the unit tests do that.)

const SITE = process.argv[2] ?? 'http://127.0.0.1:3000';

async function call(method, path, body) {
  const res = await fetch(`${SITE}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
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

  // strong AI: you play Black, the AI (network + MCTS in the AI service) answers
  const strong = await call('POST', '/api/game/create', { humanColor: 'black', opponent: 'strong' });
  check(strong.status === 201, 'create a game vs the strong AI', strong.text);
  let move = await call('POST', '/api/game/move', { gameId: strong.json.gameId, row: 7, col: 7 });
  check(move.status === 200 && move.json.moves.length === 2, 'backend -> AI service: book move', move.text);
  move = await call('POST', '/api/game/move', { gameId: strong.json.gameId, row: 7, col: 8 });
  check(
    move.status === 200 && typeof move.json.aiMove?.q === 'number',
    'backend -> AI service: a searched move with a win estimate',
    move.text,
  );

  // weak AI: you play White, the backend's MinMax opens
  const weak = await call('POST', '/api/game/create', { humanColor: 'white', opponent: 'weak' });
  check(weak.status === 201 && weak.json.moves.length === 1, 'the weak AI opens as Black', weak.text);

  // errors are clean: no stack traces
  const bad = await call('POST', '/api/game/move', { gameId: strong.json.gameId, row: 99, col: 7 });
  check(bad.status === 400 && !bad.text.includes('at '), 'a bad move -> 400 without internals', bad.text);

  console.log('smoke test passed');
}

main().catch((e) => {
  console.error(e instanceof Failed ? e.message : e);
  process.exitCode = 1;
});
