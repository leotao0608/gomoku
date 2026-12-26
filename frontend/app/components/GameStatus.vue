<template>
  <aside class="status">
    <div class="top">
      <p class="who">
        You: <b>{{ game.humanColor }}</b> · AI: <b>{{ game.aiColor }}</b> ({{ game.opponent }})
      </p>
      <p class="headline" :class="outcome(game)" role="status">
        {{ headline }}<span v-if="slow && game.status === 'playing'" class="dots" aria-hidden="true"
          ><span>.</span><span>.</span><span>.</span></span
        >
      </p>
    </div>

    <p v-if="lastAi" class="muted line">
      <span v-if="aiMoveNumber">Move {{ aiMoveNumber }}:</span> AI played <b>{{ pointName(lastAi.move) }}</b>
      <template v-if="lastAi.seconds">
        · {{ lastAi.seconds.toFixed(2) }} s
        <InfoTip label="About the AI's time">
          How long the AI thought about this move on the server. Waiting in line and the trip over the internet
          are not included.
        </InfoTip>
      </template>
    </p>

    <!-- help from the AI, only when you ask for it: the win rate, and its best moves for you -->
    <div class="help">
      <div class="part rate">
        <button type="button" :disabled="game.opponent === 'easy'" @click="showWinRate = !showWinRate">
          {{ showWinRate ? 'Hide win rate' : 'Show win rate' }}
        </button>
        <p v-if="game.opponent === 'easy'" class="muted small">The AI in easy mode doesn't estimate the win rate.</p>
        <template v-else-if="showWinRate">
          <template v-if="winRate !== null">
            <p class="small line">
              Your win rate: <b>{{ Math.round(winRate * 100) }}%</b>
              <InfoTip label="About the win rate">
                <span class="para">
                  Winning rate AI estimates: -1 to 1
                </span>
                <span>Your winning rate = (1 − AI winning rate) / 2</span>
              </InfoTip>
            </p>
            <div class="bar" :aria-label="`your win rate ${Math.round(winRate * 100)} percent`">
              <div class="you" :style="{ width: `${winRate * 100}%` }" />
            </div>
          </template>
          <p v-else class="muted small">No estimate yet: the AI gives one after its first move.</p>
        </template>
      </div>

      <!-- the suggestions are gone after your move -->
      <div v-if="game.status === 'playing'" class="part">
        <div class="with-tip">
          <button type="button" :disabled="!canAsk" @click="emit('hint')">Show AI suggestions</button>
          <span class="tip">
            <InfoTip label="About the AI's suggestions">
              <span class="para">The AI searches this position for you and marks its three best moves on the board.</span>
              <span class="para">The win rate is your chance if you play that move, as the AI sees it.</span>
            </InfoTip>
          </span>
        </div>
        <div role="status">
          <p v-if="hinting" class="muted small">The AI is looking for good moves…</p>
          <SuggestionList v-else-if="hint" :suggestions="hint.suggestions" />
        </div>
      </div>
    </div>

    <p v-if="error" class="error" role="alert">{{ error }}</p>

    <!-- game over: the result stays in the headline above, the board keeps the winning five visible -->
    <div v-if="game.status !== 'playing'" class="end">
      <p class="muted">Game over after {{ game.moves.length }} moves.</p>
      <div class="buttons">
        <button type="button" class="new" :disabled="thinking" @click="emit('again')">Play again</button>
        <button type="button" :disabled="thinking" @click="emit('exit')">Exit Game</button>
        <button type="button" :disabled="thinking" @click="emit('replay')">Replay</button>
      </div>
    </div>
    <div v-else class="buttons">
      <button type="button" :disabled="!canUndo" title="Take back your last move and the AI's answer" @click="emit('undo')">
        Undo
      </button>
      <button type="button" class="new" :disabled="!canExit" @click="question?.open()">Exit Game</button>
    </div>
    <ExitDialog ref="question" @yes="emit('exit')" />
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { outcome, outcomeText, pointName } from '../composables/useGame';
import type { AiMove, GameView, Hint } from '../composables/useGame';

const props = defineProps<{
  game: GameView;
  thinking: boolean;
  slow: boolean; // thinking for a noticeable time (shows the animated dots)
  lastAi: AiMove | null;
  winRate: number | null; // yours, 0..1
  canAsk: boolean; // may you ask for suggestions now?
  canUndo: boolean; // is there a move of yours to take back now?
  canExit: boolean; // not while waiting for the server
  hinting: boolean; // waiting for the suggestions
  hint: Hint | null; // the suggestions, until you play
  error: string | null;
}>();
// again: a new game with the same opponent and colors
const emit = defineEmits<{ exit: []; again: []; replay: []; hint: []; undo: [] }>();

