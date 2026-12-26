<template>
  <div class="page">
    <header>
      <h1>DeepFive Gomoku</h1>
      <div class="corner">
        <!-- not beside a board: you came to play, and signing out would close the game -->
        <AccountMenu
          v-if="account.available && !state.loading && !state.game && !replay.replay"
          :username="account.username"
          :busy="account.busy"
          :error="account.form ? null : account.error"
          @open="openForm"
          @logout="logout"
        />
        <SettingsMenu v-model:numbers="prefs.numbers" v-model:muted="prefs.muted" />
      </div>
    </header>

    <AccountDialog
      :form="account.form"
      :username="account.username"
      :busy="account.busy"
      :error="account.error"
      :done="account.done"
      @close="closeForm"
      @switch="openForm"
      @login="login"
      @register="register"
      @password="changePassword"
      @delete="deleteAccount"
    />

    <main>
      <p v-if="state.loading" class="muted">Loading…</p>

      <div v-else-if="replay.replay" class="game">
        <div>
          <GameBoard
            :board="replayBoard"
            :last-move="replayLastMove"
            :winning-line="replayWinningLine"
            :human-color="replay.replay.humanColor"
            :interactive="false"
            :pending="null"
            :moves="replayMoves"
            :show-numbers="prefs.numbers"
            :suggestions="analysis?.suggestions.map((s) => s.move)"
          />
          <ReplaySlider :step="replay.step" :total="total" @go="go" />
        </div>
        <ReplayPanel
          v-model:hints="replay.hints"
          class="side"
          :replay="replay.replay"
          :step="replay.step"
          :curve="curve"
          :current="currentPoint"
          :subject="subject"
          :already-played="alreadyPlayed"
          :analysis="analysis"
          :error="replay.hintError"
          @go="go"
          @retry="retry"
          @close="closeReplay"
        />
      </div>

      <GameList
        v-else-if="!state.game && list.open"
        :games="list.games"
        :record="list.record"
        :username="account.username"
        :can-log-in="account.available && !account.username"
        :loading="list.loading"
        :busy="replay.loading || state.thinking"
        :error="list.error ?? replay.error ?? state.error"
        @replay="openReplay"
        @continue="continueGame"
        @close="hideList"
        @login="openForm('login')"
      />

      <SetupPanel
        v-else-if="!state.game"
        :busy="state.thinking"
        :error="state.error"
        @start="newGame"
        @list="showList"
      />

      <div v-else class="game">
        <div class="board-area">
          <GameBoard
            :board="board!"
            :last-move="lastMove"
            :winning-line="winningLine"
            :human-color="state.game.humanColor"
            :interactive="ready"
            :pending="state.pending"
            :moves="moves"
            :show-numbers="prefs.numbers"
            :suggestions="suggestedMoves"
            @play="play"
          />
          <ResultPopup
            v-if="resultOpen"
            :game="state.game"
            :winning-line="winningLine"
            @replay="replayGame"
            @exit="exit"
            @close="closeResult"
          />
        </div>
        <GameStatus
          class="side"
          :game="state.game"
          :thinking="state.thinking"
          :slow="state.slow"
          :last-ai="state.lastAi"
          :win-rate="humanWinRate"
          :can-undo="canUndo"
          :can-exit="canExit"
          :can-ask="ready && !state.hint"
          :hinting="state.hinting"
          :hint="state.hint"
          :error="state.error ?? replay.error"
          @exit="exit"
          @again="playAgain"
          @replay="replayGame"
          @undo="undo"
          @hint="askHint"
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
import { onMounted, ref, watch } from 'vue';
import { playStoneSound } from './composables/stoneSound';
import { fetchAsPlayer } from './composables/player';
import { useAccount } from './composables/useAccount';
import { useGame } from './composables/useGame';
import { useMyGames } from './composables/useMyGames';
import { usePrefs } from './composables/usePrefs';
import { useReplay } from './composables/useReplay';

// The page runs twice: on the server (SSR, no localStorage there) and in the browser.
const storage = import.meta.client ? window.localStorage : null;
const plainFetch: typeof fetch = (input, init) => fetch(input, init); // a wrapper: window.fetch must not be called as deps.fetch()
const fetcher = storage ? fetchAsPlayer(plainFetch, storage) : plainFetch;

