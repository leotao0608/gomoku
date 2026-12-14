import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AiClient } from '../ai/ai.client';
import type { AiMove } from '../opponents/opponent';
import { WeakOpponent } from '../opponents/weak.opponent';
import { GAME_TTL_MS, GameService } from './game.service';
import type { GameView } from './game.service';
import { SIZE } from './rules';
import type { Move } from './rules';

/**
 * A fake AI: answers with the moves queued in `answers` (or throws a queued Error) and remembers every
 * game it was asked about. So the tests need no AI service and can make the AI fail on purpose.
 */
class FakeAi {
  answers: (Move | Error | Promise<AiMove>)[] = [];
  calls: Move[][] = [];
  simulations: (number | undefined)[] = []; // what each call asked for

  chooseMove(moves: Move[], simulations?: number): Promise<AiMove> {
    this.calls.push(moves);
    this.simulations.push(simulations);
    const next = this.answers.shift();
    if (next === undefined)
      return Promise.reject(new Error('the test queued no answer'));
    if (next instanceof Error) return Promise.reject(next);
    if (next instanceof Promise) return next;
    return Promise.resolve({ move: next, seconds: 0.01 });
  }
}

describe('GameService', () => {
  let service: GameService;
  let ai: FakeAi;
  let weak: FakeAi;

  beforeEach(async () => {
    ai = new FakeAi();
    weak = new FakeAi();
    // Dependency injection: give GameService the fakes instead of the real AiClient / WeakOpponent
    const module = await Test.createTestingModule({
      providers: [
        GameService,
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

  it('medium and hard: the AI service, with 400 and 1600 simulations', async () => {
    ai.answers.push([7, 7], [7, 7]);
    await service.create('white', 'medium');
    await service.create('white', 'hard');
    expect(ai.simulations).toEqual([400, 1600]);
  });

  it('as White, if the AI fails: 503 and no game is left behind', async () => {
    ai.answers.push(new Error('connection refused'));
    await expect(service.create('white')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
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
    expect(service.get(gameId).moves).toEqual([
      [7, 7],
      [6, 6],
    ]);
  });

  it('unknown game -> 404', async () => {
    await expect(
      service.play('00000000-0000-4000-8000-000000000000', 7, 7),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(() => service.get('nope')).toThrow(NotFoundException);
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
    expect(service.get(gameId).moves).toHaveLength(2);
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

  // ---------- when the AI fails ----------

  it('AI down -> 503, your move is taken back, and trying again works', async () => {
    const { gameId } = await service.create('black');
    ai.answers.push(new Error('connection refused'));
    await expect(service.play(gameId, 7, 7)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(service.get(gameId).moves).toEqual([]); // exactly as before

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
    expect(service.get(gameId).moves).toEqual([]);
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

  // ---------- memory ----------

  it('games idle for longer than GAME_TTL_MS are forgotten', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-13T12:00:00Z') });
    const old = await service.create('black');
    jest.setSystemTime(Date.now() + GAME_TTL_MS + 1);
    await service.create('black'); // creating a game clears out old ones
    expect(() => service.get(old.gameId)).toThrow(NotFoundException);
  });
});
