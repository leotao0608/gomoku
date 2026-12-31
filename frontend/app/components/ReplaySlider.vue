<template>
  <!-- under the board in a replay: drag the slider, or step move by move with the two arrows beside it. In explore
       mode the real moves are blue, and the tried ones after them orange; you can't go back into the blue part. -->
  <div class="slider">
    <input
      type="range"
      min="0"
      :max="total"
      step="1"
      :value="step"
      aria-label="Position in the game"
      :aria-valuetext="tryFrom === null ? `move ${step} of ${total}` : `move ${real}, then ${step - real} tried`"
      :class="{ 'on-tried': tryFrom !== null }"
      :style="{ '--real': percent(real), '--done': percent(Math.min(step, real)), '--tried': percent(step) }"
      @input="onSlide($event.target as HTMLInputElement)"
    />
    <button type="button" aria-label="Previous move" :disabled="step <= (tryFrom ?? 0)" @click="emit('go', step - 1)">
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10.5 3 5.5 8l5 5" /></svg>
    </button>
    <button type="button" aria-label="Next move" :disabled="step >= total" @click="emit('go', step + 1)">
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m5.5 3 5 5-5 5" /></svg>
    </button>
    <span v-if="tryFrom === null" class="count">{{ step }} / {{ total }}</span>
    <span v-else class="count">{{ real }} <b>+ {{ step - real }}</b></span>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';

const props = defineProps<{
  step: number;
  total: number;
  tryFrom: number | null; // explore mode: how many real moves are before the tried ones; null: only real moves
}>();
const emit = defineEmits<{ go: [step: number] }>();

const real = computed(() => props.tryFrom ?? props.total);
const percent = (step: number): string => `${props.total ? (step / props.total) * 100 : 0}%`;

function onSlide(slider: HTMLInputElement): void {
  const step = Math.max(Number(slider.value), props.tryFrom ?? 0);
  slider.value = String(step); // the browser has already moved it, also into the blue part of the explore mode
  emit('go', step);
}

// the arrow keys work anywhere on the page (on the slider itself the browser already does it)
function onKey(e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return; // e.g. Alt + left arrow = back
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === 'ArrowLeft') emit('go', props.step - 1);
  else if (e.key === 'ArrowRight') emit('go', props.step + 1);
  else return;
  e.preventDefault(); // don't scroll the page sideways too
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<style scoped>
.slider {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 14px;
}
button {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid #2b2b2b;
  border-radius: 50%;
  background: #fff;
  cursor: pointer;
  touch-action: manipulation; /* two quick taps are two steps, not a zoom */
}
button:disabled {
  opacity: 0.35;
  cursor: default;
}
svg {
  fill: none;
  stroke: #2b2b2b;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
button:focus-visible,
input:focus-visible {
  outline: 3px solid #2b6cb0;
  outline-offset: 2px;
}
.count {
  flex: none;
  min-width: 4.2em; /* the slider keeps its length when 9 becomes 10 */
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: #555;
}
.count b {
  color: #c2570c;
}

/* the slider: every browser draws it differently, so draw it ourselves */
input {
  flex: 1;
  min-width: 0;
  height: 36px; /* easy to hit with a finger; the visible line is thinner */
  margin: 0;
  border-radius: 6px;
  background: none;
  appearance: none;
  cursor: pointer;
  /* played: strong; still to come: pale. The tried part has its own two colors, after a small gap. */
  --thumb: #2b6cb0;
  --track: linear-gradient(
    to right,
    #2b6cb0 var(--done),
    #d9d4c7 var(--done) var(--real),
    #fff var(--real) calc(var(--real) + 2px),
    #c2570c calc(var(--real) + 2px) var(--tried),
    #f0cfb4 var(--tried)
  );
}
input.on-tried {
  --thumb: #c2570c;
}
input::-webkit-slider-runnable-track {
  height: 6px;
  border-radius: 3px;
  background: var(--track);
}
input::-moz-range-track {
  height: 6px;
  border-radius: 3px;
  background: var(--track);
}
input::-webkit-slider-thumb {
  width: 20px;
  height: 20px;
  margin-top: -7px; /* centered on the 6 px line */
  border: 2px solid #fff;
  border-radius: 50%;
  background: var(--thumb);
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.4);
  appearance: none;
  cursor: grab;
}
input::-moz-range-thumb {
  width: 16px;
  height: 16px;
  border: 2px solid #fff;
  border-radius: 50%;
  background: var(--thumb);
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.4);
  cursor: grab;
}
input:active::-webkit-slider-thumb {
  cursor: grabbing;
}
</style>
