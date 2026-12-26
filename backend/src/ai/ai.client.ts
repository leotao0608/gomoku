import { Injectable } from '@nestjs/common';
import type { Move } from '../game/rules';
import type { AiMove, Opponent, Strength } from '../opponents/opponent';

/**
 * The medium and hard opponents: ask the AI service (ai_service/app.py: network + MCTS) for a move over HTTP.
 *
 * Settings (environment variables, so the code is the same on the laptop and in docker-compose):
 *   AI_URL         where the AI service is        default http://localhost:8000
 *   AI_TIMEOUT_MS  give up after this long         default 30000 (30 s: hard thinks ~4x longer than
 *                                                  medium, and waits in line when the server is busy)
 *
 * Anything that goes wrong (service down, too slow, an error answer, an answer of the wrong shape)
 * becomes an AiUnavailableError; GameService turns it into "503: the server is busy, please try again".
 */
export class AiUnavailableError extends Error {}

/** One of the AI's suggestions: q = the expected result of playing it, -1 (lost) .. +1 (won). */
export interface SuggestedMove {
  move: Move;
  q: number;
}

@Injectable()
export class AiClient implements Opponent {
  readonly url = (process.env.AI_URL ?? 'http://localhost:8000').replace(
    /\/+$/,
    '',
  );
  readonly timeoutMs = Number(process.env.AI_TIMEOUT_MS ?? 30000);

  /** Without a strength, the service uses its defaults (medium). */
  async chooseMove(moves: Move[], strength?: Strength): Promise<AiMove> {
    const body = await this.post('move', { moves, ...strength }, isAnswer);
    return {
      move: body.move,
      book: body.book,
      forced: body.forced,
      q: body.q,
      seconds: body.seconds,
      model: body.model,
    };
  }

  /**
   * The best moves for the side to move, best first: at most `count`, and only one if there is no real
   * choice (win now, the only block, or the first two moves of a game).
   */
  async suggest(
    moves: Move[],
    count: number,
    strength: Strength,
  ): Promise<SuggestedMove[]> {
    const request = { moves, count, ...strength };
    const { suggestions } = await this.post('suggest', request, isSuggestions);
    return suggestions.map(({ move, q }) => ({ move, q }));
  }

  /** One request to the AI service; `isRight` checks the shape of its answer. */
  private async post<T>(
    path: string,
    request: object,
    isRight: (answer: unknown) => answer is T,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.url}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(this.timeoutMs), // cancels the request if it takes too long
      });
    } catch (e) {
      // a timeout is a DOMException named "TimeoutError" (not always `instanceof Error`): check the name
      const name = (e as { name?: unknown } | null)?.name;
      const why =
        name === 'TimeoutError'
          ? `no answer within ${this.timeoutMs} ms`
          : String(e);
      throw new AiUnavailableError(`AI service at ${this.url}: ${why}`);
    }
    if (!response.ok) {
      throw new AiUnavailableError(
        `AI service answered HTTP ${response.status}: ${await response.text()}`,
      );
    }

    // never trust another program's answer blindly: check its shape before using it
    const body: unknown = await response.json().catch(() => null);
    if (!isRight(body)) {
      throw new AiUnavailableError(
        `AI service gave an answer of the wrong shape: ${JSON.stringify(body)}`,
      );
    }
    return body;
  }
}

interface Answer {
  move: Move;
  book: boolean;
  forced: boolean;
  q: number | null;
  seconds: number;
  model: string;
}

const isMove = (x: unknown): x is Move =>
  Array.isArray(x) && x.length === 2 && x.every((v) => Number.isInteger(v));

function isSuggestions(x: unknown): x is { suggestions: SuggestedMove[] } {
  const list = (x as { suggestions?: unknown } | null)?.suggestions;
  return (
    Array.isArray(list) &&
    list.length > 0 &&
    list.every((s: Partial<SuggestedMove> | null) => {
      return isMove(s?.move) && typeof s?.q === 'number';
    })
  );
}

function isAnswer(x: unknown): x is Answer {
  if (typeof x !== 'object' || x === null) return false;
  const a = x as Record<string, unknown>;
  return (
    isMove(a.move) &&
    typeof a.book === 'boolean' &&
    typeof a.forced === 'boolean' &&
    (a.q === null || typeof a.q === 'number') &&
    typeof a.seconds === 'number' &&
    typeof a.model === 'string'
  );
}
