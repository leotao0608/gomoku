<template>
  <!-- under the board in a replay: drag the slider, or step move by move with the two arrows beside it -->
  <div class="slider">
    <input
      type="range"
      min="0"
      :max="total"
      step="1"
      :value="step"
      aria-label="Position in the game"
      :aria-valuetext="`move ${step} of ${total}`"
      :style="{ '--done': `${total ? (step / total) * 100 : 0}%` }"
      @input="emit('go', Number(($event.target as HTMLInputElement).value))"
    />
    <button type="button" aria-label="Previous move" :disabled="step <= 0" @click="emit('go', step - 1)">
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10.5 3 5.5 8l5 5" /></svg>
    </button>
    <button type="button" aria-label="Next move" :disabled="step >= total" @click="emit('go', step + 1)">
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m5.5 3 5 5-5 5" /></svg>
    </button>
    <span class="count">{{ step }} / {{ total }}</span>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';

const props = defineProps<{ step: number; total: number }>();
const emit = defineEmits<{ go: [step: number] }>();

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
}
input::-webkit-slider-runnable-track {
  height: 6px;
  border-radius: 3px;
  background: linear-gradient(to right, #2b6cb0 var(--done), #d9d4c7 var(--done));
}
input::-moz-range-track {
  height: 6px;
  border-radius: 3px;
  background: linear-gradient(to right, #2b6cb0 var(--done), #d9d4c7 var(--done));
}
input::-webkit-slider-thumb {
  width: 20px;
  height: 20px;
  margin-top: -7px; /* centered on the 6 px line */
  border: 2px solid #fff;
  border-radius: 50%;
  background: #2b6cb0;
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.4);
  appearance: none;
  cursor: grab;
}
input::-moz-range-thumb {
  width: 16px;
  height: 16px;
  border: 2px solid #fff;
  border-radius: 50%;
  background: #2b6cb0;
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.4);
  cursor: grab;
}
input:active::-webkit-slider-thumb {
  cursor: grabbing;
}
</style>
