import {
  BLACK,
  colorToMove,
  EMPTY,
  fivePoints,
  gridFromMoves,
  isFull,
  isOnBoard,
  makesFive,
  SIZE,
  WHITE,
} from './rules';
import type { Move } from './rules';

/** Black plays `black`, White plays far away in the top row, alternating. */
function withBlack(black: Move[]): Move[] {
  const moves: Move[] = [];
  black.forEach((m, i) => moves.push(m, [0, i * 2]));
  return moves.slice(0, -1); // end with Black's last move
}

describe('rules', () => {
  it('Black moves first, then turns alternate', () => {
    expect(colorToMove(0)).toBe('black');
    expect(colorToMove(1)).toBe('white');
    expect(colorToMove(2)).toBe('black');
  });

  it('rebuilds the board from the moves', () => {
    const grid = gridFromMoves([
      [7, 7],
      [7, 8],
    ]);
    expect(grid[7][7]).toBe(BLACK);
    expect(grid[7][8]).toBe(WHITE);
    expect(grid[0][0]).toBe(EMPTY);
    expect(grid).toHaveLength(SIZE);
  });

  it.each([
    [
      'row',
      [
        [7, 3],
        [7, 4],
        [7, 5],
        [7, 6],
        [7, 7],
      ],
    ],
    [
      'column',
      [
        [3, 7],
        [4, 7],
        [5, 7],
        [6, 7],
        [7, 7],
      ],
    ],
    [
      'diagonal',
      [
        [3, 3],
        [4, 4],
        [5, 5],
        [6, 6],
        [7, 7],
      ],
    ],
    [
      'anti-diagonal',
      [
        [3, 11],
        [4, 10],
        [5, 9],
        [6, 8],
        [7, 7],
      ],
    ],
    [
      'edge of the board',
      [
        [14, 10],
        [14, 11],
        [14, 12],
        [14, 13],
        [14, 14],
      ],
    ],
  ] as [string, Move[]][])('five in a %s wins', (_, black) => {
    const grid = gridFromMoves(withBlack(black));
    const [r, c] = black[4];
    expect(makesFive(grid, r, c)).toBe(true);
  });

  it('the move in the MIDDLE of a five also counts', () => {
    const grid = gridFromMoves(
      withBlack([
        [7, 3],
        [7, 4],
        [7, 6],
        [7, 7],
        [7, 5],
      ]),
    );
    expect(makesFive(grid, 7, 5)).toBe(true);
  });

  it('six in a row also wins (freestyle)', () => {
    const grid = gridFromMoves(
      withBlack([
        [7, 2],
        [7, 3],
        [7, 4],
        [7, 6],
        [7, 7],
        [7, 5],
      ]),
    );
    expect(makesFive(grid, 7, 5)).toBe(true);
  });

  it('four in a row, or four with a gap, does not win', () => {
    expect(
      makesFive(
        gridFromMoves(
          withBlack([
            [7, 3],
            [7, 4],
            [7, 5],
            [7, 6],
          ]),
        ),
        7,
        6,
      ),
    ).toBe(false);
    expect(
      makesFive(
        gridFromMoves(
          withBlack([
            [7, 3],
            [7, 4],
            [7, 6],
            [7, 7],
            [7, 8],
          ]),
        ),
        7,
        8,
      ),
    ).toBe(false);
  });

  it('only the same colour counts', () => {
    const moves: Move[] = [
      [7, 3],
      [7, 4],
      [7, 5],
      [7, 6],
      [7, 7],
    ]; // alternating colours on one row
    expect(makesFive(gridFromMoves(moves), 7, 7)).toBe(false);
  });

  it('finds five points: both ends of an open four, the gap of a broken four, none for a three', () => {
    const openFour = gridFromMoves(
      withBlack([
        [7, 3],
        [7, 4],
        [7, 5],
        [7, 6],
      ]),
    );
    expect(fivePoints(openFour, BLACK)).toEqual([
      [7, 2],
      [7, 7],
    ]);
    expect(fivePoints(openFour, WHITE)).toEqual([]);
    expect(
      fivePoints(
        gridFromMoves(
          withBlack([
            [7, 3],
            [7, 4],
            [7, 6],
            [7, 7],
          ]),
        ),
        BLACK,
      ),
    ).toEqual([[7, 5]]);
    expect(
      fivePoints(
        gridFromMoves(
          withBlack([
            [7, 3],
            [7, 4],
            [7, 5],
          ]),
        ),
        BLACK,
      ),
    ).toEqual([]);
    expect(openFour[7][2]).toBe(EMPTY); // trying a point doesn't change the board
  });

  it('knows the board edge and a full board', () => {
    expect(isOnBoard(0, 14)).toBe(true);
    expect(isOnBoard(15, 0)).toBe(false);
    expect(isOnBoard(-1, 3)).toBe(false);
    expect(isOnBoard(1.5, 3)).toBe(false);
    expect(isFull(SIZE * SIZE - 1)).toBe(false);
    expect(isFull(SIZE * SIZE)).toBe(true);
  });
});
