<template>
  <!--
    Over the board when the game has just ended: the result, and what to do next. It lies on the half of
    the board without the winning five. A click anywhere else, or Esc, closes it.
  -->
  <div
    ref="root"
    class="popup"
    :class="{ low }"
    role="dialog"
    tabindex="-1"
    :aria-labelledby="titleId"
    @keydown.esc="emit('close')"
  >
    <h2 :id="titleId" :class="outcome(game)">{{ outcomeText(game) }}</h2>
    <div class="buttons">
      <button type="button" class="main" @click="emit('replay')">Replay</button>
      <button type="button" @click="emit('exit')">Exit Game</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue';
import { outcome, outcomeText, SIZE } from '../composables/useGame';
import type { GameView, Move } from '../composables/useGame';

const props = defineProps<{ game: GameView; winningLine: Move[] }>();
const emit = defineEmits<{ replay: []; exit: []; close: [] }>();

const titleId = useId();
const root = ref<HTMLElement | null>(null);

/** Is the winning five in the upper half (its middle at or above the middle row)? Then go to the lower half. */
const low = computed(() => {
  const line = props.winningLine;
  return line.length > 0 && line.reduce((sum, [row]) => sum + row, 0) / line.length <= (SIZE - 1) / 2;
});

function onPointerDown(e: PointerEvent): void {
  if (!root.value?.contains(e.target as Node)) emit('close');
}
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown);
  root.value?.focus({ preventScroll: true }); // for the keyboard: Esc closes it, Tab goes to the buttons
});
onBeforeUnmount(() => document.removeEventListener('pointerdown', onPointerDown));
</script>

<style scoped>
.popup {
  position: absolute;
  top: 24%;
  left: 52%; /* the middle of the lines: the margin with the numbers is wider than the right one */
  z-index: 10; /* above the stones */
  translate: -50% -50%;
  box-sizing: border-box;
  width: max-content;
  min-width: 250px;
  padding: 16px 20px 18px;
  border: 1px solid #ddd6c8;
  border-radius: 12px;
  background: #fffdf8;
  box-shadow: 0 10px 40px rgb(0 0 0 / 0.35);
  text-align: center;
  animation: appear 0.2s ease-out;
}
.popup.low {
  top: 79%;
}
.popup:focus {
  outline: none; /* the focus is only there for the keys, the popup itself is no button */
}
@keyframes appear {
  from {
    opacity: 0;
    scale: 0.94;
  }
}
@media (prefers-reduced-motion: reduce) {
  .popup {
    animation: none;
  }
}
h2 {
  margin: 0 0 14px;
  font-size: 1.5rem;
}
.won {
  color: #1a7f37;
}
.lost {
  color: #b00020;
}
.buttons {
  display: flex;
  gap: 10px;
}
button {
  flex: 1;
  padding: 8px 14px;
  border: 1px solid #2b2b2b;
  border-radius: 8px;
  background: #fff;
  color: #222;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
button.main {
  background: #2b2b2b;
  color: #fff;
}
button:focus-visible {
  outline: 2px solid #2b6cb0;
  outline-offset: 2px;
}
</style>
