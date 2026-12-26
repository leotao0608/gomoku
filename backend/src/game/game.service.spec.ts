import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AiClient } from '../ai/ai.client';
import type { AiMove, Strength } from '../opponents/opponent';
import { WeakOpponent } from '../opponents/weak.opponent';
import { GameRepository } from './game.repository';
import type {
  GameSummary,
  LevelRecord,
  NewGame,
  NewMove,
  Owner,
  Replay,
  SavedGame,
} from './game.repository';
import { GAME_TTL_MS, GAMES_LISTED, GameService } from './game.service';
import type { GameView, Status } from './game.service';
import { SIZE } from './rules';
import type { Move } from './rules';

/**
 * A fake AI: answers with the moves queued in `answers` (or throws a queued Error) and remembers every
 * game it was asked about. So the tests need no AI service and can make the AI fail on purpose.
 */
class FakeAi {
  answers: (Move | Error | Promise<AiMove>)[] = [];
  calls: Move[][] = [];
  strengths: (Strength | undefined)[] = []; // what each call asked for

  chooseMove(moves: Move[], strength?: Strength): Promise<AiMove> {
    this.calls.push(moves);
    this.strengths.push(strength);
    const next = this.answers.shift();
    if (next === undefined)
      return Promise.reject(new Error('the test queued no answer'));
    if (next instanceof Error) return Promise.reject(next);
    if (next instanceof Promise) return next;
    return Promise.resolve({ move: next, seconds: 0.01 });
  }
}

/**
 * A fake database: keeps the saved games in a Map, and can fail on purpose. `on = false` behaves like
 * the real one without DATABASE_URL: nothing is saved or found.
 */
class FakeRepository {
  on = true;
  error: Error | null = null;
  breakAfterSaving = false; // the turn is saved, but the answer never arrives
  games = new Map<string, SavedGame>();
  stones: NewMove[] = []; // everything saved so far
  owners: Owner[] = []; // who started each game
  asked: [Owner, number][] = []; // what each call of findGames asked for
  played: LevelRecord[] = []; // what findRecord answers

  async insertGame(game: NewGame, stones: NewMove[] = []): Promise<void> {
    await this.check();
    if (!this.on) return;
    const { id, humanColor, opponent } = game;
    this.owners.push({ userId: game.userId, playerId: game.playerId });
    const saved = { id, humanColor, opponent, moves: [] };
    this.games.set(id, { ...saved, status: 'playing' });
    await this.saveTurn(id, stones, 'playing');
  }

  async saveTurn(id: string, stones: NewMove[], status: Status) {
    await this.check();
    if (!this.on) return;
    const game = this.games.get(id)!;
    game.moves.push(...stones.map((s) => s.move));
    game.status = status;
    this.stones.push(...stones);
    if (this.breakAfterSaving) throw new Error('connection terminated');
  }

  async undoMoves(id: string, keep: number): Promise<void> {
    await this.check();
    if (this.on) this.games.get(id)!.moves.length = keep;
  }

  async deleteUnfinished(id: string): Promise<void> {
    await this.check();
    this.games.delete(id);
  }

  async findGame(id: string): Promise<SavedGame | null> {
    await this.check();
    const game = this.on ? this.games.get(id) : undefined;
    return game ? structuredClone(game) : null;
  }

  async findReplay(id: string): Promise<Replay | null> {
    const game = await this.findGame(id);
    if (!game) return null;
    const { humanColor, opponent, status } = game;
    return { gameId: id, humanColor, opponent, status, stones: [] };
  }

  async findGames(owner: Owner, limit: number): Promise<GameSummary[]> {
    await this.check();
    this.asked.push([owner, limit]);
    return [];
  }

  async findRecord(): Promise<LevelRecord[]> {
    await this.check();
    return this.played;
  }

  private check(): Promise<void> {
    return this.error ? Promise.reject(this.error) : Promise.resolve();
  }
}

