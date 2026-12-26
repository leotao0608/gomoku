<template>
  <!--
    "My games": your record (only with an account), then one row per game. A finished game opens its
    replay, an unfinished one goes on.
  -->
  <section class="list">
    <div class="top">
      <h2>My games</h2>
      <button type="button" class="back" @click="emit('close')">Back</button>
    </div>

    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="loading && !games" class="muted">Loading…</p>
    <RecordTable v-if="record" :record="record" />
    <p v-if="games && games.length === 0" class="muted">
      No games yet. The games you play {{ username ? 'while signed in' : 'in this browser' }} will show up here.
    </p>

    <template v-else-if="games">
      <ul>
        <li v-for="g in games" :key="g.gameId">
          <button type="button" class="row" :disabled="busy" @click="choose(g)">
            <span class="stone" :class="g.humanColor" aria-hidden="true" />
            <span class="text">
              <span class="result" :class="resultClass(g)">{{ resultText(g) }}</span>
              <span class="muted small">
                <span class="sr-only">You played {{ g.humanColor }}.</span>
                {{ LEVEL[g.opponent] }} · {{ timeText(g.createdAt) }}
              </span>
            </span>
            <span class="action">{{ g.status === 'playing' ? 'Continue' : 'Replay' }}</span>
          </button>
        </li>
      </ul>
      <p class="muted small">
        Only games played {{ username ? `as ${username}` : 'as a guest in this browser' }}, up to the newest 50.
      </p>
    </template>
    <p v-if="canLogIn" class="muted small">
      <button type="button" class="link" @click="emit('login')">Sign in</button> to see your games on every device.
    </p>
  </section>
</template>

<script setup lang="ts">
import { timeText } from '../composables/timeText';
import { LEVEL, resultText } from '../composables/useMyGames';
import type { GameSummary, LevelRecord } from '../composables/useMyGames';

defineProps<{
  games: GameSummary[] | null; // null: not loaded yet
  record: LevelRecord[] | null; // null: a guest
  username: string | null; // null: a guest
  canLogIn: boolean; // a guest, on a server with accounts
  loading: boolean;
  busy: boolean; // a game is being opened
  error: string | null;
}>();
const emit = defineEmits<{ replay: [gameId: string]; continue: [gameId: string]; close: []; login: [] }>();

function choose({ status, gameId }: GameSummary): void {
  if (status === 'playing') emit('continue', gameId);
  else emit('replay', gameId);
}

function resultClass({ status, humanColor }: GameSummary): string {
  if (status === 'playing' || status === 'tie') return '';
  return status === `${humanColor}_won` ? 'won' : 'lost';
}
</script>

<style scoped>
.list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 520px; /* as wide as the start screen */
}
.top {
  position: sticky; /* the title and "Back" stay when the rest scrolls */
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 4px;
  background: #f4f1ea; /* the page's color: what scrolls under it is hidden */
}
h2 {
  margin: 0;
  font-size: 1.25rem;
}
p {
  margin: 0;
}
ul {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
button {
  border: 1px solid #2b2b2b;
  border-radius: 6px;
  background: #fff;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.back {
  padding: 6px 14px;
  font-size: 0.85rem;
}
.link {
  padding: 0;
  border: none;
  background: none;
  text-decoration: underline;
}
.row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 14px;
  border: 2px solid #ddd6c8;
  border-radius: 12px;
  text-align: left;
}
.row:hover:not(:disabled) {
  border-color: #b9b0a0;
}
button:focus-visible {
  outline: 3px solid #2b6cb0;
  outline-offset: 2px;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}
.result {
  font-weight: 700;
}
.result.won {
  color: #1a7f37;
}
.result.lost {
  color: #b00020;
}
.action {
  font-size: 0.9rem;
  text-decoration: underline;
}
.stone {
  flex: none;
  width: 22px;
  height: 22px;
  box-sizing: border-box;
  border-radius: 50%;
  box-shadow: 0 2px 3px rgb(0 0 0 / 0.3);
}
.stone.black {
  background: radial-gradient(circle at 35% 30%, #666, #111 60%);
}
.stone.white {
  background: radial-gradient(circle at 35% 30%, #fff, #d8d4cc 70%);
  border: 1px solid #bbb;
}
.muted {
  color: #666;
}
.small {
  font-size: 0.85rem;
}
.error {
  color: #b00020;
}
/* hidden from the eye, but still there for screen readers */
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
