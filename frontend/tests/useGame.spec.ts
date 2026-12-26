/**
 * Tests for the page's logic (app/composables/useGame.ts), with a fake backend and a fake localStorage.
 * Run: npm test
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lineThrough, outcome, outcomeText, pointName, SLOW_MS, STORAGE_KEY, useGame } from '../app/composables/useGame';
import type { AiMove, Color, GameView, Move, OpponentKind } from '../app/composables/useGame';

const ID = '3f2b8c1e-0000-4000-8000-000000000001';

/** A game as the backend would send it. */
function view(moves: Move[], extra: Partial<GameView> = {}): GameView {
  const board = Array.from({ length: 15 }, () => Array<number>(15).fill(0));
  moves.forEach(([r, c], i) => (board[r][c] = i % 2 === 0 ? 1 : 2));
  return {
    gameId: ID,
    humanColor: 'black',
    aiColor: 'white',
    opponent: 'medium',
    moves,
    board,
    status: 'playing',
    toMove: moves.length % 2 === 0 ? 'black' : 'white',
    yourMove: null,
    aiMove: null,
    ...extra,
  };
}

const ai = (move: Move, extra: Partial<AiMove> = {}): AiMove => ({ move, seconds: 0.4, ...extra });

/**
 * The fake backend: each request takes the next queued answer ([status, body], or 'offline' for a
 * network failure) and is recorded. A queued Promise lets a test hold the answer back ("AI thinking").
 */
class FakeServer {
  answers: ([number, unknown] | 'offline' | Promise<[number, unknown]>)[] = [];
  requests: { method: string; url: string; body: unknown }[] = [];

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    this.requests.push({
      method: init?.method ?? 'GET',
      url: String(input),
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    });
    const next = await this.answers.shift();
    if (next === undefined) throw new Error('the test queued no answer');
    if (next === 'offline') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(next[1]), { status: next[0] });
  };
}

class FakeStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

const err = (statusCode: number, message: string | string[]) => [statusCode, { statusCode, message, error: 'x' }];