describe('GameService', () => {
  let service: GameService;
  let ai: FakeAi;
  let weak: FakeAi;
  let saved: FakeRepository;

  beforeEach(async () => {
    ai = new FakeAi();
    weak = new FakeAi();
    saved = new FakeRepository();
    // Dependency injection: give GameService the fakes instead of the real AiClient / WeakOpponent / GameRepository
    const module = await Test.createTestingModule({
      providers: [
        GameService,
        { provide: GameRepository, useValue: saved },
        { provide: AiClient, useValue: ai },
        { provide: WeakOpponent, useValue: weak },
      ],
    }).compile();
    service = module.get(GameService);
  });

  afterEach(() => jest.useRealTimers());

  // ---------- creating ----------

  it('as Black: an empty board, your turn, the AI is not asked', async () => {
    const game = await service.create('black');
    expect(game).toMatchObject({
      humanColor: 'black',
      aiColor: 'white',
      opponent: 'medium',
      moves: [],
    });
    expect(game.status).toBe('playing');
    expect(game.toMove).toBe('black');
    expect(ai.calls).toHaveLength(0);
  });

  it('as White: the AI (Black) has already played its first move', async () => {
    ai.answers.push([7, 7]);
    const game = await service.create('white');
    expect(ai.calls).toEqual([[]]); // asked with an empty game
    expect(game.moves).toEqual([[7, 7]]);
    expect(game.board[7][7]).toBe(1);
    expect(game.aiMove?.move).toEqual([7, 7]);
    expect(game.toMove).toBe('white');
  });

  it('easy: the MinMax opponent is used, not the AI service', async () => {
    weak.answers.push([7, 7]);
    await service.create('white', 'easy');
    expect(weak.calls).toHaveLength(1);
    expect(ai.calls).toHaveLength(0);
  });

  it('medium and hard: the AI service, with another network and more simulations for hard', async () => {
    ai.answers.push([7, 7], [7, 7]);
    await service.create('white', 'medium');
    await service.create('white', 'hard');
    expect(ai.strengths).toEqual([
      { level: 'medium', simulations: 400 },
      { level: 'hard', simulations: 800 },
    ]);
  });

  it('as White, if the AI fails: 503 and no game is left behind', async () => {
    ai.answers.push(new Error('connection refused'));
    await expect(service.create('white')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(saved.games.size).toBe(0);
  });

  // ---------- playing ----------

  it('a move: your stone, then the AI gets the whole game and answers', async () => {
    const { gameId } = await service.create('black');
    ai.answers.push([6, 6]);
    const game = await service.play(gameId, 7, 7);

    expect(ai.calls).toEqual([[[7, 7]]]);
    expect(game.yourMove).toEqual([7, 7]);
    expect(game.aiMove?.move).toEqual([6, 6]);
    expect(game.moves).toEqual([
      [7, 7],
      [6, 6],
    ]);
    expect(game.board[7][7]).toBe(1);
    expect(game.board[6][6]).toBe(2);
    expect(game.toMove).toBe('black');
  });

  it('get() shows the same game', async () => {
    const { gameId } = await service.create('black');
    ai.answers.push([6, 6]);
    await service.play(gameId, 7, 7);
    expect((await service.get(gameId)).moves).toEqual([
      [7, 7],
      [6, 6],
    ]);
  });

  it('unknown game -> 404', async () => {
    await expect(
      service.play('00000000-0000-4000-8000-000000000000', 7, 7),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.get('nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a taken point or a point off the board -> 400, nothing changes', async () => {
    const { gameId } = await service.create('black');
    ai.answers.push([6, 6]);
    await service.play(gameId, 7, 7);
    await expect(service.play(gameId, 7, 7)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.play(gameId, 6, 6)).rejects.toThrow('already taken');
    await expect(service.play(gameId, 15, 0)).rejects.toThrow('off the board');
    expect((await service.get(gameId)).moves).toHaveLength(2);
    expect(ai.calls).toHaveLength(1);
  });

  it('you make five: you win, the AI is not asked, later moves -> 400', async () => {
    const { gameId } = await service.create('black');
    for (const [col, aiMove] of [
      [3, [0, 0]],
      [4, [0, 2]],
      [5, [0, 4]],
      [6, [0, 6]],
    ] as [number, Move][]) {
      ai.answers.push(aiMove);
      await service.play(gameId, 7, col);
    }
    const game = await service.play(gameId, 7, 7);
    expect(game.status).toBe('black_won');
    expect(game.toMove).toBeNull();
    expect(game.aiMove).toBeNull();
    expect(ai.calls).toHaveLength(4);
    await expect(service.play(gameId, 9, 9)).rejects.toThrow(
      'The game is over',
    );
  });

  it('the AI makes five: the AI wins', async () => {
    const { gameId } = await service.create('black');
    const humanMoves: Move[] = [
      [0, 0],
      [0, 2],
      [0, 4],
      [0, 6],
      [0, 8],
    ];
    let game: GameView | undefined;
    for (let i = 0; i < 5; i++) {
      ai.answers.push([7, 3 + i]); // White builds five on row 7
      game = await service.play(gameId, ...humanMoves[i]);
    }
    expect(game!.status).toBe('white_won');
    expect(game!.aiMove?.move).toEqual([7, 7]);
  });

  it('a full board with no five is a tie', async () => {
    // colour of (r, c) = (c div 2 + r) mod 2: no five anywhere (same pattern as the Python tests)
    const black: Move[] = [];
    const white: Move[] = [];
    for (let r = 0; r < SIZE; r++)
      for (let c = 0; c < SIZE; c++)
        (((c >> 1) + r) % 2 === 0 ? black : white).push([r, c]);
    const { gameId } = await service.create('black');
    ai.answers.push(...white); // 112 answers
    let game: GameView | undefined;
    for (const [r, c] of black) game = await service.play(gameId, r, c); // 113 moves
    expect(game!.status).toBe('tie');
    expect(game!.moves).toHaveLength(SIZE * SIZE);
  });

  // ---------- undo ----------

  describe('undo', () => {
    it("takes back your move and the AI's answer, and you go on from there", async () => {
      const { gameId } = await service.create('black');
      ai.answers.push([6, 6], [6, 8], [5, 5]);
      await service.play(gameId, 7, 7);
      const before = await service.get(gameId);
      await service.play(gameId, 8, 8);

      expect(await service.undo(gameId)).toEqual(before);
      expect(saved.games.get(gameId)?.moves).toEqual(before.moves);
      const game = await service.play(gameId, 8, 8); // the point is free again
      expect(game.moves).toEqual([...before.moves, [8, 8], [5, 5]]);
      expect(ai.calls[2]).toEqual([...before.moves, [8, 8]]);
    });

    it('again and again, until the start of the game; then 400', async () => {
      const { gameId } = await service.create('black');
      ai.answers.push([6, 6], [6, 8]);
      await service.play(gameId, 7, 7);
      await service.play(gameId, 8, 8);
      await service.undo(gameId);
      expect((await service.undo(gameId)).moves).toEqual([]);
      await expect(service.undo(gameId)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it("as White the AI's first stone always stays", async () => {
      ai.answers.push([7, 7], [6, 6]);
      const { gameId } = await service.create('white');
      await expect(service.undo(gameId)).rejects.toThrow("haven't played");
      await service.play(gameId, 8, 8);
      expect((await service.undo(gameId)).moves).toEqual([[7, 7]]);
    });

    it('works without a database too', async () => {
      saved.on = false;
      const { gameId } = await service.create('black');
      ai.answers.push([6, 6]);
      await service.play(gameId, 7, 7);
      expect((await service.undo(gameId)).moves).toEqual([]);
    });

    it('while the AI is thinking -> 409; after the game -> 400', async () => {
      const { gameId } = await service.create('black');
      let finish!: (ai: AiMove) => void;
      ai.answers.push(new Promise<AiMove>((resolve) => (finish = resolve)));
      const move = service.play(gameId, 7, 3);
      await expect(service.undo(gameId)).rejects.toBeInstanceOf(
        ConflictException,
      );
      finish({ move: [0, 0] });
      await move;
      ai.answers.push([0, 2], [0, 4], [0, 6]);
      for (const col of [4, 5, 6, 7]) await service.play(gameId, 7, col);
      await expect(service.undo(gameId)).rejects.toThrow('The game is over');
    });

    it('the database fails -> 503, the stones stay, and trying again works', async () => {
      const { gameId } = await service.create('black');
      ai.answers.push([6, 6]);
      await service.play(gameId, 7, 7);
      saved.error = new Error('connection terminated');
      const undo = service.undo(gameId);
      await expect(undo).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(undo).rejects.toThrow('could not be taken back');

      saved.error = null;
      expect((await service.get(gameId)).moves).toHaveLength(2);
      expect((await service.undo(gameId)).moves).toEqual([]);
    });
  });

  // ---------- exit ----------

  describe('exit', () => {
    it.each([true, false])('the game is gone (database: %s)', async (on) => {
      saved.on = on;
      const { gameId } = await service.create('black');
      const { gameId: other } = await service.create('black');
      await service.exit(gameId);
      await expect(service.get(gameId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(service.exit(gameId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect((await service.get(other)).status).toBe('playing');
    });

    it('while the AI is thinking -> 409; a finished game -> 400, and it stays', async () => {
      const { gameId } = await service.create('black');
      let finish!: (ai: AiMove) => void;
      ai.answers.push(new Promise<AiMove>((resolve) => (finish = resolve)));
      const move = service.play(gameId, 7, 3);
      await expect(service.exit(gameId)).rejects.toBeInstanceOf(
        ConflictException,
      );
      finish({ move: [0, 0] });
      await move;
      ai.answers.push([0, 2], [0, 4], [0, 6]);
      for (const col of [4, 5, 6, 7]) await service.play(gameId, 7, col);
      await expect(service.exit(gameId)).rejects.toThrow('The game is over');
      expect((await service.get(gameId)).status).toBe('black_won');
    });

    it('the database fails -> 503, the game is still there, and trying again works', async () => {
      const { gameId } = await service.create('black');
      saved.error = new Error('connection terminated');
      const exit = service.exit(gameId);
      await expect(exit).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(exit).rejects.toThrow('could not be ended');

      saved.error = null;
      expect((await service.get(gameId)).status).toBe('playing');
      await service.exit(gameId);
      expect(saved.games.size).toBe(0);
    });
  });

  // ---------- when the AI fails ----------

  it('AI down -> 503, your move is taken back, and trying again works', async () => {
    const { gameId } = await service.create('black');
    ai.answers.push(new Error('connection refused'));
    await expect(service.play(gameId, 7, 7)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect((await service.get(gameId)).moves).toEqual([]); // exactly as before

    ai.answers.push([6, 6]);
    expect((await service.play(gameId, 7, 7)).moves).toEqual([
      [7, 7],
      [6, 6],
    ]);
  });

  it('the AI answers an illegal move -> 503, the game is unchanged', async () => {
    const { gameId } = await service.create('black');
    ai.answers.push([7, 7]); // the point you just played
    await expect(service.play(gameId, 7, 7)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    ai.answers.push([20, 3]); // off the board
    await expect(service.play(gameId, 7, 7)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect((await service.get(gameId)).moves).toEqual([]);
  });

  it('a second move while the AI is still thinking -> 409', async () => {
    const { gameId } = await service.create('black');
    let finish!: (ai: AiMove) => void;
    ai.answers.push(new Promise<AiMove>((resolve) => (finish = resolve))); // the AI "thinks" until we say
    const first = service.play(gameId, 7, 7);

    await expect(service.play(gameId, 8, 8)).rejects.toBeInstanceOf(
      ConflictException,
    );
    finish({ move: [6, 6] });
    expect((await first).moves).toEqual([
      [7, 7],
      [6, 6],
    ]);
  });

  // ---------- memory and database ----------

  it('without a database, games idle for longer than GAME_TTL_MS are gone', async () => {
    saved.on = false;
    jest.useFakeTimers({ now: new Date('2026-12-13T12:00:00Z') });
    const old = await service.create('black');
    jest.setSystemTime(Date.now() + GAME_TTL_MS + 1);
    await service.create('black'); // creating a game clears out old ones
    await expect(service.get(old.gameId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('with a database, an old game is loaded again and you can go on playing', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-13T12:00:00Z') });
    const { gameId } = await service.create('black', 'hard');
    ai.answers.push([6, 6], [6, 8]);
    await service.play(gameId, 7, 7);
    jest.setSystemTime(Date.now() + GAME_TTL_MS + 1);
    await service.create('black');

    const game = await service.play(gameId.toUpperCase(), 8, 8);
    expect(game).toMatchObject({
      gameId,
      humanColor: 'black',
      opponent: 'hard',
    });
    expect(game.moves).toHaveLength(4);
    expect(ai.calls[1]).toEqual([
      [7, 7],
      [6, 6],
      [8, 8],
    ]);
    expect(saved.games.get(gameId)?.moves).toEqual(game.moves);
  });

  it('saves the stones with their numbers, and what the AI thought about its own', async () => {
    const answer = (move: Move, q: number | null, seconds: number) =>
      Promise.resolve<AiMove>({ move, q, seconds, model: 'run1' });
    ai.answers.push(answer([7, 7], 0.1, 0.0004), answer([6, 6], -0.5, 1.2346));
    const { gameId } = await service.create('white');
    await service.play(gameId, 8, 8);
    expect(saved.stones).toEqual([
      { moveNo: 1, move: [7, 7], q: 0.1, thinkMs: 0, model: 'run1' },
      { moveNo: 2, move: [8, 8] },
      { moveNo: 3, move: [6, 6], q: -0.5, thinkMs: 1235, model: 'run1' },
    ]);
  });

  it('saves nothing when the AI fails', async () => {
    const { gameId } = await service.create('black');
    ai.answers.push(new Error('connection refused'));
    await expect(service.play(gameId, 7, 7)).rejects.toThrow(
      'The server is busy',
    );
    expect(saved.stones).toEqual([]);
  });

  it('a new game that cannot be saved -> 503 with a short message', async () => {
    saved.error = new Error('password authentication failed');
    const start = service.create('black');
    await expect(start).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(start).rejects.toThrow('The new game could not be saved');
  });

  it('the log says why, even if the error has no message (database switched off)', async () => {
    const log = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
    const off = Object.assign(new AggregateError([]), { code: 'ECONNREFUSED' });
    saved.error = off;
    await expect(service.create('black')).rejects.toThrow('could not be saved');
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/ECONNREFUSED/));
    log.mockRestore();
  });

  it('a turn that cannot be saved -> 503, taken back, and trying again works', async () => {
    const { gameId } = await service.create('black');
    ai.answers.push([6, 6], [6, 6]);
    saved.error = new Error('connection terminated');
    const turn = service.play(gameId, 7, 7);
    await expect(turn).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(turn).rejects.toThrow('could not be saved');
    await expect(service.get(gameId)).rejects.toThrow('could not be loaded'); // still down

    saved.error = null;
    expect((await service.get(gameId)).moves).toEqual([]);
    expect((await service.play(gameId, 7, 7)).moves).toHaveLength(2);
  });

  it('a turn that WAS saved although the connection broke -> the game goes on after it', async () => {
    const { gameId } = await service.create('black');
    ai.answers.push([6, 6]);
    saved.breakAfterSaving = true;
    await expect(service.play(gameId, 7, 7)).rejects.toThrow('could not');
    expect((await service.get(gameId)).moves).toEqual([
      [7, 7],
      [6, 6],
    ]);
  });

  it('the record has a line for every level, also for those never played', async () => {
    saved.played = [{ opponent: 'hard', won: 1, lost: 2, drawn: 0 }];
    const none = { won: 0, lost: 0, drawn: 0 };
    expect(await service.record('user-1')).toEqual([
      { opponent: 'easy', ...none },
      { opponent: 'medium', ...none },
      { opponent: 'hard', won: 1, lost: 2, drawn: 0 },
    ]);
  });

  it('remembers who started a game, and lists only the newest games', async () => {
    const guest = { playerId: 'browser-1' };
    await service.create('black', 'easy', guest);
    await service.create('black', 'easy', { userId: 'user-1' });
    await service.create('black', 'easy');
    expect(saved.owners).toEqual([guest, { userId: 'user-1' }, {}]);

    expect(await service.list(guest)).toEqual([]);
    expect(saved.asked).toEqual([[guest, GAMES_LISTED]]);
    saved.error = new Error('connect ECONNREFUSED');
    const list = service.list(guest);
    await expect(list).rejects.toThrow(ServiceUnavailableException);
    await expect(list).rejects.toThrow('Your games could not be loaded');
  });

  it('a replay: 404 for an unknown game, 503 when the database is down', async () => {
    const { gameId } = await service.create('black', 'easy');
    expect(await service.replay(gameId.toUpperCase())).toMatchObject({
      gameId,
      opponent: 'easy',
    });
    await expect(
      service.replay('00000000-0000-4000-8000-000000000000'),
    ).rejects.toBeInstanceOf(NotFoundException);
    saved.error = new Error('connection terminated');
    await expect(service.replay(gameId)).rejects.toThrow('could not be loaded');
  });

  it('two moves at once in a game that must be loaded first -> one of them gets 409', async () => {
    const id = '00000000-0000-4000-8000-000000000001';
    await saved.insertGame({ id, humanColor: 'black', opponent: 'medium' });
    ai.answers.push([6, 6], [5, 5]);
    const results = await Promise.allSettled([
      service.play(id, 7, 7),
      service.play(id, 8, 8),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(saved.games.get(id)?.moves).toHaveLength(2);
  });
});
