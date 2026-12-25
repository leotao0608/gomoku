/**
 * Tests for "My games" (app/composables/useMyGames.ts) and the browser's id (player.ts).
 * Run: npm test
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { fetchAsPlayer, PLAYER_HEADER, PLAYER_KEY, playerId } from '../app/composables/player';
import { resultText, useMyGames } from '../app/composables/useMyGames';
import type { GameSummary, LevelRecord } from '../app/composables/useMyGames';

class FakeStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
}

const GAME: GameSummary = {
  gameId: 'game-1',
  humanColor: 'white',
  opponent: 'hard',
  status: 'white_won',
  createdAt: '2026-12-24T14:05:00.000Z',
};

const RECORD: LevelRecord[] = [{ opponent: 'easy', won: 2, lost: 1, drawn: 0 }];

describe('the id of this browser', () => {
  let storage: FakeStorage;
  beforeEach(() => (storage = new FakeStorage()));

  it('is a random UUID, made once and then kept', () => {
    const id = playerId(storage);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(playerId(storage)).toBe(id);
    expect(playerId(new FakeStorage())).not.toBe(id); // another browser
  });

  it('is replaced if the saved one is damaged (the backend would refuse it)', () => {
    storage.setItem(PLAYER_KEY, 'oops');
    const id = playerId(storage);
    expect(id).not.toBe('oops');
    expect(storage.getItem(PLAYER_KEY)).toBe(id);
  });

  it('goes with every request, next to the other headers, but not in the address', async () => {
    let url = '';
    let sent: RequestInit = {};
    const fetcher = fetchAsPlayer(async (input, init) => {
      url = String(input);
      sent = init!;
      return new Response('{}');
    }, storage);
    await fetcher('/api/game/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const headers = new Headers(sent.headers);
    expect(headers.get(PLAYER_HEADER)).toBe(playerId(storage));
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(sent).toMatchObject({ method: 'POST', body: '{}' });
    expect(url).toBe('/api/game/create');
  });
});

describe('useMyGames', () => {
  let answer: [number, unknown] | Promise<[number, unknown]>;
  let urls: string[];
  let list: ReturnType<typeof useMyGames>;

  beforeEach(() => {
    answer = [200, [GAME]];
    urls = [];
    list = useMyGames({
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        const [status, body] = url.endsWith('/record') ? [200, RECORD] : await answer;
        return new Response(JSON.stringify(body), { status });
      },
    });
  });

  it('loads the list each time it is opened', async () => {
    expect(list.state).toMatchObject({ open: false, games: null });
    const opening = list.open(false);
    expect(list.state).toMatchObject({ open: true, loading: true });
    await opening;
    expect(list.state).toMatchObject({ open: true, loading: false, games: [GAME] });

    list.close();
    expect(list.state.open).toBe(false);
    answer = [200, []];
    await list.open(false);
    expect(list.state.games).toEqual([]);
    expect(list.state.record).toBeNull(); // a guest has none
    expect(urls).toEqual(['/api/game/mine', '/api/game/mine']);
  });

  it('shows what went wrong, and the next try can work', async () => {
    const message = 'Your games could not be loaded right now. Please try again in a moment.';
    answer = [503, { statusCode: 503, message, error: 'x' }];
    await list.open(false);
    expect(list.state).toMatchObject({ error: message, games: null, loading: false });
    answer = [200, [GAME]];
    await list.open(false);
    expect(list.state).toMatchObject({ error: null, games: [GAME] });
  });

  it('logged in: with the record', async () => {
    await list.open(true);
    expect(urls).toEqual(['/api/game/mine', '/api/game/record']);
    expect(list.state).toMatchObject({ games: [GAME], record: RECORD });
  });

  it('after a login or logout, an answer for the person before is thrown away', async () => {
    let reply!: (a: [number, unknown]) => void;
    answer = new Promise((resolve) => (reply = resolve));
    const slow = list.open(true);
    list.reset();
    expect(list.state).toMatchObject({ games: null, record: null, loading: false });
    answer = [200, []];
    await list.open(false);
    reply([200, [GAME]]);
    await slow;
    expect(list.state).toMatchObject({ games: [], record: null, loading: false });
  });

  it.each([
    ['white', 'white_won', 'Won'],
    ['black', 'white_won', 'Lost'],
    ['black', 'tie', 'Draw'],
    ['white', 'playing', 'Not finished'],
  ] as const)('you were %s, status %s -> "%s"', (humanColor, status, text) => {
    expect(resultText({ humanColor, status })).toBe(text);
  });
});