describe('useGame', () => {
  let server: FakeServer;
  let storage: FakeStorage;
  let g: ReturnType<typeof useGame>;

  beforeEach(() => {
    server = new FakeServer();
    storage = new FakeStorage();
    g = useGame({ fetch: server.fetch, storage });
  });

  async function start(color: Color = 'black', opponent: OpponentKind = 'medium', game = view([])) {
    server.answers.push([201, game]);
    await g.newGame(color, opponent);
  }

  // ---------- starting ----------

  it('new game: sends the color and opponent, shows the empty board, saves the id', async () => {
    await start('black', 'easy', view([], { opponent: 'easy' }));
    expect(server.requests[0]).toEqual({
      method: 'POST',
      url: '/api/game/create',
      body: { humanColor: 'black', opponent: 'easy' },
    });
    expect(g.state.game?.gameId).toBe(ID);
    expect(g.myTurn.value).toBe(true);
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!)).toEqual({ gameId: ID, estimates: [] });
  });

  it('as White: the AI has already moved, and its move is shown as the last one', async () => {
    const game = view([[7, 7]], { humanColor: 'white', aiColor: 'black', aiMove: ai([7, 7], { book: true }) });
    await start('white', 'medium', game);
    expect(g.myTurn.value).toBe(true);
    expect(g.lastMove.value).toEqual([7, 7]);
    expect(g.state.lastAi?.book).toBe(true);
  });

  it('starting fails (AI down) -> a message, still on the start screen', async () => {
    server.answers.push(err(503, 'The AI is unavailable right now.'));
    await g.newGame('white', 'medium');
    expect(g.state.game).toBeNull();
    expect(g.state.error).toBe('The AI is unavailable right now.');
  });

  it('moves: the stones in the order played, your pending one last (for the move numbers)', async () => {
    await start('black', 'medium', view([[7, 7], [6, 6]]));
    let answer!: (a: [number, unknown]) => void;
    server.answers.push(new Promise((resolve) => (answer = resolve)));
    const moving = g.play(8, 8);
    expect(g.moves.value).toEqual([[7, 7], [6, 6], [8, 8]]);
    answer([201, view([[7, 7], [6, 6], [8, 8], [5, 5]], { aiMove: ai([5, 5]) })]);
    await moving;
    expect(g.moves.value).toEqual([[7, 7], [6, 6], [8, 8], [5, 5]]);
  });

  // ---------- after a game ----------

  it('play again: the same color and opponent', async () => {
    await start('black', 'hard', view([], { opponent: 'hard', status: 'white_won', toMove: null }));
    server.answers.push([201, view([], { opponent: 'hard' })]);
    await g.playAgain();
    expect(server.requests[1].body).toEqual({ humanColor: 'black', opponent: 'hard' });
    expect(g.state.game?.status).toBe('playing');
  });

  // ---------- "AI is thinking" ----------

  describe('slow', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('only shows after SLOW_MS, and goes away with the answer', async () => {
      await start();
      let answer!: (a: [number, unknown]) => void;
      server.answers.push(new Promise((resolve) => (answer = resolve)));
      const moving = g.play(7, 7);
      expect(g.state.thinking).toBe(true);
      expect(g.state.slow).toBe(false); // a fast answer never dims the board
      vi.advanceTimersByTime(SLOW_MS);
      expect(g.state.slow).toBe(true);
      answer([201, view([[7, 7], [6, 6]], { aiMove: ai([6, 6]) })]);
      await moving;
      expect(g.state.thinking).toBe(false);
      expect(g.state.slow).toBe(false);
    });
  });

  // ---------- playing ----------

  it('a move: your stone shows at once, then the server answer replaces it', async () => {
    await start();
    let answer!: (a: [number, unknown]) => void;
    server.answers.push(new Promise((resolve) => (answer = resolve)));

    const playing = g.play(7, 7);
    expect(g.board.value![7][7]).toBe(1); // shown before the server answered
    expect(g.state.thinking).toBe(true);
    expect(g.myTurn.value).toBe(true); // still "your turn" on the server...
    expect(g.canPlay(8, 8)).toBe(false); // ...but no second move while waiting

    answer([200, view([[7, 7], [6, 6]], { aiMove: ai([6, 6], { q: 0.2 }) })]);
    await playing;
    expect(server.requests[1].body).toEqual({ gameId: ID, row: 7, col: 7 });
    expect(g.board.value![6][6]).toBe(2);
    expect(g.lastMove.value).toEqual([6, 6]);
    expect(g.state.thinking).toBe(false);
  });

  it('moves that are not allowed are not even sent', async () => {
    await start('black', 'medium', view([[7, 7], [6, 6]]));
    await g.play(7, 7); // taken
    await g.play(15, 0); // off the board
    expect(server.requests).toHaveLength(1); // only the create
  });

  it('AI unavailable (503): your stone disappears again, a message shows, you can retry', async () => {
    await start();
    server.answers.push(err(503, 'The AI is unavailable right now. Your move was taken back; please try again.'));
    await g.play(7, 7);
    expect(g.board.value![7][7]).toBe(0);
    expect(g.state.error).toContain('unavailable');
    expect(g.canPlay(7, 7)).toBe(true);

    server.answers.push([200, view([[7, 7], [6, 6]], { aiMove: ai([6, 6]) })]);
    await g.play(7, 7);
    expect(g.state.error).toBeNull();
  });

  it('server unreachable -> a clear message', async () => {
    await start();
    server.answers.push('offline');
    await g.play(7, 7);
    expect(g.state.error).toContain("Can't reach the server");
  });

  it('game expired on the server (404) -> back to the start screen with a message', async () => {
    await start();
    server.answers.push(err(404, 'No game with this id'));
    await g.play(7, 7);
    expect(g.state.game).toBeNull();
    expect(g.state.error).toContain('expired');
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('validation errors (a list of messages) are joined', async () => {
    await start();
    server.answers.push(err(400, ['row must not be greater than 14', 'col must be an integer number']));
    await g.play(7, 7);
    expect(g.state.error).toBe('row must not be greater than 14; col must be an integer number');
  });

  // ---------- undo ----------

  describe('undo', () => {
    const two = view([[7, 7], [6, 6]], { aiMove: ai([6, 6], { q: 0.2 }) });
    const four = view([[7, 7], [6, 6], [8, 8], [5, 7]], { aiMove: ai([5, 7], { q: 0.6 }) });

    it("takes back your move and the AI's answer, and the win rate of that time is back", async () => {
      await start();
      server.answers.push([200, two], [200, four], [200, { ...two, aiMove: null }]);
      await g.play(7, 7);
      await g.play(8, 8);
      expect(g.humanWinRate.value).toBeCloseTo(0.2);
      await g.undo();
      expect(server.requests[3]).toEqual({ method: 'POST', url: '/api/game/undo', body: { gameId: ID } });
      expect(g.moves.value).toEqual([[7, 7], [6, 6]]);
      expect(g.humanWinRate.value).toBeCloseTo(0.4);
      expect(g.state.lastAi).toEqual({ move: [6, 6] });
      expect(g.canPlay(8, 8)).toBe(true);
      expect(JSON.parse(storage.getItem(STORAGE_KEY)!).estimates).toEqual([{ stones: 2, q: 0.2 }]);

      server.answers.push([200, view([])]);
      await g.undo();
      expect(g.humanWinRate.value).toBeNull();
      expect(g.state.lastAi).toBeNull();
      expect(g.canUndo.value).toBe(false); // nothing left to take back
      await g.undo();
      expect(server.requests).toHaveLength(5);
    });

    it("the AI's suggestions were for the position before: they disappear", async () => {
      await start('black', 'medium', two);
      server.answers.push([200, { moveNo: 3, suggestions: [{ move: [7, 8], rate: 0.6 }] }], [200, view([])]);
      await g.askHint();
      await g.undo();
      expect(g.suggestedMoves.value).toEqual([]);
    });

    it("while waiting you can't play; if it fails the stones stay", async () => {
      await start('black', 'medium', two);
      let answer!: (a: [number, unknown]) => void;
      server.answers.push(new Promise((resolve) => (answer = resolve)));
      const undoing = g.undo();
      expect(g.canPlay(8, 8)).toBe(false);
      expect(g.canUndo.value).toBe(false);
      answer(err(503, 'Your move could not be taken back. Please try again.') as [number, unknown]);
      await undoing;
      expect(g.state.error).toContain('could not be taken back');
      expect(g.moves.value).toHaveLength(2);
      expect(g.canUndo.value).toBe(true);
    });

    it('not after the game, and not before your first move (as White the AI starts)', async () => {
      await start('black', 'medium', view([[7, 7], [6, 6]], { status: 'white_won', toMove: null }));
      expect(g.canUndo.value).toBe(false);
      const first = view([[7, 7]], { humanColor: 'white', aiColor: 'black', toMove: 'white' });
      await start('white', 'medium', first);
      expect(g.canUndo.value).toBe(false);
    });
  });

  it('leave while the AI thinks (you logged out): its answer does not bring the game back', async () => {
    await start('black', 'medium', view([]));
    let answer!: (a: [number, unknown]) => void;
    server.answers.push(new Promise((resolve) => (answer = resolve)));
    const moving = g.play(7, 7);
    g.leave();
    answer([200, view([[7, 7], [6, 6]], { aiMove: ai([6, 6]) })]);
    await moving;
    expect(g.state).toMatchObject({ game: null, pending: null, thinking: false, error: null });
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  // ---------- "My games": go on with an unfinished game ----------

  it('continue: shows the game with the win rate of its last estimate, and saves it for a reload', async () => {
    const stones = [
      { move: [7, 7], q: null, thinkMs: null },
      { move: [6, 6], q: 0.5, thinkMs: 400 },
    ];
    server.answers.push([200, view([[7, 7], [6, 6]])], [200, { stones }]);
    await g.continueGame(ID);
    expect(server.requests.map((r) => r.url)).toEqual([`/api/game/${ID}`, `/api/game/${ID}/replay`]);
    expect(g.ready.value).toBe(true);
    expect(g.state.lastAi).toEqual({ move: [6, 6] });
    expect(g.humanWinRate.value).toBe(0.25);
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!)).toEqual({ gameId: ID, estimates: [{ stones: 2, q: 0.5 }] });
  });

  it('continue fails -> a message, and no game is opened', async () => {
    server.answers.push(err(503, 'Your game could not be loaded right now.'), [200, { stones: [] }]);
    await g.continueGame(ID);
    expect(g.state.game).toBeNull();
    expect(g.state.error).toBe('Your game could not be loaded right now.');
    expect(g.state.thinking).toBe(false);
  });

  // ---------- the AI's suggestions ----------

  describe('askHint', () => {
    const HINT = {
      moveNo: 3,
      suggestions: [
        { move: [7, 8], rate: 0.6 },
        { move: [8, 8], rate: 0.5 },
        { move: [5, 5], rate: 0.2 },
      ],
    };
    const position = view([[7, 7], [6, 6]]);

    it('shows the suggested points until you have played', async () => {
      await start('black', 'medium', position);
      server.answers.push([200, HINT]);
      await g.askHint();
      expect(server.requests[1]).toEqual({ method: 'POST', url: '/api/game/hint', body: { gameId: ID } });
      expect(g.suggestedMoves.value).toEqual([[7, 8], [8, 8], [5, 5]]);
      await g.askHint(); // you already have them: not asked again
      expect(server.requests).toHaveLength(2);

      server.answers.push(err(503, 'Your move could not be saved.'));
      const failed = g.play(8, 8);
      expect(g.suggestedMoves.value).toEqual([]); // gone as soon as your stone is on the board
      await failed;
      expect(g.suggestedMoves.value).toHaveLength(3); // the move was taken back: still the same position

      server.answers.push([200, view([[7, 7], [6, 6], [8, 8], [5, 7]], { aiMove: ai([5, 7]) })]);
      await g.play(8, 8);
      expect(g.state.hint).toBeNull();
      expect(g.suggestedMoves.value).toEqual([]);
    });

    it("while the AI is looking for them you can't play, or ask twice", async () => {
      await start('black', 'medium', position);
      let answer!: (a: [number, unknown]) => void;
      server.answers.push(new Promise((resolve) => (answer = resolve)));
      const asking = g.askHint();
      expect(g.state.hinting).toBe(true);
      expect(g.canPlay(8, 8)).toBe(false);
      await g.askHint();
      expect(server.requests).toHaveLength(2);
      answer([200, HINT]);
      await asking;
      expect(g.state.hinting).toBe(false);
      expect(g.canPlay(8, 8)).toBe(true);
    });

    it('only on your turn', async () => {
      await start('black', 'medium', view([[7, 7]], { status: 'white_won', toMove: null }));
      await g.askHint();
      expect(server.requests).toHaveLength(1);
    });

    it('the AI is down -> a message, and you can go on playing', async () => {
      await start('black', 'medium', position);
      server.answers.push(err(503, 'The AI is unavailable right now.'));
      await g.askHint();
      expect(g.state.error).toBe('The AI is unavailable right now.');
      expect(g.state.hinting).toBe(false);
      expect(g.canPlay(8, 8)).toBe(true);
    });
  });

  // ---------- win rate ----------

  it("your win rate = 1 - the AI's = (1 - q) / 2, kept through book and forced moves", async () => {
    await start();
    expect(g.humanWinRate.value).toBeNull(); // no estimate yet

    server.answers.push([200, view([[7, 7], [6, 6]], { aiMove: ai([6, 6], { book: true, q: null }) })]);
    await g.play(7, 7);
    expect(g.humanWinRate.value).toBeNull(); // book moves have no q

    server.answers.push([200, view([[7, 7], [6, 6], [7, 8], [7, 9]], { aiMove: ai([7, 9], { q: 0.4 }) })]);
    await g.play(7, 8);
    expect(g.humanWinRate.value).toBeCloseTo(0.3); // AI 70 %, you 30 %

    server.answers.push([
      200,
      view([[7, 7], [6, 6], [7, 8], [7, 9], [7, 6], [7, 5]], { aiMove: ai([7, 5], { forced: true, q: null }) }),
    ]);
    await g.play(7, 6);
    expect(g.humanWinRate.value).toBeCloseTo(0.3); // forced move: the last estimate stays
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).estimates).toEqual([{ stones: 4, q: 0.4 }]);
  });

  it('when the game is over the win rate is the result: 100 %, 0 % or 50 %', async () => {
    await start('black', 'medium', view([], { status: 'black_won' }));
    expect(g.humanWinRate.value).toBe(1);
    await start('white', 'medium', view([], { humanColor: 'white', status: 'black_won' }));
    expect(g.humanWinRate.value).toBe(0);
    await start('black', 'medium', view([], { status: 'tie' }));
    expect(g.humanWinRate.value).toBe(0.5);
  });

  // ---------- game over ----------

  it('the winning five is found for highlighting, and no more moves are possible', async () => {
    const moves: Move[] = [[7, 3], [0, 0], [7, 4], [0, 2], [7, 5], [0, 4], [7, 6], [0, 6], [7, 7]];
    await start('black', 'medium', view(moves, { status: 'black_won', toMove: null }));
    expect(g.winningLine.value).toHaveLength(5);
    expect(g.winningLine.value).toContainEqual([7, 3]);
    expect(g.myTurn.value).toBe(false);
    expect(g.canPlay(9, 9)).toBe(false);
  });

  // ---------- after a page reload ----------

  it('resume: the saved game is loaded again, with its last win estimate', async () => {
    storage.setItem(STORAGE_KEY, JSON.stringify({ gameId: ID, estimates: [{ stones: 2, q: -0.5 }] }));
    server.answers.push([200, view([[7, 7], [6, 6]])]);
    await g.resume();
    expect(server.requests[0]).toMatchObject({ method: 'GET', url: `/api/game/${ID}` });
    expect(g.state.game?.moves).toHaveLength(2);
    expect(g.state.lastAi?.move).toEqual([6, 6]); // the AI's last move, for the label
    expect(g.humanWinRate.value).toBeCloseTo(0.75);
    expect(g.state.loading).toBe(false);
  });

  it('resume with nothing saved: no request, the start screen', async () => {
    await g.resume();
    expect(server.requests).toHaveLength(0);
    expect(g.state.game).toBeNull();
    expect(g.state.loading).toBe(false);
  });

  it('resume a game the server forgot (404) -> start screen, message, save removed', async () => {
    storage.setItem(STORAGE_KEY, JSON.stringify({ gameId: ID, estimates: [] }));
    server.answers.push(err(404, 'No game with this id'));
    await g.resume();
    expect(g.state.game).toBeNull();
    expect(g.state.error).toContain('expired');
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('resume while the server is down: the save is kept for a later reload', async () => {
    storage.setItem(STORAGE_KEY, JSON.stringify({ gameId: ID, estimates: [] }));
    server.answers.push('offline');
    await g.resume();
    expect(g.state.error).toContain("Can't reach the server");
    expect(storage.getItem(STORAGE_KEY)).not.toBeNull();
  });

  it('a damaged save is ignored', async () => {
    storage.setItem(STORAGE_KEY, '{not json');
    await g.resume();
    expect(server.requests).toHaveLength(0);
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('leave (after signing out) forgets the saved game, and the server keeps it', async () => {
    await start();
    g.leave();
    expect(g.state.game).toBeNull();
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
    expect(server.requests).toHaveLength(1); // only the one that created it
  });

  // ---------- Exit Game ----------

  describe('exit', () => {
    const two = view([[7, 7], [6, 6]], { aiMove: ai([6, 6]) });

    it('an unfinished game is deleted on the server', async () => {
      await start('black', 'medium', two);
      server.answers.push([200, null]);
      await g.exit();
      expect(server.requests[1]).toEqual({ method: 'POST', url: '/api/game/exit', body: { gameId: ID } });
      expect(g.state).toMatchObject({ game: null, exiting: false, error: null });
      expect(storage.getItem(STORAGE_KEY)).toBeNull();
    });

    it('a finished game stays in "My games": nothing is sent', async () => {
      await start('black', 'medium', view([[7, 7], [6, 6]], { status: 'white_won', toMove: null }));
      await g.exit();
      expect(g.state.game).toBeNull();
      expect(server.requests).toHaveLength(1);
    });

    it('if it fails you are still in the game and can try again; a game that is already gone is fine', async () => {
      await start('black', 'medium', two);
      server.answers.push(err(503, 'The game could not be ended. Please try again.') as [number, unknown]);
      await g.exit();
      expect(g.state.game?.gameId).toBe(ID);
      expect(g.state.error).toContain('could not be ended');
      expect(g.canPlay(8, 8)).toBe(true);
      server.answers.push(err(404, 'No game with this id') as [number, unknown]);
      await g.exit();
      expect(g.state).toMatchObject({ game: null, error: null });
    });

    it('not while the AI is thinking; and while exiting you cannot play', async () => {
      await start('black', 'medium', view([]));
      let answer!: (a: [number, unknown]) => void;
      server.answers.push(new Promise((resolve) => (answer = resolve)));
      const moving = g.play(7, 7);
      expect(g.canExit.value).toBe(false);
      await g.exit();
      expect(server.requests).toHaveLength(2); // create and move
      answer([200, two]);
      await moving;

      server.answers.push(new Promise((resolve) => (answer = resolve)));
      const exiting = g.exit();
      expect(g.canPlay(8, 8)).toBe(false);
      expect(g.canUndo.value).toBe(false);
      answer([200, null]);
      await exiting;
      expect(g.state.game).toBeNull();
    });
  });
});

describe('helpers', () => {
  it('names points like a Go board: columns A-O, rows 15 (top) .. 1 (bottom)', () => {
    expect(pointName([7, 7])).toBe('H8');
    expect(pointName([0, 0])).toBe('A15');
    expect(pointName([14, 14])).toBe('O1');
  });

  it.each([
    ['black', 'black_won', 'won', 'You won! 🎉'],
    ['white', 'black_won', 'lost', 'You lost'],
    ['white', 'white_won', 'won', 'You won! 🎉'],
    ['black', 'white_won', 'lost', 'You lost'],
    ['black', 'tie', 'draw', 'Draw: the board is full'],
  ] as const)('you play %s, %s -> %s', (humanColor, status, how, text) => {
    expect(outcome({ humanColor, status })).toBe(how);
    expect(outcomeText({ humanColor, status })).toBe(text);
  });

  it('lineThrough finds 5+ in all four directions, and nothing for four', () => {
    const board = Array.from({ length: 15 }, () => Array<number>(15).fill(0));
    for (let i = 0; i < 5; i++) board[2 + i][10 - i] = 2; // anti-diagonal
    expect(lineThrough(board, 4, 8)).toHaveLength(5);
    board[6][6] = 0;
    expect(lineThrough(board, 4, 8)).toEqual([]);
    expect(lineThrough(board, 0, 0)).toEqual([]); // empty point
  });
});
