<template>
  <div class="page">
    <header>
      <h1>DeepFive Gomoku</h1>
      <div class="corner">
        <!-- not beside a board: you came to play, and signing out would close the game -->
        <AccountMenu
          v-if="account.available && !state.loading && !state.game && !replay.replay"
          :username="account.username"
          :unread="messages.unread"
          :busy="account.busy"
          :error="account.form ? null : account.error"
          @games="showList"
          @messages="showMessages"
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
    <ContactDialog
      :form="contact.form"
      :username="account.username"
      :busy="contact.busy"
      :error="contact.error"
      :sent="contact.sent"
      @close="closeContact"
      @switch="openContact"
      @send="sendContact"
    />

    <main>
      <p v-if="state.loading" class="muted">Loading…</p>

      <div v-else-if="replay.replay" class="game with-slider">
        <div>
          <div class="board-area">
            <GameBoard
              :board="replayBoard"
              :last-move="replayLastMove"
              :winning-line="replayWinningLine"
              :human-color="replay.replay.humanColor"
              :interactive="yourTurn"
              :clickable="!over"
              :pending="null"
              :moves="replayMoves"
              :show-numbers="prefs.numbers || tryout.start !== null"
              :numbers-from="tryout.start ?? 0"
              :suggestions="replaySuggestions"
              @play="tryMove"
            />
            <TurnNotice v-if="replay.notYourTurn" />
          </div>
          <ReplaySlider :step="replay.step" :total="total" :try-from="tryout.start" @go="go" />
        </div>
        <ReplayPanel
          v-model:hints="replay.hints"
          class="side"
          :replay="replay.replay"
          :step="replay.step"
          :total="total"
          :over="over"
          :your-turn="yourTurn"
          :curve="curve"
          :tried-curve="triedCurve"
          :current="currentPoint"
          :subject="subject"
          :already-played="alreadyPlayed"
          :analysis="analysis"
          :error="replay.hintError"
          :try-from="tryout.start"
          :tried="!!lastTried"
          :thinking="tryout.thinking"
          :try-hint="tryHint"
          :try-error="tryout.error"
          @go="go"
          @retry="retry"
          @quit="quitTry"
          @close="closeReplay"
        />
      </div>

      <GameList
        v-else-if="!state.game && list.open"
        class="fit"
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

      <MessageThread
        v-else-if="!state.game && messages.current"
        :key="messages.current.id"
        class="fit"
        :conversation="messages.current"
        :admin="account.admin"
        :busy="messages.busy"
        :error="messages.error"
        @reply="reply"
        @done="setDone"
        @back="openMessages"
      />

      <MessageList
        v-else-if="!state.game && messages.open"
        class="fit"
        :conversations="messages.list"
        :admin="account.admin"
        :busy="messages.busy"
        :error="messages.error"
        @show="showMessage"
        @contact="openContact('contact')"
        @close="closeMessages"
      />

      <SetupPanel
        v-else-if="!state.game"
        class="fit"
        :busy="state.thinking"
        :error="state.error"
        :show-list="account.asked && !account.username"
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
      <!-- messages are kept in the database, so a server without one can't take any -->
      <template v-if="account.available">
        <span aria-hidden="true">·</span>
        <button type="button" @click="openContact('contact')">Contact us</button>
        <span aria-hidden="true">·</span>
        <button type="button" @click="openContact('bug')">Report a bug?</button>
      </template>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { playStoneSound } from './composables/stoneSound';
import { fetchAsPlayer } from './composables/player';
import { useAccount } from './composables/useAccount';
import { useGame } from './composables/useGame';
import { bugDetails, useContact } from './composables/useContact';
import { useMessages } from './composables/useMessages';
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
  tryout,
  total,
  moves: replayMoves,
  board: replayBoard,
  lastMove: replayLastMove,
  winningLine: replayWinningLine,
  over,
  yourTurn,
  lastTried,
  curve,
  triedCurve,
  currentPoint,
  subject,
  alreadyPlayed,
  analysis,
  tryHint,
  suggestedMoves: replaySuggestions,
  open: openReplay,
  close: closeReplay,
  go,
  tryMove,
  quitTry,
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

// your games; opened from the account menu, or as a guest from the start screen
const { state: list, open: openList, close: closeList, reset: resetList } = useMyGames({ fetch: fetcher });

// the forms at the bottom of the page, and "Messages" in the account menu with the answers
const {
  state: contact,
  open: openContact,
  close: closeContact,
  send: sendContact,
} = useContact({ fetch: fetcher, details: () => bugDetails(replay.replay?.gameId ?? state.game?.gameId) });
const {
  state: messages,
  open: openMessages,
  show: showMessage,
  reply,
  setDone,
  countUnread,
  close: closeMessages,
  reset: resetMessages,
} = useMessages({ fetch: fetcher });

