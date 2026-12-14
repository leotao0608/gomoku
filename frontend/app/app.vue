<template>
  <div class="page">
    <header>
      <h1>DeepFive Gomoku</h1>
      <div class="settings-corner">
        <SettingsMenu v-model:numbers="prefs.numbers" v-model:muted="prefs.muted" />
      </div>
    </header>

    <main>
      <p v-if="state.loading" class="muted">Loading…</p>

      <SetupPanel v-else-if="!state.game" :busy="state.thinking" :error="state.error" @start="newGame" />

      <div v-else class="game">
        <GameBoard
          :board="board!"
          :last-move="lastMove"
          :winning-line="winningLine"
          :human-color="state.game.humanColor"
          :interactive="myTurn && !state.thinking"
          :pending="state.pending"
          :moves="moves"
          :show-numbers="prefs.numbers"
          @play="play"
        />
        <GameStatus
          :game="state.game"
          :thinking="state.thinking"
          :slow="state.slow"
          :last-ai="state.lastAi"
          :win-rate="humanWinRate"
          :error="state.error"
          @leave="leave"
          @again="playAgain"
        />
      </div>
    </main>

    <footer>
      <span>DeepFive Gomoku</span>
      <span aria-hidden="true">·</span>
      <!-- rel="noopener noreferrer": the new tab can't reach back into this page, and isn't told where it came from -->
      <a href="https://github.com/leotao0608" target="_blank" rel="noopener noreferrer">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <!-- the GitHub mark (Octicons "mark-github", MIT license) -->
          <path
            fill="currentColor"
            d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"
          />
        </svg>
        GitHub
      </a>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { playStoneSound } from './composables/stoneSound';
import { useGame } from './composables/useGame';
import { usePrefs } from './composables/usePrefs';

// The page runs twice: on the server (SSR, no localStorage there) and in the browser.
const { state, myTurn, board, moves, lastMove, winningLine, humanWinRate, resume, newGame, playAgain, play, leave } =
  useGame({
    fetch: (input, init) => fetch(input, init), // a wrapper: window.fetch must not be called as deps.fetch()
    storage: import.meta.client ? window.localStorage : null,
  });

const { prefs, load } = usePrefs(import.meta.client ? window.localStorage : null);

onMounted(() => {
  // only in the browser: the saved settings, and continue a saved game after a reload
  load();
  void resume();
});

// the stone sound: your stone (shown at once, before the server answers) and each new AI move
function clack(): void {
  if (!prefs.muted) playStoneSound();
}
watch(
  () => state.pending,
  (p) => p && clack(),
);
watch(
  () => state.lastAi,
  (ai) => ai && clack(),
);
</script>

<style>
body {
  margin: 0;
  font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  background: #f4f1ea;
  color: #222;
}
</style>

<style scoped>
/* the whole page is a column: header, the main part (takes the free space), footer at the bottom */
.page {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-height: 100vh;
  box-sizing: border-box;
  max-width: 900px;
  margin: 0 auto;
  padding: 24px 16px 12px;
}
header {
  position: relative; /* the settings button sits in its top right corner */
  align-self: stretch; /* as wide as the page, not just the title: so "right" is the page's right */
  padding: 0 44px; /* room for the 36 px settings button, on both sides so the title stays centered */
  margin-bottom: 28px;
  text-align: center;
}
.settings-corner {
  position: absolute;
  top: 50%;
  right: 0;
  transform: translateY(-50%); /* vertically centered on the title */
  /* transform puts the menu on its own layer: lift that layer above the cards and the board, which
     come later on the page and would otherwise be drawn over the open panel */
  z-index: 30;
}
h1 {
  margin: 0;
  font-size: 2rem;
  letter-spacing: -0.5px;
}
@media (max-width: 480px) {
  h1 {
    font-size: 1.6rem; /* "DeepFive Gomoku" on one line next to the settings button */
  }
}
main {
  display: flex;
  flex: 1;
  justify-content: center;
  width: 100%;
}
.game {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 24px;
  align-items: flex-start;
}
.muted {
  color: #777;
}
footer {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 32px;
  color: #999;
  font-size: 0.8rem;
}
footer a {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #777;
  text-decoration: none;
}
footer a:hover {
  color: #222;
  text-decoration: underline;
}
footer a:focus-visible {
  outline: 2px solid #2b6cb0;
  outline-offset: 2px;
}
</style>
