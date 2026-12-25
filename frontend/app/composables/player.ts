/**
 * Who is playing, if nobody is signed in? Each browser makes up a random id once and keeps it. A guest's
 * games are saved with it, and "My games" shows the games that have it.
 * Whoever knows the id can see those games, so it is never shown and never part of an address: it goes
 * in a header of each request (backend/src/game/player-id.ts).
 */
export const PLAYER_KEY = 'gomoku.player';
export const PLAYER_HEADER = 'X-Player-Id';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A random UUID (version 4). crypto.randomUUID() would do the same, but not on a plain http:// address. */
function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40; // the version: 4
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // the variant: always these two bits
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/** This browser's id. The first time (or if the saved one is damaged): a new one. */
export function playerId(storage: Pick<Storage, 'getItem' | 'setItem'>): string {
  const saved = storage.getItem(PLAYER_KEY);
  if (saved && UUID.test(saved)) return saved;
  const id = randomId();
  storage.setItem(PLAYER_KEY, id);
  return id;
}

/** fetch, but every request says who is playing. */
export function fetchAsPlayer(fetcher: typeof fetch, storage: Pick<Storage, 'getItem' | 'setItem'>): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set(PLAYER_HEADER, playerId(storage));
    return fetcher(input, { ...init, headers });
  };
}