watch(
  () => contact.sent,
  (sent) => {
    if (sent && messages.open && !messages.current) void openMessages(); // it belongs in the list
  },
);
async function showMessages(): Promise<void> {
  hideList();
  await loadAccount(); // still logged in? See showList()
  if (account.username) await openMessages();
}
async function showList(): Promise<void> {
  state.error = null; // it was about the start screen
  closeMessages();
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
    closeMessages();
  },
);

// logged in or out: what is on the screen may belong to somebody else now
watch(
  () => account.username,
  (now, before) => {
    resetList();
    resetMessages();
    if (now) void countUnread();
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

// the stone sound: your stone (shown at once, before the server answers) and each new AI move, also tried ones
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
watch(() => tryout.placed, clack);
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
/*
  The whole page is a column: header, the main part (takes the free space), footer at the bottom. It is exactly
  as high as the window, so it never scrolls: the board shrinks until it fits (GameBoard.vue), and what can
  still be too long (a list, the texts beside the board) scrolls inside its own frame.
  dvh = 1% of the window's height, on a phone without the browser's own bars.
*/
.page {
  display: flex;
  flex-direction: column;
  align-items: center;
  height: 100dvh;
  min-height: 300px; /* in an even lower window the board would be too small to play: there the page scrolls */
  box-sizing: border-box;
  max-width: 900px;
  margin: 0 auto;
  /* in a low window the empty space shrinks first, then the board */
  padding: clamp(8px, 2.6vh, 24px) 16px clamp(6px, 1.6vh, 12px);
}
header {
  /* three columns: empty, the title, the buttons. The outer two are equally wide, so the title is in the
     middle of the page; when the window gets narrow, the empty one gives up its room first. */
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  align-self: stretch; /* as wide as the page, not just the title */
  margin-bottom: clamp(8px, 3vh, 28px);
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
  header {
    margin-bottom: 12px;
  }
  footer {
    margin-top: 10px;
    font-size: min(0.8rem, 3.6vw); /* in one line */
    white-space: nowrap;
  }
}
@media (max-height: 500px) {
  /* a phone held sideways */
  h1 {
    font-size: 1.3rem;
  }
}
main {
  /* a "container": what is inside can measure itself by this box (100cqw / 100cqh = its width / height)
     instead of by the window, so nobody has to know how high the header and the footer are */
  container: main / size;
  display: flex;
  flex: 1;
  align-items: flex-start;
  justify-content: center;
  width: 100%;
  min-height: 0;
}
/* a page without a board: as high as it needs, but never higher than the free space; then it scrolls inside */
.fit {
  position: relative; /* what is placed with "absolute" inside it scrolls with it */
  box-sizing: border-box;
  max-height: 100cqh;
  padding: 0 3px 3px; /* the frame around a focused button is not cut off */
  overflow-y: auto;
  scroll-padding-top: 44px; /* the Tab key doesn't stop at something hidden under the title */
}
/* the frame with the texts is beside the board, and as high as the board */
.game {
  --beside: 264px; /* the room the board leaves free: 240 for the frame, 24 between them */
  --slider: 0px;
  width: 100%; /* not as wide as the texts beside the board: a longer one would push the board aside */
  display: flex;
  justify-content: center;
  gap: 24px;
  align-items: flex-start;
}
.game.with-slider {
  --slider: 50px; /* ReplaySlider.vue, under the board */
}
.side {
  --pad: 14px;
  position: relative;
  align-self: stretch;
  box-sizing: border-box;
  max-height: 100cqh;
  padding: var(--pad) var(--pad) 0; /* at the bottom: GameStatus.vue and ReplayPanel.vue, under their buttons */
  border: 1px solid #d6cdbb;
  border-radius: 8px;
  background: #faf7f0;
  overflow-y: auto;
  scroll-padding-bottom: 60px; /* ... or under the buttons at the bottom */
  scrollbar-width: thin;
}
/* A window higher than wide has no room beside the board: the frame goes below it, as wide as the board.
   The same condition is in GameStatus.vue and ReplayPanel.vue. */
@container main (max-width: 830px) and (max-aspect-ratio: 21/20) {
  .game {
    --beside: 0px;
    --below: 162px; /* 150 for the frame, at least, and 12 between them */
    flex-direction: column;
    align-items: center;
    gap: 12px;
    height: 100cqh;
  }
  .game.with-slider {
    --below: 192px; /* the chart needs more room */
    justify-content: flex-start; /* the board stays where it is when the texts below get longer or shorter */
  }
  .game > .side {
    flex: 0 1 auto;
    align-self: center;
    width: 100%;
    max-width: 547px;
    min-height: 0;
    scroll-padding-bottom: 0;
    --pad: 10px;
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
  margin-top: clamp(8px, 3.4vh, 32px);
  color: #999;
  font-size: 0.8rem;
}
footer button {
  padding: 0;
  border: none;
  background: none;
  color: #777;
  font: inherit;
  cursor: pointer;
}
footer button:hover {
  color: #222;
  text-decoration: underline;
}
footer button:focus-visible {
  outline: 2px solid #2b6cb0;
  outline-offset: 2px;
}
</style>
