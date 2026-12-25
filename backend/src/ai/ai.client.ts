import { Injectable } from '@nestjs/common';
import type { Move } from '../game/rules';
import type { AiMove, Opponent } from '../opponents/opponent';

/**
 * The medium and hard opponents: ask the AI service (ai_service/app.py: network + MCTS) for a move over HTTP.
 *
 * Settings (environment variables, so the code is the same on the laptop and in docker-compose):
 *   AI_URL         where the AI service is        default http://localhost:8000
 *   AI_TIMEOUT_MS  give up after this long         default 30000 (30 s: hard thinks ~4x longer than
 *                                                  medium, and waits in line when the server is busy)
 *
 * Anything that goes wrong (service down, too slow, an error answer, an answer of the wrong shape)
 * becomes an AiUnavailableError; GameService turns it into "503: the AI is unavailable, try again".
 */
export class AiUnavailableError extends Error {}

@Injectable()
export class AiClient implements Opponent {
  readonly url = (process.env.AI_URL ?? 'http://localhost:8000').replace(
    /\/+$/,
    '',
  );
  readonly timeoutMs = Number(process.env.AI_TIMEOUT_MS ?? 30000);

  async chooseMove(moves: Move[], simulations?: number): Promise<AiMove> {
    let response: Response;
    try {
      response = await fetch(`${this.url}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          simulations === undefined ? { moves } : { moves, simulations },
        ),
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
    if (!isAnswer(body)) {
      throw new AiUnavailableError(
        `AI service gave an answer of the wrong shape: ${JSON.stringify(body)}`,
      );
    }
    return {
      move: body.move,
      book: body.book,
      forced: body.forced,
      q: body.q,
      seconds: body.seconds,
      model: body.model,
    };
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

function isAnswer(x: unknown): x is Answer {
  if (typeof x !== 'object' || x === null) return false;
  const a = x as Record<string, unknown>;
  return (
    Array.isArray(a.move) &&
    a.move.length === 2 &&
    a.move.every((v) => Number.isInteger(v)) &&
    typeof a.book === 'boolean' &&
    typeof a.forced === 'boolean' &&
    (a.q === null || typeof a.q === 'number') &&
    typeof a.seconds === 'number' &&
    typeof a.model === 'string'
  );
}
