<template>
  <!-- 16 x 16 grid: the first row/column hold the coordinate labels, the rest are the 15 x 15 points -->
  <div class="board" :class="{ interactive }">
    <div class="corner" />
    <div v-for="c in SIZE" :key="`col${c}`" class="label">{{ String.fromCharCode(64 + c) }}</div>

    <template v-for="(row, r) in board" :key="r">
      <div class="label">{{ SIZE - r }}</div>
      <button
        v-for="(stone, c) in row"
        :key="c"
        type="button"
        class="point"
        :class="pointClass(r, c)"
        :disabled="!interactive || stone !== 0"
        :aria-label="`${pointName([r, c])}${stone === 1 ? ' black' : stone === 2 ? ' white' : ''}`"
        @click="emit('play', r, c)"
      >
        <span v-if="stone !== 0" class="stone" :class="[stone === 1 ? 'black' : 'white', stoneClass(r, c)]" />
        <span v-else-if="interactive" class="stone ghost" :class="humanColor" />
      </button>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { pointName, SIZE } from '../composables/useGame';
import type { Color, Move } from '../composables/useGame';

const props = defineProps<{
  board: number[][];
  lastMove: Move | null;
  winningLine: Move[];
  humanColor: Color;
  interactive: boolean; // your turn and nothing running
  pending: Move | null; // your stone, not yet confirmed by the server
}>();
const emit = defineEmits<{ play: [row: number, col: number] }>();

const STAR_POINTS = new Set(['3,3', '3,11', '7,7', '11,3', '11,11']);
const winning = computed(() => new Set(props.winningLine.map(([r, c]) => `${r},${c}`)));
const same = (m: Move | null, r: number, c: number) => !!m && m[0] === r && m[1] === c;

function pointClass(r: number, c: number) {
  return {
    top: r === 0,
    bottom: r === SIZE - 1,
    left: c === 0,
    right: c === SIZE - 1,
    star: STAR_POINTS.has(`${r},${c}`),
  };
}

function stoneClass(r: number, c: number) {
  return {
    last: same(props.lastMove, r, c) && winning.value.size === 0,
    pending: same(props.pending, r, c),
    win: winning.value.has(`${r},${c}`),
  };
}
</script>

<style scoped>
.board {
  --cell: min(34px, calc((100vw - 40px) / 16));
  display: grid;
  grid-template-columns: repeat(16, var(--cell));
  grid-template-rows: repeat(16, var(--cell));
  background: #e3b86f;
  padding: 6px 10px 10px 4px;
  border-radius: 6px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
  user-select: none;
}
.label {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: calc(var(--cell) * 0.36);
  color: #5a4220;
}

/* a point: two lines through its center, cut off at the board's edges */
.point {
  position: relative;
  padding: 0;
  border: none;
  background: none;
  cursor: default;
}
.point::before,
.point::after {
  content: '';
  position: absolute;
  background: #5a4220;
}
.point::before {
  left: 0;
  right: 0;
  top: 50%;
  height: 1px;
}
.point::after {
  top: 0;
  bottom: 0;
  left: 50%;
  width: 1px;
}
.point.left::before {
  left: 50%;
}
.point.right::before {
  right: 50%;
}
.point.top::after {
  top: 50%;
}
.point.bottom::after {
  bottom: 50%;
}
/* the 5 star points: a dot under the crossing lines */
.point.star {
  background: radial-gradient(circle, #5a4220 0 3px, transparent 3.5px);
}
.interactive .point:not(:disabled) {
  cursor: pointer;
}

/* stones */
.stone {
  position: absolute;
  inset: 7%;
  border-radius: 50%;
  z-index: 1;
}
.stone.black {
  background: radial-gradient(circle at 35% 30%, #666, #111 60%);
  box-shadow: 1px 2px 3px rgba(0, 0, 0, 0.45);
}
.stone.white {
  background: radial-gradient(circle at 35% 30%, #fff, #d6d6d6 70%);
  box-shadow: 1px 2px 3px rgba(0, 0, 0, 0.35);
}
.stone.ghost {
  opacity: 0;
  box-shadow: none;
}
.point:not(:disabled):hover .stone.ghost {
  opacity: 0.4;
}
.stone.pending {
  opacity: 0.6;
}
/* the last move: a small red dot in the middle of the stone */
.stone.last::after {
  content: '';
  position: absolute;
  inset: 38%;
  border-radius: 50%;
  background: #e0312b;
}
/* the winning five */
.stone.win {
  outline: 3px solid #e0312b;
  outline-offset: -1px;
}
</style>
