<template>
  <aside class="status">
    <p class="who">
      You: <b>{{ game.humanColor }}</b> · AI: <b>{{ game.aiColor }}</b> ({{ game.opponent }})
    </p>

    <p class="headline" :class="resultClass" role="status">{{ headline }}</p>

    <p v-if="lastAi" class="muted">
      AI played <b>{{ pointName(lastAi.move) }}</b>
      <span v-if="lastAi.book" class="tag">opening book</span>
      <span v-else-if="lastAi.forced" class="tag">forced</span>
      <span v-if="lastAi.seconds" class="muted"> · {{ lastAi.seconds.toFixed(2) }} s</span>
    </p>

    <!-- the win rate: hidden until you ask for it -->
    <div class="winrate">
      <button type="button" :disabled="game.opponent !== 'strong'" @click="showWinRate = !showWinRate">
        {{ showWinRate ? 'Hide win rate' : 'Show win rate' }}
      </button>
      <p v-if="game.opponent !== 'strong'" class="muted small">Only the strong AI estimates the win rate.</p>
      <template v-else-if="showWinRate">
        <template v-if="winRate !== null">
          <p class="small">
            Your win rate: <b>{{ Math.round(winRate * 100) }}%</b>
          </p>
          <div class="bar" :aria-label="`your win rate ${Math.round(winRate * 100)} percent`">
            <div class="you" :style="{ width: `${winRate * 100}%` }" />
          </div>
          <p class="muted small">
            1 minus the AI's own estimate after its last searched move (a draw counts as half).
          </p>
        </template>
        <p v-else class="muted small">No estimate yet: the AI gives one after its first searched move.</p>
      </template>
    </div>

    <p v-if="error" class="error" role="alert">{{ error }}</p>

    <button type="button" class="new" :disabled="thinking" @click="emit('leave')">New game</button>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { pointName } from '../composables/useGame';
import type { AiMove, GameView } from '../composables/useGame';

const props = defineProps<{
  game: GameView;
  thinking: boolean;
  lastAi: AiMove | null;
  winRate: number | null; // yours, 0..1
  error: string | null;
}>();
const emit = defineEmits<{ leave: [] }>();

const showWinRate = ref(false);

const headline = computed(() => {
  const g = props.game;
  if (g.status === 'tie') return 'Draw: the board is full.';
  if (g.status !== 'playing') return g.status === `${g.humanColor}_won` ? 'You won! 🎉' : 'The AI won.';
  if (props.thinking) return g.toMove === g.humanColor ? 'Sending your move…' : 'AI is thinking…';
  return g.toMove === g.humanColor ? 'Your turn.' : 'AI is thinking…';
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
.tag {
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 4px;
  background: #e8e2d4;
  font-size: 0.8rem;
}
.winrate {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border-radius: 8px;
  background: #fff;
  border: 1px solid #ddd;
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
