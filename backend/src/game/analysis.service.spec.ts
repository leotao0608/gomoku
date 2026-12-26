import {
  BadRequestException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiClient } from '../ai/ai.client';
import type { SuggestedMove } from '../ai/ai.client';
import { STRENGTH } from '../opponents/opponent';
import type { AiMove } from '../opponents/opponent';
import { AnalysisService } from './analysis.service';
import type { Replay, ReplayStone } from './game.repository';
import type { GameService, GameView } from './game.service';
import type { Move } from './rules';

const stone = (row: number, col: number, q: number | null = null) =>
  ({ move: [row, col], q, thinkMs: null }) as ReplayStone;
const answer = (move: Move, q: number | null, forced = false): AiMove => ({
  move,
  q,
  forced,
});

describe('AnalysisService', () => {
  let game: Replay; // what the replay is about
  let playing: Partial<GameView>; // the running game, for hints
  let suggested: SuggestedMove[] | Error; // the AI's answer to "the best moves?"
  let answers: AiMove[]; // its answers to "your move?", one after the other
  let asked: Move[][]; // the positions after your move that it was asked about
  let service: AnalysisService;
  const suggest = jest.fn();

  beforeEach(() => {
    // you: Black, against medium; White won. Your moves are 1, 3 and 5.
    game = {
      gameId: 'an id',
      humanColor: 'black',
      opponent: 'medium',
      status: 'white_won',
      stones: [
        stone(7, 7),
        stone(6, 6, 0.1),
        stone(7, 9),
        stone(6, 8, 0.6), // the AI's answer to move 3: it expects +0.6, so you have -0.6 (20%)
        stone(0, 0),
      ],
    };
    playing = {
      humanColor: 'black',
      opponent: 'medium',
      status: 'playing',
      toMove: 'black',
      moves: [
        [7, 7],
        [6, 6],
      ],
    };
    suggested = [];
    answers = [];
    asked = [];
    suggest.mockReset().mockImplementation(() => {
      return suggested instanceof Error
        ? Promise.reject(suggested)
        : Promise.resolve(suggested);
    });
    const ai = {
      suggest,
      chooseMove: (moves: Move[]) => {
        asked.push(moves);
        const next = answers.shift();
        return next
          ? Promise.resolve(next)
          : Promise.reject(new Error('no answer queued'));
      },
    };
    const games = {
      replay: () => Promise.resolve(game),
      get: () => Promise.resolve(playing),
    };
    service = new AnalysisService(
      games as unknown as GameService,
      ai as unknown as AiClient,
    );
  });

  // ---------- hints while you play ----------

  describe('hint', () => {
    it('the best three moves for you now, with your win rate', async () => {
      suggested = [
        { move: [7, 8], q: 0.2 },
        { move: [8, 8], q: 0 },
        { move: [5, 5], q: -0.5 },
      ];
      expect(await service.hint('an id')).toEqual({
        moveNo: 3,
        suggestions: [
          { move: [7, 8], rate: 0.6 },
          { move: [8, 8], rate: 0.5 },
          { move: [5, 5], rate: 0.25 },
        ],
      });
      expect(suggest).toHaveBeenCalledWith(playing.moves, 3, STRENGTH.medium);
    });

    it('is as strong as your opponent; against easy as medium', async () => {
      suggested = [{ move: [7, 8], q: 0.2 }];
      for (const opponent of ['hard', 'easy'] as const) {
        playing.opponent = opponent;
        await service.hint('an id');
      }
      expect(suggest.mock.calls.map((c: unknown[]) => c[2])).toEqual([
        STRENGTH.hard,
        STRENGTH.medium,
      ]);
    });

    it.each([
      ['the game is over', { status: 'white_won', toMove: null }],
      ['the AI is thinking', { toMove: 'white' }],
    ] as [string, Partial<GameView>][])('%s -> 400', async (_, change) => {
      playing = { ...playing, ...change };
      await expect(service.hint('an id')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(suggest).not.toHaveBeenCalled();
    });
  });

  // ---------- your move in a replay ----------

  it('asks about the position before your move, as strong as your opponent', async () => {
    game.opponent = 'hard';
    suggested = [{ move: [7, 9], q: 0.2 }];
    await service.analyze('an id', 3);
    const before = [
      [7, 7],
      [6, 6],
    ];
    expect(suggest).toHaveBeenCalledWith(before, 3, STRENGTH.hard);
  });

  it("the AI's first choice -> best", async () => {
    suggested = [
      { move: [7, 9], q: 0.2 },
      { move: [5, 5], q: 0 },
    ];
    expect(await service.analyze('an id', 3)).toEqual({
      moveNo: 3,
      suggestions: [
        { move: [7, 9], rate: 0.6 },
        { move: [5, 5], rate: 0.5 },
      ],
      playedRate: 0.6,
      verdict: 'best',
    });
  });

  it.each([
    [-0.55, 'good'], // 22.5% -> 20%
    [-0.4, 'inaccurate'], // 30% -> 20%
    [0.2, 'mistake'], // 60% -> 20%
    [-0.95, 'lost'], // 2.5%, whatever you play
  ])(
    'your move is worth -0.6, the suggested one %d -> %s (no second search needed)',
    async (q, verdict) => {
      suggested = [{ move: [5, 5], q }];
      const result = await service.analyze('an id', 3);
      expect(result.verdict).toBe(verdict);
      expect(result.playedRate).toBeCloseTo(0.2);
      expect(asked).toHaveLength(0);
    },
  );

  it('your move is in the list -> the list shows the same win rate for it', async () => {
    suggested = [
      { move: [5, 5], q: 0.2 },
      { move: [7, 9], q: 0.1 }, // your move: really 20%, as the AI's answer showed
      { move: [8, 8], q: 0 },
    ];
    const { suggestions } = await service.analyze('an id', 3);
    expect(suggestions.map((s) => s.move)).toEqual([
      [5, 5],
      [8, 8],
      [7, 9],
    ]);
    expect(suggestions[2].rate).toBeCloseTo(0.2);
  });

  it('against easy there is no saved estimate: asks about the position after your move', async () => {
    game.opponent = 'easy';
    game.stones[3].q = null;
    suggested = [{ move: [5, 5], q: 0.5 }];
    answers = [answer([6, 7], 0.4)];
    const result = await service.analyze('an id', 3);
    expect(asked).toEqual([
      [
        [7, 7],
        [6, 6],
        [7, 9],
      ],
    ]);
    expect(result.playedRate).toBeCloseTo(0.3); // +0.4 for the AI = -0.4 for you
    expect(result.verdict).toBe('mistake');
  });

  it('a forced block is only a quick guess: plays it and asks again', async () => {
    game.stones[3].q = null;
    suggested = [{ move: [5, 5], q: 0.5 }];
    answers = [
      answer([6, 7], 0.9, true), // the AI must block...
      answer([8, 8], 0.8), // ...and then you are to move, with +0.8
    ];
    const result = await service.analyze('an id', 3);
    expect(asked[1]).toHaveLength(4);
    expect(result.playedRate).toBeCloseTo(0.9);
    expect(result.verdict).toBe('good');
  });

  describe('fours and fives', () => {
    // Black has four in a row after move 7: (7,3) .. (7,6)
    const four = [
      stone(7, 3),
      stone(0, 0, 0),
      stone(7, 4),
      stone(0, 2, 0),
      stone(7, 5),
      stone(0, 4, 0),
      stone(7, 6),
    ];

    it("doesn't trust the saved estimate when the AI had to block", async () => {
      game.stones = [...four, stone(7, 7, 0.9), stone(9, 9)];
      suggested = [{ move: [5, 5], q: 0.9 }];
      answers = [
        answer([7, 7], 0.9, true),
        answer([7, 2], 1, true), // you make five
      ];
      const result = await service.analyze('an id', 7);
      expect(result.playedRate).toBe(1);
      expect(result.verdict).toBe('good');
    });

    it('your move made five -> win, whatever the AI suggests', async () => {
      game.stones = [...four, stone(9, 9, -1), stone(7, 7)];
      game.status = 'black_won';
      suggested = [{ move: [7, 2], q: 1 }];
      const result = await service.analyze('an id', 9);
      expect(result).toMatchObject({ verdict: 'win', playedRate: 1 });
    });

    it('you could have made five -> missed_win, even if you are still far ahead', async () => {
      game.stones = [
        ...four,
        stone(9, 9, -0.9),
        stone(10, 10),
        stone(1, 1, -0.98),
      ];
      suggested = [{ move: [7, 7], q: 1 }];
      answers = [answer([7, 7], -0.98)];
      const result = await service.analyze('an id', 9);
      expect(result.verdict).toBe('missed_win');
    });
  });

  // ---------- refused ----------

  it.each([
    ['the AI moved there', 2],
    ['no such move', 7],
    ['no such move', 0],
    ['no such move', -1],
  ])('%s (move %d) -> 400', async (_, moveNo) => {
    await expect(service.analyze('an id', moveNo)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(suggest).not.toHaveBeenCalled();
  });

  it('a game that is still running -> 400: comments only in a replay', async () => {
    game.status = 'playing';
    await expect(service.analyze('an id', 3)).rejects.toThrow('game is over');
    expect(suggest).not.toHaveBeenCalled();
  });

  it.each([
    ['is down', new Error('connection refused')],
    [
      'suggests a taken point',
      [
        { move: [5, 5], q: 0 },
        { move: [7, 7], q: 0 },
      ] as SuggestedMove[],
    ],
  ])('the AI %s -> 503', async (_, next) => {
    const log = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
    suggested = next;
    for (const work of [service.hint('an id'), service.analyze('an id', 3)])
      await expect(work).rejects.toBeInstanceOf(ServiceUnavailableException);
    log.mockRestore();
  });
});
