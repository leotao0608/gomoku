import type { Move } from '../game/rules';
import { WeakOpponent } from './weak.opponent';

// Black has four on row 7 (columns 3-6); White's stones are far away
const BLACK_FOUR: Move[] = [
  [7, 3],
  [0, 0],
  [7, 4],
  [0, 2],
  [7, 5],
  [0, 4],
  [7, 6],
];

describe('WeakOpponent (the old TypeScript MinMax)', () => {
  const weak = new WeakOpponent();

  it('starts at the center (opening book)', async () => {
    expect(await weak.chooseMove([])).toMatchObject({
      move: [7, 7],
      book: true,
    });
  });

  it('answers the first stone with a diagonal neighbour (opening book)', async () => {
    const { move, book } = await weak.chooseMove([[7, 7]]);
    expect(book).toBe(true);
    expect([
      [6, 6],
      [6, 8],
      [8, 6],
      [8, 8],
    ]).toContainEqual(move);
  });

  it('a first stone in the corner gets the only diagonal neighbour on the board', async () => {
    expect((await weak.chooseMove([[0, 0]])).move).toEqual([1, 1]);
  });

  it('makes five when it can (forced, no search)', async () => {
    const ai = await weak.chooseMove([...BLACK_FOUR, [14, 14]]); // Black to move
    expect(ai.forced).toBe(true);
    expect([
      [7, 2],
      [7, 7],
    ]).toContainEqual(ai.move);
  });

  it('blocks the only five point (forced, no search)', async () => {
    const moves: Move[] = [
      [7, 3],
      [7, 2],
      [7, 4],
      [0, 0],
      [7, 5],
      [0, 2],
      [7, 6],
    ]; // White to move
    expect(await weak.chooseMove(moves)).toMatchObject({
      move: [7, 7],
      forced: true,
    });
  });

  it('wins instead of blocking when both sides have a five point', async () => {
    // White (to move) has four on row 0, Black has four on row 7
    const moves: Move[] = [
      [7, 3],
      [0, 3],
      [7, 4],
      [0, 4],
      [7, 5],
      [0, 5],
      [7, 6],
      [0, 6],
      [14, 14],
    ];
    expect([
      [0, 2],
      [0, 7],
    ]).toContainEqual((await weak.chooseMove(moves)).move);
  });

  it.each([
    [
      'White',
      [
        [7, 7],
        [6, 8],
        [8, 8],
        [6, 6],
        [8, 7],
      ],
    ],
    [
      'Black',
      [
        [7, 7],
        [6, 8],
        [8, 8],
        [6, 6],
        [8, 7],
        [9, 6],
      ],
    ],
    [
      'a crowded board',
      [
        [7, 7],
        [7, 8],
        [8, 8],
        [6, 6],
        [8, 7],
        [8, 9],
        [6, 8],
        [9, 9],
        [5, 9],
        [10, 10],
        [4, 4],
      ],
    ],
  ] as [string, Move[]][])(
    'searches a legal move for %s, well within the time limit',
    async (_, moves) => {
      const ai = await weak.chooseMove(moves);
      expect(moves).not.toContainEqual(ai.move);
      expect(ai.seconds).toBeLessThan(2);
    },
  );
});
