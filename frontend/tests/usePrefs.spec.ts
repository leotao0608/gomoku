/**
 * Tests for the remembered settings (app/composables/usePrefs.ts), with a fake localStorage.
 * Run: npm test
 */
import { nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import { PREFS_KEY, usePrefs } from '../app/composables/usePrefs';

function fakeStorage(saved?: string) {
  const data = new Map<string, string>(saved === undefined ? [] : [[PREFS_KEY, saved]]);
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

describe('usePrefs', () => {
  it('nothing saved: numbers off, sound on', () => {
    const { prefs, load } = usePrefs(fakeStorage());
    load();
    expect(prefs).toEqual({ numbers: false, muted: false });
  });

  it('loads what was saved', () => {
    const { prefs, load } = usePrefs(fakeStorage('{"numbers":true,"muted":true}'));
    load();
    expect(prefs).toEqual({ numbers: true, muted: true });
  });

  it('broken or strange saved text: the defaults, no crash', () => {
    for (const saved of ['not json', '42', 'null', '{"numbers":"yes","muted":1}']) {
      const { prefs, load } = usePrefs(fakeStorage(saved));
      load();
      expect(prefs).toEqual({ numbers: false, muted: false });
    }
  });

  it('a change is saved at once', async () => {
    const storage = fakeStorage();
    const { prefs, load } = usePrefs(storage);
    load();
    prefs.muted = true;
    await nextTick(); // Vue runs watchers a moment later, not in the middle of our code
    expect(JSON.parse(storage.data.get(PREFS_KEY)!)).toEqual({ numbers: false, muted: true });
  });

  it('on the server (no storage): the defaults, nothing breaks', () => {
    const { prefs, load } = usePrefs(null);
    load();
    prefs.numbers = true;
    expect(prefs.numbers).toBe(true);
  });
});