const {
  state,
  ready,
  canUndo,
  canExit,
  board,
  moves,
  lastMove,
  winningLine,
  humanWinRate,
  suggestedMoves,
  resume,
  newGame,
  playAgain,
  continueGame,
  play,
  undo,
  askHint,
  leave,
  exit,
} = useGame({ fetch: fetcher, storage });

// the replay of the game that has just ended, or of one from "My games"; while it is open, nothing else is shown
const {
  state: replay,
  total,
  moves: replayMoves,
  board: replayBoard,
  lastMove: replayLastMove,
  winningLine: replayWinningLine,
  curve,
  currentPoint,
  subject,
  alreadyPlayed,
  analysis,
  open: openReplay,
  close: closeReplay,
  go,
  retry,
} = useReplay({ fetch: fetcher });

// The game has just ended: its result pops up over the board, but a moment later, so that you see the
// last stone first. Not for a game that was already over, e.g. after reloading the page.
const RESULT_DELAY_MS = 700;
const resultOpen = ref(false);
let resultTimer: ReturnType<typeof setTimeout> | undefined;
function closeResult(): void {
  clearTimeout(resultTimer);
  resultOpen.value = false;
}
watch(
  () => state.game?.status,
  (now, before) => {
    closeResult();
    if (before === 'playing' && now) resultTimer = setTimeout(() => (resultOpen.value = true), RESULT_DELAY_MS);
  },
);
function replayGame(): void {
  closeResult();
  void openReplay(state.game!.gameId);
}

// who is logged in, and the forms for it
const {
  state: account,
  load: loadAccount,
  open: openForm,
  close: closeForm,
  login,
  register,
  logout,
  changePassword,
  deleteAccount,
} = useAccount({ fetch: fetcher });

// your games; opened from the start screen
const { state: list, open: openList, close: closeList, reset: resetList } = useMyGames({ fetch: fetcher });

async function showList(): Promise<void> {
  state.error = null; // it was about the start screen
  await loadAccount(); // still logged in? Maybe the login ran out, or the password was changed elsewhere
  await openList(!!account.username);
}
function hideList(): void {
  state.error = null; // it was about a game in the list
  closeReplay();
  closeList();
}
watch(
  () => state.game?.gameId,
  () => {
    closeReplay(); // another game: an old replay error is no longer of interest
    closeList(); // "Continue": when you leave that game, you see the start screen
  },
);

// logged in or out: what is on the screen may belong to somebody else now
watch(
  () => account.username,
  (now, before) => {
    resetList();
    if (before) {
      hideList();
      leave(); // the game stays saved in the account
    } else if (list.open) void openList(true);
  },
  { flush: 'sync' }, // at once, so that showList() goes on only after this
);

const { prefs, load } = usePrefs(storage);

onMounted(() => {
  // only in the browser: the saved settings, and continue a saved game after a reload
  load();
  void loadAccount();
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
  () => state.game?.aiMove, // not state.lastAi: that one also changes when you take a move back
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
  /* three columns: empty, the title, the buttons. The outer two are equally wide, so the title is in the
     middle of the page; when the window gets narrow, the empty one gives up its room first. */
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  align-self: stretch; /* as wide as the page, not just the title */
  margin-bottom: 28px;
}
.corner {
  grid-column: 3;
  justify-self: end;
  display: flex;
  gap: 8px;
  margin-left: 8px;
}
h1 {
  grid-column: 2;
  margin: 0;
  font-size: 2rem;
  letter-spacing: -0.5px;
  white-space: nowrap;
}
@media (max-width: 480px) {
  /* a phone: the title at the left */
  header {
    grid-template-columns: 0 1fr auto;
  }
  h1 {
    font-size: clamp(1.2rem, 7vw, 1.6rem); /* on one line next to both buttons */
  }
}
main {
  display: flex;
  flex: 1;
  justify-content: center;
  width: 100%;
}
.game {
  width: 100%; /* not as wide as the texts beside the board: a longer one would push the board aside */
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 24px;
  align-items: flex-start;
  align-content: flex-start; /* the row is as high as the board, not as the window */
}
/* what is beside the board, in a frame as high as the board */
.side {
  align-self: stretch;
  box-sizing: border-box;
  padding: 14px;
  border: 1px solid #d6cdbb;
  border-radius: 8px;
  background: #faf7f0;
}
@media (max-width: 862px) {
  /* no room beside the board: the frame goes below it, and is as wide as the board */
  .game > .side {
    flex-basis: 100%;
    max-width: 547px;
  }
}
.board-area {
  position: relative; /* for the result that pops up over it */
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