const showWinRate = ref(false);
const question = ref<{ open: () => void } | null>(null); // exiting deletes an unfinished game, so ask first

/** The AI's last move as a move number (1 = Black's first move); 0 if it isn't on the board. */
const aiMoveNumber = computed(() => {
  const m = props.lastAi?.move;
  if (!m) return 0;
  return props.game.moves.findIndex(([r, c]) => r === m[0] && c === m[1]) + 1;
});

const headline = computed(() => {
  const g = props.game;
  if (g.status !== 'playing') return outcomeText(g);
  if (props.thinking || g.toMove !== g.humanColor) return 'AI is thinking';
  return 'Your turn.';
});
</script>

<style scoped>
.status {
  flex: 1 1 240px;
  max-width: 320px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
p {
  margin: 0;
}
.top {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.headline {
  font-size: 1.25rem;
  font-weight: 600;
}
.headline.won {
  color: #1a7f37;
}
.headline.lost {
  color: #b00020;
}
.muted {
  color: #666;
}
.small {
  font-size: 0.85rem;
}
/* a line with an (i) in it: keep the icon on the text's middle */
.line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
/* "AI is thinking..." : three dots that light up one after another */
.dots span {
  animation: blink 1.2s infinite;
}
.dots span:nth-child(2) {
  animation-delay: 0.2s;
}
.dots span:nth-child(3) {
  animation-delay: 0.4s;
}
@keyframes blink {
  0%,
  60%,
  100% {
    opacity: 0.2;
  }
  30% {
    opacity: 1;
  }
}
/* people who asked their system for less motion get still dots */
@media (prefers-reduced-motion: reduce) {
  .dots span {
    animation: none;
  }
}
.end {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
/* The buttons at the bottom are always visible: if the texts are higher than the frame (a small window),
   they scroll under them. --pad: as much room as at the frame's other sides (app.vue). */
.status > .end,
.status > .buttons {
  position: sticky;
  bottom: 0;
  z-index: 1;
  padding-bottom: var(--pad, 0px);
  background: #faf7f0;
}
.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.help {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px;
  border-radius: 8px;
  background: #fff;
  border: 1px solid #ddd;
}
.rate {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.help button {
  width: 100%;
}
.help [role='status'] > * {
  margin-top: 10px;
}
/* the (i) lies on the button's right end; it is not a part of the button, so a click on it only opens the text */
.with-tip {
  position: relative;
}
.tip {
  position: absolute;
  inset: 0 9px 0 auto;
  display: flex;
  align-items: center;
}
.bar {
  height: 10px;
  border-radius: 5px;
  background: #d9d4c7;
  overflow: hidden;
}
.bar .you {
  height: 100%;
  background: #2b6cb0;
  transition: width 0.3s;
}
/* The frame is below the board (the same condition as in app.vue), where the height is short: "Undo" and
   "Exit Game" are at the top right, and the two kinds of help are beside each other. */
@container main (max-width: 830px) and (max-aspect-ratio: 21/20) {
  .status {
    gap: 8px;
  }
  .top {
    flex-direction: column-reverse;
    gap: 0;
  }
  .top:has(~ .buttons) {
    padding-right: 136px; /* the two buttons */
  }
  .status > .buttons {
    position: absolute;
    inset: var(--pad) var(--pad) auto auto;
    flex-wrap: nowrap;
    gap: 6px;
    padding: 0;
  }
  .status > .buttons button {
    padding: 7px 8px;
    font-size: 0.8rem;
    white-space: nowrap;
  }
  .headline {
    font-size: min(1.25rem, 5.4cqw);
  }
  .who {
    font-size: 0.75rem;
  }
  .line {
    font-size: 0.85rem;
  }
  .help {
    flex-direction: row;
    padding: 8px;
  }
  .help:last-of-type,
  .error {
    margin-bottom: var(--pad);
  }
  .part {
    flex: 1 1 0;
    min-width: 0;
  }
  .part:last-child {
    flex-grow: 1.15; /* its button has the longer text */
  }
  .help button:not(.icon) {
    padding: 6px 4px;
    font-size: min(0.8rem, 3.4cqw);
    white-space: nowrap;
  }
  .help .with-tip > button {
    padding-right: 24px; /* the (i) */
  }
  .tip {
    right: 5px;
  }
  .rate {
    gap: 8px;
  }
  .end {
    gap: 6px;
  }
}
button {
  align-self: flex-start;
  padding: 6px 14px;
  border: 1px solid #2b2b2b;
  border-radius: 6px;
  background: #fff;
  cursor: pointer;
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
.end button {
  flex: 1 1 auto; /* the three of them fill one row */
  padding: 6px 8px;
}
button.new {
  background: #2b2b2b;
  color: #fff;
}
.error {
  color: #b00020;
}
</style>
