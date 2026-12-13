import { Injectable } from '@nestjs/common';
import {
  colorToMove,
  fivePoints,
  gridFromMoves,
  isOnBoard,
  SIZE,
  stoneOf,
  other,
  WHITE,
} from '../game/rules';
import type { Move } from '../game/rules';
import { AIBestMove } from './minmax';
import type { AiMove, Opponent } from './opponent';

/**
 * Depth 2 = its move + the opponent's best reply. Measured on 5 test positions (2026-12-13):
 * depth 2 took 8-36 ms, depth 3 (the old setting) 150-1,400 ms, and both chose the same move in the
 * quiet positions. The search runs on the server's only JavaScript thread, so for 1.4 s NOBODY else
 * gets an answer: depth 2 keeps the server responsive. (Raise it here if the weak AI is too weak.)
 */
const DEPTH = 2;
const TIME_LIMIT_MS = 3000; // safety net: the server can't answer other requests while this runs

/**
 * The weak opponent: the old TypeScript MinMax (minmax.ts, unchanged), runs inside the backend.
 * Before searching it plays the moves that need no search, like the strong AI does (cnn/mcts_nn.py's
 * forced_move): make five if it can, else block the opponent's five point.
 */
@Injectable()
export class WeakOpponent implements Opponent {
  chooseMove(moves: Move[]): Promise<AiMove> {
    const start = Date.now();
    const center = Math.floor(SIZE / 2);

    // opening book, the same as cnn/play.py's BookPlayer: the center, then the diagonal neighbour of the
    // first stone closest to the center
    if (moves.length === 0)
      return Promise.resolve({
        move: [center, center],
        book: true,
        seconds: 0,
      });
    if (moves.length === 1) {
      const [r, c] = moves[0];
      const options: Move[] = [
        [r - 1, c - 1],
        [r - 1, c + 1],
        [r + 1, c - 1],
        [r + 1, c + 1],
      ];
      const best = options
        .filter(([rr, cc]) => isOnBoard(rr, cc))
        .sort((a, b) => dist2(a, center) - dist2(b, center))[0];
      return Promise.resolve({ move: best, book: true, seconds: 0 });
    }

    // forced: make five, else block the opponent's five point
    const grid = gridFromMoves(moves);
    const me = colorToMove(moves.length);
    const forced =
      fivePoints(grid, stoneOf(me))[0] ??
      fivePoints(grid, stoneOf(other(me)))[0];
    if (forced)
      return Promise.resolve({
        move: forced,
        forced: true,
        seconds: (Date.now() - start) / 1000,
      });

    // minmax.ts's encoding: 1 = Black, -1 = White
    const board = grid.map((row) => row.map((v) => (v === WHITE ? -1 : v)));
    const move = AIBestMove(
      board,
      me === 'black' ? 1 : -1,
      DEPTH,
      TIME_LIMIT_MS,
    );
    if (!isOnBoard(move[0], move[1])) {
      return Promise.reject(
        new Error(`MinMax found no move (${String(move)})`),
      );
    }
    return Promise.resolve({ move, seconds: (Date.now() - start) / 1000 });
  }
}

const dist2 = ([r, c]: Move, center: number): number =>
  (r - center) ** 2 + (c - center) ** 2;
