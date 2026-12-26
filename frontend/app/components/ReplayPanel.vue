<template>
  <!-- beside the board in a replay: the win-rate chart, and what the AI thinks about your moves -->
  <aside class="panel">
    <p class="muted">
      You: <b>{{ replay.humanColor }}</b> · AI: <b>{{ replay.humanColor === 'black' ? 'white' : 'black' }}</b>
      ({{ replay.opponent }})
    </p>
    <p class="headline">{{ result }}</p>

    <section class="card">
      <h2>
        Your win rate<template v-if="current">: {{ Math.round(current.rate * 100) }}%</template>
        <InfoTip label="About the win rate">
          <span class="para">The AI estimates it after each of its own moves, so there is a point every two moves.</span>
          <span class="para">Click or drag in the chart to go to a move.</span>
        </InfoTip>
      </h2>
      <WinRateChart
        v-if="curve.length"
        :points="curve"
        :total="replay.stones.length"
        :step="step"
        :current="current"
        @go="emit('go', $event)"
      />
      <p v-else class="muted small">The AI in easy mode doesn't estimate the win rate, so there is no chart.</p>
    </section>

    <section class="card">
      <div class="with-tip">
        <button type="button" :aria-pressed="hints" @click="emit('update:hints', !hints)">
          {{ hints ? 'Hide AI suggestions' : 'Show AI suggestions' }}
        </button>
        <span class="tip">
          <InfoTip label="About the AI's suggestions">
            <span class="para">
              The AI searches the position before your move and marks its three best moves, 1 = the move it would
              play. Then it compares your win rate after your move with its first choice.
            </span>
            <span class="para">Good: you lose less than {{ GOOD }} points of win rate. Mistake: {{ MISTAKE }} or more.</span>
            <span class="para">The AI isn't perfect, so sometimes your move is better than it thinks.</span>
          </InfoTip>
        </span>
      </div>

      <div v-if="hints" class="comment" role="status">
        <p v-if="error" class="error">
          {{ error }} <button type="button" class="link" @click="emit('retry')">Try again</button>
        </p>
        <p v-else-if="subject === null" class="muted small">{{ step === 0 ? 'The AI makes the first move.' : 'The game ended with this move of the AI.' }}</p>
        <p v-else-if="!analysis" class="muted small">The AI is looking at move {{ subject }}…</p>
        <template v-else-if="!alreadyPlayed">
          <p class="small">For your next move, the AI suggests:</p>
          <SuggestionList :suggestions="analysis.suggestions" />
        </template>
        <template v-else>
          <p class="verdict" :class="comment.tone">
            <span class="mark" aria-hidden="true">{{ comment.mark }}</span> {{ comment.title }}
          </p>
          <p class="small">Move {{ subject }}, {{ pointName(played) }}: {{ comment.text }}</p>
          <SuggestionList class="list" :suggestions="analysis.suggestions" :played="played" />
        </template>
      </div>
    </section>

    <button type="button" class="back" @click="emit('close')">Back</button>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { outcome, outcomeText, pointName } from '../composables/useGame';
import type { Analysis, RatePoint, Replay } from '../composables/useReplay';

const props = defineProps<{
  replay: Replay;
  step: number; // how many stones are on the board
  curve: RatePoint[]; // empty against easy
  current: RatePoint | null; // the newest point of the curve at this position
  hints: boolean;
  subject: number | null; // the move of yours the AI talks about
  alreadyPlayed: boolean; // is it on the board yet?
  analysis: Analysis | null; // null: not there yet
  error: string | null;
}>();
const emit = defineEmits<{ go: [step: number]; 'update:hints': [on: boolean]; retry: []; close: [] }>();

// the same limits as in backend/src/game/analysis.service.ts (GOOD_LOSS, INACCURATE_LOSS)
const GOOD = 5;
const MISTAKE = 15;

const result = computed(() => {
  const how = outcome(props.replay);
  return how === 'draw' ? outcomeText(props.replay) : `You ${how} in ${props.replay.stones.length} moves`;
});

const played = computed(() => props.replay.stones[(props.subject ?? 1) - 1]!.move);

/** The AI's verdict in words. The mark and the title say it too, not only the color. */
const comment = computed(() => {
  const a = props.analysis!;
  const [best] = a.suggestions;
  const better = pointName(best!.move);
  const percent = (rate: number) => `${Math.round(rate * 100)}%`;
  const drop = `it takes your win rate to ${percent(a.playedRate)}. With ${better} it would be ${percent(best!.rate)}.`;
  switch (a.verdict) {
    case 'win':
      return { tone: 'good', mark: '✓', title: 'Winning move', text: 'five in a row!' };
    case 'best':
      return { tone: 'good', mark: '✓', title: 'Best move', text: "it's also the AI's first choice." };
    case 'good':
      return { tone: 'good', mark: '✓', title: 'Good move', text: `about as good as the AI's first choice, ${better}.` };
    case 'inaccurate':
      return { tone: 'fair', mark: '~', title: 'Not the best move', text: drop };
    case 'mistake':
      return { tone: 'bad', mark: '✕', title: 'Mistake', text: drop };
    case 'missed_win':
      return { tone: 'bad', mark: '✕', title: 'Missed win', text: `${better} would have made five in a row.` };
    case 'lost':
      return { tone: 'neutral', mark: '–', title: 'Already lost', text: 'the AI sees no move that would have saved you here.' };
  }
});
</script>

<style scoped>
.panel {
  flex: 1 1 260px;
  max-width: 320px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
p,
h2 {
  margin: 0;
}
.headline {
  font-size: 1.25rem;
  font-weight: 600;
}
.muted {
  color: #666;
}
.small {
  font-size: 0.9rem;
  line-height: 1.45;
}
.card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid #ddd;
  border-radius: 8px;
  background: #fff;
}
h2 {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 1rem;
}
/* the same as in GameStatus.vue: the (i) lies on the button's right end */
.with-tip {
  position: relative;
}
.with-tip button {
  width: 100%;
}
.tip {
  position: absolute;
  inset: 0 9px 0 auto;
  display: flex;
  align-items: center;
}
.comment {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 10em; /* the page doesn't jump while the AI is looking */
}
.list {
  margin-top: 4px;
}
.verdict {
  font-weight: 600;
}
.verdict .mark {
  display: inline-block;
  width: 1.4em;
  border-radius: 4px;
  color: #fff;
  text-align: center;
}
.good .mark {
  background: #1a7f37;
}
.fair .mark {
  background: #9a6700;
}
.bad .mark {
  background: #b00020;
}
.neutral .mark {
  background: #666;
}
button {
  padding: 6px 14px;
  border: 1px solid #2b2b2b;
  border-radius: 6px;
  background: #fff;
  cursor: pointer;
}
button[aria-pressed='true'] {
  background: #1a7f37;
  border-color: #1a7f37;
  color: #fff;
}
.back {
  align-self: flex-start;
}
.link {
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  text-decoration: underline;
}
.error {
  color: #b00020;
}
</style>
