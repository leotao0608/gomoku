<template>
  <!-- beside the board in a replay: the win-rate chart, and what the AI thinks about your moves. In explore mode
       (useTryout.ts) also whose turn it is. -->
  <aside class="panel">
    <div class="top" :class="{ trying: tryFrom !== null }">
      <p class="muted who">
        You: <b>{{ replay.humanColor }}</b> · AI: <b>{{ replay.humanColor === 'black' ? 'white' : 'black' }}</b>
        ({{ replay.opponent }})
      </p>
      <template v-if="tryFrom === null">
        <p class="headline">{{ result }}</p>
        <p class="muted small invite">
          {{ over ? 'Go back a move to try another one.' : 'Click an empty point to try a move.' }}
        </p>
      </template>
      <template v-else>
        <p class="headline">Explore Mode</p>
        <p class="small invite" role="status">{{ turn }}</p>
      </template>
      <p v-if="tryError" class="error small" role="alert">{{ tryError }}</p>
    </div>

    <section class="card">
      <h2>
        Your win rate<template v-if="current">: {{ Math.round(current.rate * 100) }}%</template>
        <InfoTip label="About the win rate">
          <span class="para">AI estimation of your winning rate after each move.</span>
          <span class="para">Click or drag in the chart to go to a move.</span>
        </InfoTip>
      </h2>
      <WinRateChart
        v-if="curve.length || triedCurve.length"
        :points="curve"
        :try-from="tryFrom"
        :tried="triedCurve"
        :total="Math.max(replay.stones.length, total)"
        :step="step"
        :current="current"
        @go="emit('go', $event)"
      />
      <p v-else class="muted small">Games played in easy don't record winning rates.</p>
    </section>

    <section class="card">
      <div class="with-tip">
        <button type="button" :aria-pressed="hints" @click="emit('update:hints', !hints)">
          {{ hints ? 'Hide AI suggestions' : 'Show AI suggestions' }}
        </button>
        <span class="tip">
          <InfoTip label="About the AI's suggestions">
            <span class="para">AI suggestions on your current move.</span>
            <span class="para">It also evaluates your actual move by comparing it to the AI's first choice.</span>
          </InfoTip>
        </span>
      </div>

      <div v-if="hints" class="comment" role="status">
        <p v-if="error" class="error">
          {{ error }} <button type="button" class="link" @click="emit('retry')">Try again</button>
        </p>
        <template v-else-if="tryHint">
          <p class="small">For your next move, the AI suggests:</p>
          <SuggestionList :suggestions="tryHint.suggestions" />
        </template>
        <p v-else-if="tried" class="muted small">{{ tryComment }}</p>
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
      <button v-if="tryFrom === null" type="button" @click="emit('close')">Back</button>
      <button v-else type="button" class="quit" @click="emit('quit')">Quit Explore Mode</button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { outcome, outcomeText } from '../composables/useGame';
import type { Hint } from '../composables/useGame';
import type { Analysis, RatePoint, Replay } from '../composables/useReplay';

const props = defineProps<{
  replay: Replay;
  step: number; // how many stones are on the board
  total: number; // how many there are to go through: the real moves, or in explore mode those before it and the tried ones
  over: boolean; // is the game over in the shown position?
  yourTurn: boolean; // there
  curve: RatePoint[]; // empty against easy
  triedCurve: RatePoint[]; // the same for the tried moves
  current: RatePoint | null; // the newest point of the curve at this position
  hints: boolean;
  subject: number | null; // the move of yours the AI talks about
  alreadyPlayed: boolean; // is it on the board yet?
  analysis: Analysis | null; // null: not there yet
  error: string | null;
  tryFrom: number | null; // explore mode: how many real moves are before the tried ones; null: no explore mode
  tried: boolean; // is a tried stone on the board?
  thinking: boolean; // the AI is looking for its answer to your tried move
  tryHint: Hint | null; // the suggestions there
  tryError: string | null;
}>();
const emit = defineEmits<{ go: [step: number]; 'update:hints': [on: boolean]; retry: []; quit: []; close: [] }>();

const result = computed(() => {
  const how = outcome(props.replay);
  return how === 'draw' ? outcomeText(props.replay) : `You ${how} in ${props.replay.stones.length} moves`;
});

/** Explore mode: what happens in the shown position. */
const turn = computed(() => {
  if (props.over) return props.current?.rate === 0.5 ? 'Draw: the board is full.' : props.current?.rate === 1 ? 'You win!' : 'The AI wins.';
  if (props.yourTurn) return 'Your turn.';
  return props.thinking && props.step === props.total ? 'AI is thinking…' : "The AI's turn.";
});
const tryComment = computed(() => {
  if (props.over) return 'The game is over here.';
  return props.yourTurn ? 'The AI is looking for your best moves…' : 'Suggestions are for your turn.';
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
.trying .headline {
  color: #c2570c;
}
.invite {
  margin-top: -6px; /* it belongs to the headline */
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
button.quit {
  border-color: #c2570c;
  background: #c2570c;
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
    gap: 0;
    padding-right: 72px; /* the button at the right */
  }
  .top.trying {
    padding-right: 148px;
  }
  .top .muted {
    font-size: 0.85rem;
  }
  .who {
    order: 1; /* under the headline */
  }
  .invite {
    margin-top: 0;
  }
  .trying .who {
    display: none; /* no room for everything */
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
