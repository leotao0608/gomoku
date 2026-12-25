/** One request to the backend's game API (backend/src/game/game.controller.ts), used by useGame and useReplay. */

/** Something went wrong. status: the HTTP status, or 0 if the server couldn't be reached. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function callApi<T>(
  fetcher: typeof fetch,
  method: 'GET' | 'POST',
  path: string,
  body?: object,
): Promise<T> {
  let res: Response;
  try {
    res = await fetcher(`/api/game/${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    // the backend's errors look like {statusCode, message, error}; validation errors have a list
    const m = (data as { message?: unknown } | null)?.message;
    const message = Array.isArray(m) ? m.join('; ') : typeof m === 'string' ? m : `HTTP ${res.status}`;
    throw new ApiError(res.status, message);
  }
  return data as T;
}

/** What the player reads. */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 409) return 'Wait for the AI to finish its move.';
    return e.message;
  }
  return 'Something went wrong. Please try again.';
}
