<template>
  <!-- beside the board in a replay: the win-rate chart, and what the AI thinks about your moves -->
  <aside class="panel">
    <div class="top">
      <p class="muted">
        You: <b>{{ replay.humanColor }}</b> · AI: <b>{{ replay.humanColor === 'black' ? 'white' : 'black' }}</b>
        ({{ replay.opponent }})
      </p>
      <p class="headline">{{ result }}</p>
    </div>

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
          <p class="verdict" :class="verdict.tone">
            <span class="mark" aria-hidden="true">{{ verdict.mark }}</span> {{ verdict.title }}
          </p>
          <SuggestionList class="list" :suggestions="analysis.suggestions" :played="played" />
        </template>
      </div>
    </section>

    <div class="bottom">
      <button type="button" @click="emit('close')">Back</button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { outcome, outcomeText } from '../composables/useGame';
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

/** The AI's verdict on your move. The mark and the title say it too, not only the color. */
const VERDICT: Record<Analysis['verdict'], { tone: string; mark: string; title: string }> = {
  win: { tone: 'good', mark: '✓', title: 'Winning move' },
  best: { tone: 'good', mark: '✓', title: 'Best move' },
  good: { tone: 'good', mark: '✓', title: 'Good move' },
  inaccurate: { tone: 'fair', mark: '~', title: 'Not the best move' },
  mistake: { tone: 'bad', mark: '✕', title: 'Mistake' },
  missed_win: { tone: 'bad', mark: '✕', title: 'Missed win' },
  lost: { tone: 'neutral', mark: '–', title: 'Already lost' },
};
const verdict = computed(() => VERDICT[props.analysis!.verdict]);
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
.top {
  display: flex;
  flex-direction: column;
  gap: 12px;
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
/* always visible: if the frame is too low for everything, the rest scrolls under this strip */
.bottom {
  position: sticky;
  bottom: 0;
  z-index: 1;
  padding-bottom: var(--pad, 0px); /* as much room as at the frame's other sides (app.vue) */
  background: #faf7f0;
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
/* a low window, e.g. on a laptop: everything a bit closer together */
@container main (max-height: 540px) {
  .panel,
  .top {
    gap: 8px;
  }
  .card {
    gap: 8px;
    padding: 9px 12px;
  }
}
/* The frame is below the board (the same condition as in app.vue): the chart and the suggestions are beside
   each other, and "Back" is at the top right. */
@container main (max-width: 830px) and (max-aspect-ratio: 21/20) {
  .panel {
    display: grid;
    grid-template-columns: 1fr 1.1fr;
    gap: 8px;
  }
  .top {
    grid-area: 1 / 1 / 2 / 3;
    flex-direction: column-reverse;
    gap: 0;
  }
  .top .muted {
    font-size: 0.85rem;
  }
  .bottom {
    position: static;
    grid-area: 1 / 2;
    align-self: center;
    justify-self: end;
    padding: 0;
  }
  .card {
    gap: 8px;
    min-width: 0;
    margin-bottom: var(--pad);
    padding: 8px;
  }
}
@container main (max-width: 480px) and (max-aspect-ratio: 21/20) {
  h2 {
    gap: 2px;
    font-size: 0.75rem;
  }
  .small,
  .verdict {
    font-size: 0.8rem;
  }
  .with-tip button:not(.icon) {
    padding: 6px 24px 6px 4px; /* right: the (i) */
    font-size: min(0.8rem, 3.4cqw);
    white-space: nowrap;
  }
  .tip {
    right: 5px;
  }
}
</style>
