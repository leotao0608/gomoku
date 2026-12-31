/**
 * The rules of freestyle gomoku (see rules.md), in one place: 15x15, Black moves first, five or more in a
 * row wins, a full board is a tie. Same numbers as cnn/board.py: 0 = empty, 1 = Black, 2 = White.
 *
 * A game is stored as its list of moves; the board is rebuilt from it when needed (225 points: cheap).
 */
export const SIZE = 15;
export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

export type Stone = typeof BLACK | typeof WHITE;
export type Color = 'black' | 'white';
export type Move = [row: number, col: number];
export type Grid = number[][];

const DIRECTIONS: Move[] = [
  [0, 1], // row
  [1, 0], // column
  [1, 1], // diagonal
  [1, -1], // anti-diagonal
];

export const stoneOf = (color: Color): Stone =>
  color === 'black' ? BLACK : WHITE;
export const colorOf = (stone: Stone): Color =>
  stone === BLACK ? 'black' : 'white';
export const other = (color: Color): Color =>
  color === 'black' ? 'white' : 'black';

/** Whose turn it is after `moveCount` moves: Black moves first. */
export const colorToMove = (moveCount: number): Color =>
  moveCount % 2 === 0 ? 'black' : 'white';

export const isOnBoard = (row: number, col: number): boolean =>
  Number.isInteger(row) &&
  Number.isInteger(col) &&
  row >= 0 &&
  row < SIZE &&
  col >= 0 &&
  col < SIZE;

export function emptyGrid(): Grid {
  return Array.from({ length: SIZE }, () => Array<number>(SIZE).fill(EMPTY));
}

/** The board after `moves` (Black's first move first). Doesn't check the moves: see GameService. */
export function gridFromMoves(moves: Move[]): Grid {
  const grid = emptyGrid();
  moves.forEach(([row, col], i) => {
    grid[row][col] = i % 2 === 0 ? BLACK : WHITE;
  });
  return grid;
}

/** Does the stone at (row, col) make five or more in a row? (Like Board::check_win in board.cpp.) */
export function makesFive(grid: Grid, row: number, col: number): boolean {
  const stone = grid[row][col];
  if (stone === EMPTY) return false;
  for (const [dr, dc] of DIRECTIONS) {
    let count = 1;
    for (const sign of [1, -1]) {
      let r = row + sign * dr;
      let c = col + sign * dc;
      while (isOnBoard(r, c) && grid[r][c] === stone) {
        count++;
        r += sign * dr;
        c += sign * dc;
      }
    }
    if (count >= 5) return true;
  }
  return false;
}

export const isFull = (moveCount: number): boolean => moveCount >= SIZE * SIZE;

/** How the game stands after these moves: did the last one make five, or fill the board? */
export function statusAfter(moves: Move[]): 'playing' | 'tie' | `${Color}_won` {
  const last = moves.at(-1);
  if (last && makesFive(gridFromMoves(moves), last[0], last[1]))
    return `${colorToMove(moves.length - 1)}_won`;
  return isFull(moves.length) ? 'tie' : 'playing';
}

/** The empty points where `stone` would make five (like five_points in cnn/evaluate.py). */
export function fivePoints(grid: Grid, stone: Stone): Move[] {
  const points: Move[] = [];
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (grid[r][c] !== EMPTY) continue;
      grid[r][c] = stone; // try it...
      if (makesFive(grid, r, c)) points.push([r, c]);
      grid[r][c] = EMPTY; // ...and take it back
    }
  }
  return points;
}
