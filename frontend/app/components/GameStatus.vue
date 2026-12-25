<template>
  <aside class="status">
    <p class="who">
      You: <b>{{ game.humanColor }}</b> · AI: <b>{{ game.aiColor }}</b> ({{ game.opponent }})
    </p>

    <p class="headline" :class="resultClass" role="status">
      {{ headline }}<span v-if="slow && game.status === 'playing'" class="dots" aria-hidden="true"
        ><span>.</span><span>.</span><span>.</span></span
      >
    </p>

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

    <!-- the win rate: hidden until you ask for it -->
    <div class="winrate">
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

    <!-- the AI's best moves for you: only when you ask, and gone after your move -->
    <div v-if="game.status === 'playing'" class="hint">
      <div class="line">
        <button type="button" :disabled="!canAsk" @click="emit('hint')">Show AI suggestions</button>
        <InfoTip label="About the AI's suggestions">
          <span class="para">The AI searches this position for you and marks its three best moves on the board.</span>
          <span class="para">The win rate is your chance if you play that move, as the AI sees it.</span>
        </InfoTip>
      </div>
      <div role="status">
        <p v-if="hinting" class="muted small">The AI is looking for good moves…</p>
        <SuggestionList v-else-if="hint" :suggestions="hint.suggestions" />
      </div>
    </div>

    <p v-if="error" class="error" role="alert">{{ error }}</p>

    <!-- game over: the result stays in the headline above, the board keeps the winning five visible -->
    <div v-if="game.status !== 'playing'" class="end">
      <p class="muted">Game over after {{ game.moves.length }} moves.</p>
      <div class="buttons">
        <button type="button" class="new" :disabled="thinking" @click="emit('again', false)">Play again</button>
        <button type="button" :disabled="thinking" @click="emit('again', true)">Switch colors</button>
        <button type="button" :disabled="thinking" @click="emit('leave')">New game</button>
        <button type="button" :disabled="thinking" @click="emit('replay')">Replay</button>
      </div>
    </div>
    <div v-else class="buttons">
      <button type="button" :disabled="!canUndo" title="Take back your last move and the AI's answer" @click="emit('undo')">
        Undo
      </button>
      <button type="button" class="new" :disabled="thinking || hinting" @click="emit('leave')">New game</button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { pointName } from '../composables/useGame';
import type { AiMove, GameView, Hint } from '../composables/useGame';

const props = defineProps<{
  game: GameView;
  thinking: boolean;
  slow: boolean; // thinking for a noticeable time (shows the animated dots)
  lastAi: AiMove | null;
  winRate: number | null; // yours, 0..1
  canAsk: boolean; // may you ask for suggestions now?
  canUndo: boolean; // is there a move of yours to take back now?
  hinting: boolean; // waiting for the suggestions
  hint: Hint | null; // the suggestions, until you play
  error: string | null;
}>();
// again: a new game with the same opponent; swap = with the other color
const emit = defineEmits<{ leave: []; again: [swap: boolean]; replay: []; hint: []; undo: [] }>();

const showWinRate = ref(false);

/** The AI's last move as a move number (1 = Black's first move); 0 if it isn't on the board. */
const aiMoveNumber = computed(() => {
  const m = props.lastAi?.move;
  if (!m) return 0;
  return props.game.moves.findIndex(([r, c]) => r === m[0] && c === m[1]) + 1;
});

const headline = computed(() => {
  const g = props.game;
  if (g.status === 'tie') return 'Draw: the board is full.';
  if (g.status !== 'playing') return g.status === `${g.humanColor}_won` ? 'You won! 🎉' : 'The AI won.';
  if (props.thinking || g.toMove !== g.humanColor) return 'AI is thinking';
  return 'Your turn.';
});

const resultClass = computed(() => {
  const g = props.game;
  if (g.status === 'playing' || g.status === 'tie') return '';
  return g.status === `${g.humanColor}_won` ? 'won' : 'lost';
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
  padding: 12px;
  border-radius: 8px;
  background: #fff;
  border: 1px solid #ddd;
}
.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.winrate,
.hint {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border-radius: 8px;
  background: #fff;
  border: 1px solid #ddd;
}
.hint {
  gap: 10px;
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
button.new {
  background: #2b2b2b;
  color: #fff;
}
.error {
  color: #b00020;
}
</style>
