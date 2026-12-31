import {
  BadRequestException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiClient } from '../ai/ai.client';
import { STRENGTH } from '../opponents/opponent';
import type { AiMove, Strength } from '../opponents/opponent';
import { AnalysisService } from './analysis.service';
import type { Replay } from './game.repository';
import type { GameService } from './game.service';
import type { Move } from './rules';
import { TryoutService } from './tryout.service';

describe('TryoutService', () => {
  let game: Replay;
  let next: Partial<AiMove>; // the AI's answer
  let service: TryoutService;
  const chooseMove = jest.fn();
  const suggest = jest.fn();

  const real: Move[] = [
    [7, 3],
    [0, 0],
    [7, 4],
    [0, 2],
    [7, 5],
    [0, 4],
    [7, 6],
    [0, 6],
    [7, 7],
  ];

  beforeEach(() => {
    // you: Black, against medium. You won with move 9 on row 7.
    game = {
      gameId: 'an id',
      humanColor: 'black',
      opponent: 'medium',
      status: 'black_won',
      stones: real.map((move) => ({ move, q: null, thinkMs: null })),
    };
    next = { move: [9, 9], q: 0.2 };
    chooseMove.mockReset().mockImplementation(() => Promise.resolve(next));
    suggest
      .mockReset()
      .mockResolvedValue([{ move: [6, 6], q: 0.5 }] as unknown);
    const ai = { chooseMove, suggest } as unknown as AiClient;
    const games = {
      replay: () => Promise.resolve(game),
    } as unknown as GameService;
    service = new TryoutService(games, new AnalysisService(games, ai));
  });

  // ---------- the AI's answer ----------

  it('the AI answers your move, after the real moves and the tried ones', async () => {
    const answer = await service.answer('an id', 2, [
      [8, 8],
      [5, 5],
      [8, 9],
    ]);
    expect(answer).toEqual({
      status: 'playing',
      aiMove: [9, 9],
      winRate: 0.4, // the AI expects +0.2
    });
    const moves = [...real.slice(0, 2), [8, 8], [5, 5], [8, 9]];
    expect(chooseMove).toHaveBeenCalledWith(moves, STRENGTH.medium);
  });

  it('plays with the network of your opponent, always with 400 simulations', async () => {
    for (const opponent of ['easy', 'medium', 'hard'] as const) {
      game.opponent = opponent;
      await service.answer('an id', 0, [[8, 8]]);
      await service.hint('an id', 0, [
        [8, 8],
        [5, 5],
      ]);
    }
    const used = (mock: jest.Mock, i: number) =>
      mock.mock.calls.map((call: unknown[]) => call[i] as Strength);
    const expected = ['medium', 'medium', 'hard'].map((level) => ({
      level,
      simulations: 400,
    }));
    expect(used(chooseMove, 1)).toEqual(expected);
    expect(used(suggest, 2)).toEqual(expected);
  });

  it('works for White too', async () => {
    game.humanColor = 'white';
    const { aiMove } = await service.answer('an id', 1, [[8, 8]]);
    expect(aiMove).toEqual([9, 9]);
  });

  // ---------- the end ----------

  it('your move makes five -> you win, and the AI is not asked', async () => {
    expect(await service.answer('an id', 8, [[7, 2]])).toEqual({
      status: 'black_won',
      aiMove: null,
      winRate: 1,
    });
    expect(chooseMove).not.toHaveBeenCalled();
  });

  it('the AI makes five -> it wins', async () => {
    const tried: Move[] = [
      [14, 0],
      [0, 1], // White: four on row 0, with [0, 3] empty
      [14, 2],
    ];
    next = { move: [0, 3], q: 0.9 };
    expect(await service.answer('an id', 6, tried)).toEqual({
      status: 'white_won',
      aiMove: [0, 3],
      winRate: 0,
    });
  });

  // ---------- suggestions ----------

  it('the best moves for you there', async () => {
    const tried: Move[] = [
      [8, 8],
      [5, 5],
    ];
    suggest.mockResolvedValue([{ move: [6, 6], q: 0.5 }]);
    expect(await service.hint('an id', 2, tried)).toEqual({
      moveNo: 5,
      suggestions: [{ move: [6, 6], rate: 0.75 }],
    });
  });

  // ---------- refused ----------

  it.each([
    ['the AI is to move there', 1, [[8, 8]]],
    ['the game is shorter', 10, [[8, 8]]],
    ['the last move is not yours', 2, [[8, 8], [5, 5]]], // prettier-ignore
    ['a taken point', 2, [[7, 3]]],
    ['tried twice', 2, [[8, 8], [5, 5], [8, 8]]], // prettier-ignore
    ['after a five', 8, [[7, 2], [5, 5], [8, 8]]], // prettier-ignore
  ] as [string, number, Move[]][])('%s -> 400', async (_, step, tried) => {
    await expect(service.answer('an id', step, tried)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(chooseMove).not.toHaveBeenCalled();
  });

  it('no suggestions when it is not your turn, or after a five', async () => {
    await expect(service.hint('an id', 2, [[8, 8]])).rejects.toThrow('turn');
    game.humanColor = 'white';
    const five: Move[] = [
      [14, 0],
      [7, 7],
    ];
    await expect(service.hint('an id', 7, five)).rejects.toThrow('over');
    expect(suggest).not.toHaveBeenCalled();
  });

  it('a game that is still running -> 400: no help from outside', async () => {
    game.status = 'playing';
    await expect(service.answer('an id', 2, [[8, 8]])).rejects.toThrow(
      'game is over',
    );
  });

  it.each([
    [
      'is down',
      () => chooseMove.mockRejectedValue(new Error('connection refused')),
    ],
    ['plays on a taken point', () => (next = { move: [8, 8], q: 0 })],
  ])('the AI %s -> 503', async (_, prepare) => {
    const log = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
    prepare();
    await expect(service.answer('an id', 2, [[8, 8]])).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    log.mockRestore();
  });
});
