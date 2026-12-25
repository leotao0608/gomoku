import type { Move } from '../game/rules';

/**
 * Which AI the player chose:
 *   easy    MinMax depth 2 in this server (WeakOpponent)
 *   medium  the AI service (network + MCTS), 400 simulations per move
 *   hard    the same AI service, 1600 simulations per move (~4x the thinking time)
 */
export type OpponentKind = 'easy' | 'medium' | 'hard';

/** MCTS simulations per move for the opponents that use the AI service (it allows at most 1600). */
export const SIMULATIONS = { medium: 400, hard: 1600 } as const;

/** An AI's answer: the move, plus what we know about how it was found (for the frontend to show). */
export interface AiMove {
  move: Move;
  book?: boolean; // from the opening book (first moves of a game)
  forced?: boolean; // win now / the only block, no search
  q?: number | null; // strong AI: its expected result after the move, -1 (lost) .. +1 (won)
  seconds?: number; // thinking time
  model?: string; // strong AI: the name of its network, e.g. "run1"
}

/**
 * Every AI the game can play against. GameService only knows this interface, never which AI it is
 * (the same idea as the abstract Player class in search_algorithms/player.h).
 * `moves`: the whole game so far, Black first; the AI plays for the side to move.
 */
export interface Opponent {
  chooseMove(moves: Move[]): Promise<AiMove>;
}
