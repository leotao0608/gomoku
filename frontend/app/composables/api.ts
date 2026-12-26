/** Requests to the backend, and what the player reads when one fails. */

/** Something went wrong. status: the HTTP status, or 0 if the server couldn't be reached. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Method = 'GET' | 'POST';

/** The game API: backend/src/game/game.controller.ts */
export function callApi<T>(fetcher: typeof fetch, method: Method, path: string, body?: object): Promise<T> {
  return call<T>(fetcher, method, `/api/game/${path}`, body);
}

/** Accounts: backend/src/auth/auth.controller.ts */
export function callAuth<T>(fetcher: typeof fetch, method: Method, path: string, body?: object): Promise<T> {
  return call<T>(fetcher, method, `/api/auth/${path}`, body);
}

/** Messages to the site's owner: backend/src/messages/messages.controller.ts. path: '' or e.g. '/unread' */
export function callMessages<T>(fetcher: typeof fetch, method: Method, path: string, body?: object): Promise<T> {
  return call<T>(fetcher, method, `/api/messages${path}`, body);
}

async function call<T>(fetcher: typeof fetch, method: Method, url: string, body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetcher(url, {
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
export function plainErrorText(e: unknown): string {
  return e instanceof ApiError ? e.message : 'Something went wrong. Please try again.';
}

/** The same for the game API, where 409 always means one thing. */
export function errorText(e: unknown): string {
  return e instanceof ApiError && e.status === 409 ? 'Wait for the AI to finish its move.' : plainErrorText(e);
}
