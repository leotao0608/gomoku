import { reactive, watch } from 'vue';

/** The player's settings, remembered in the browser (localStorage) between visits. */
export interface Prefs {
  numbers: boolean; // move numbers on the stones
  muted: boolean; // no stone sound
}

export const PREFS_KEY = 'gomoku.prefs';
const DEFAULTS: Prefs = { numbers: false, muted: false };

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

/**
 * `storage` is null on the server (SSR): then the defaults are used and nothing is saved.
 * Call load() once in the browser (onMounted); every change after that is saved at once.
 */
export function usePrefs(storage: Storage | null) {
  const prefs = reactive<Prefs>({ ...DEFAULTS });

  function load(): void {
    try {
      const saved: unknown = JSON.parse(storage?.getItem(PREFS_KEY) ?? 'null');
      if (typeof saved !== 'object' || saved === null) return;
      const s = saved as Record<string, unknown>;
      // take only what we know, with the right type: the stored text may be old or edited by hand
      if (typeof s.numbers === 'boolean') prefs.numbers = s.numbers;
      if (typeof s.muted === 'boolean') prefs.muted = s.muted;
    } catch {
      // not JSON: keep the defaults
    }
  }

  watch(prefs, () => storage?.setItem(PREFS_KEY, JSON.stringify(prefs)));

  return { prefs, load };
}
