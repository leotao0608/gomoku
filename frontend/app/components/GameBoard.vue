<template>
  <!-- 16 x 16 grid: the first row/column hold the coordinate labels, the rest are the 15 x 15 points -->
  <div class="board" :class="{ interactive }">
    <div class="corner" />
    <div v-for="c in SIZE" :key="`col${c}`" class="label letter">{{ String.fromCharCode(64 + c) }}</div>

    <template v-for="(row, r) in board" :key="r">
      <div class="label number">{{ SIZE - r }}</div>
      <button
        v-for="(stone, c) in row"
        :key="c"
        type="button"
        class="point"
        :class="pointClass(r, c)"
        :disabled="(!interactive && !clickable) || stone !== 0"
        :aria-label="`${pointName([r, c])}${stone === 1 ? ' black' : stone === 2 ? ' white' : ''}${rankAt.has(`${r},${c}`) ? `, number ${rankAt.get(`${r},${c}`)} of the AI's suggestions` : ''}`"
        @click="emit('play', r, c)"
      >
        <span v-if="stone !== 0" class="stone" :class="[stone === 1 ? 'black' : 'white', stoneClass(r, c)]">
          <span v-if="numberAt.has(`${r},${c}`)" class="num">{{ numberAt.get(`${r},${c}`) }}</span>
        </span>
        <span v-else-if="rankAt.has(`${r},${c}`)" class="suggestion" :class="{ first: rankAt.get(`${r},${c}`) === 1 }">{{
          rankAt.get(`${r},${c}`)
        }}</span>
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
  moves: Move[]; // every stone in the order played (your pending one last): for the move numbers
  showNumbers: boolean;
  numbersFrom?: number; // the first stone (0 = Black's first move) with a number; the numbers start at 1 there
  clickable?: boolean; // a click on an empty point counts, although it isn't your turn (the page then says so)
  suggestions?: Move[]; // the moves the AI suggests, best first: marked 1, 2, 3 on their empty points
}>();
const emit = defineEmits<{ play: [row: number, col: number] }>();

const STAR_POINTS = new Set(['3,3', '3,11', '7,7', '11,3', '11,11']);
const winning = computed(() => new Set(props.winningLine.map(([r, c]) => `${r},${c}`)));
// "row,col" -> its move number, only for the stones that show one
const numberAt = computed(() => {
  const from = props.numbersFrom ?? 0;
  const shown = props.showNumbers ? props.moves.slice(from) : [];
  return new Map(shown.map(([r, c], i) => [`${r},${c}`, i + 1]));
});
// "row,col" -> its place in the suggestions (1 = the best)
const rankAt = computed(() => new Map((props.suggestions ?? []).map(([r, c], i) => [`${r},${c}`, i + 1])));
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
    numbered: numberAt.value.has(`${r},${c}`),
    pending: same(props.pending, r, c),
    win: winning.value.has(`${r},${c}`),
  };
}
</script>

<style scoped>
.board {
  /* As large as fits into the main part of the page (app.vue), in both directions, but at most 34px a cell.
     15.8 = 15 cells + 0.8 for the labels; 10px = the padding below; --beside, --below, --slider = the room
     app.vue keeps free for what is around the board. */
  --cell: min(
    34px,
    calc((100cqw - 10px - var(--beside, 0px)) / 15.8),
    calc((100cqh - 10px - var(--below, 0px) - var(--slider, 0px)) / 15.8)
  );
  display: grid;
  grid-template-columns: calc(var(--cell) * 0.8) repeat(15, var(--cell));
  grid-template-rows: calc(var(--cell) * 0.8) repeat(15, var(--cell));
  width: max-content; /* not wider than its cells: a very small board is narrower than the slider below it */
  margin: 0 auto;
  background: #e3b86f;
  padding: 0 10px 10px 0;
  border-radius: 6px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
  user-select: none;
}
.label {
  place-self: center;
  font-size: calc(var(--cell) * 0.36);
  color: #5a4220;
  text-box: trim-both cap alphabetic; /* as high as the letters themselves, so they are really centered */
}
/* In the middle between the board's edge and its first line. That line is in the middle of the first
   cell, so half a cell further than the labels' own row / column; half of that is a quarter. */
.letter {
  translate: 0 calc(var(--cell) / 4);
}
.number {
  translate: calc(var(--cell) / 4) 0;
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
/*
  Stones with depth: light from the top left. The radial gradient is the shine and the round shape;
  the inset shadow darkens the lower right edge (the side away from the light); the outer shadow is
  the stone's shadow on the wood.
*/
.stone.black {
  background: radial-gradient(circle at 32% 28%, #9a9a9a 0, #444 14%, #161616 48%, #050505 100%);
  box-shadow:
    inset -1px -2px 3px rgba(0, 0, 0, 0.6),
    1px 2px 3px rgba(0, 0, 0, 0.5);
}
.stone.white {
  background: radial-gradient(circle at 32% 28%, #fff 0, #f7f5f0 28%, #dcd8cf 70%, #c4bfb4 100%);
  box-shadow:
    inset -1px -2px 3px rgba(80, 70, 50, 0.25),
    1px 2px 3px rgba(0, 0, 0, 0.4);
}
/* a new stone is "tapped" onto the board: a bit bigger and lighter, then down to its place */
.stone.last {
  animation: place 0.16s ease-out;
}
@keyframes place {
  from {
    transform: scale(1.18);
    opacity: 0.5;
  }
}
@media (prefers-reduced-motion: reduce) {
  .stone.last {
    animation: none;
  }
}
/* move numbers: white on black stones, black on white ones */
.num {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: calc(var(--cell) * 0.36);
  font-weight: 600;
  line-height: 1;
}
.stone.black .num {
  color: #f2f2f2;
}
.stone.white .num {
  color: #222;
}
/* with numbers shown, the last move is a red number instead of the red dot */
.stone.last.numbered::after {
  display: none;
}
.stone.last.numbered .num {
  color: #e0312b;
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
/* the AI's suggestions: green rings with their rank, not stones (nobody played there) */
.suggestion {
  position: absolute;
  inset: 5%;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  border: 2.5px solid #1a7f37;
  border-radius: 50%;
  background: #eef8f0;
  color: #1a7f37;
  font-size: calc(var(--cell) * 0.42);
  font-weight: 700;
  line-height: 1;
}
.suggestion.first {
  background: #1a7f37;
  color: #fff;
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
