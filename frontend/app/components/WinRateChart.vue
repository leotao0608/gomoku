<template>
  <!-- Your win rate over the game; click or drag in it to go to that move. In explore mode a second, orange curve
       leaves the blue one where the explore mode started; the real moves after that are pale. -->
  <div class="chart">
    <svg
      ref="svg"
      :viewBox="`0 0 ${W} ${H}`"
      role="img"
      :aria-label="`Your win rate over the game. ${current ? `After move ${current.moveNo}: ${percent(current.rate)}` : ''}`"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="dragging = false"
      @pointercancel="dragging = false"
      @pointerleave="hovered = null"
    >
      <g v-for="rate in [0, 0.5, 1]" :key="rate">
        <line class="grid" :class="{ middle: rate === 0.5 }" :x1="LEFT" :x2="W - RIGHT" :y1="y(rate)" :y2="y(rate)" />
        <text class="tick" :x="LEFT - 6" :y="y(rate)" text-anchor="end" dominant-baseline="central">{{ percent(rate) }}</text>
      </g>
      <text class="tick" :x="x(0)" :y="H - 4">Start</text>
      <text class="tick" :x="x(total)" :y="H - 4" text-anchor="end">Move {{ total }}</text>

      <line class="cursor" :x1="x(step)" :x2="x(step)" :y1="TOP" :y2="H - BOTTOM" />
      <line v-if="hovered" class="crosshair" :x1="x(hovered.moveNo)" :x2="x(hovered.moveNo)" :y1="TOP" :y2="H - BOTTOM" />
      <polyline v-if="after.length" class="curve after" :points="line(after)" />
      <polyline class="curve" :points="line(before)" />
      <polyline v-if="tried.length" class="curve tried" :points="line([...before.slice(-1), ...tried])" />
      <circle v-if="current" class="dot" :class="{ tried: isTried(current) }" :cx="x(current.moveNo)" :cy="y(current.rate)" r="5" />
      <circle v-if="hovered" class="dot" :class="{ tried: isTried(hovered) }" :cx="x(hovered.moveNo)" :cy="y(hovered.rate)" r="4" />
    </svg>
    <div v-if="hovered" class="tip" :style="tipPlace">
      Move {{ hovered.moveNo }}: <b>{{ percent(hovered.rate) }}</b>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { RatePoint } from '../composables/useReplay';

const props = defineProps<{
  points: RatePoint[]; // in the order of the moves
  tryFrom: number | null; // explore mode: after how many real moves it started
  tried: RatePoint[]; // the same for the tried moves after that
  total: number; // where the drawing ends: the moves of the game, or more if you try further
  step: number; // the position shown on the board
  current: RatePoint | null; // the newest point at that position
}>();
const emit = defineEmits<{ go: [step: number] }>();

// the drawing's own coordinates; the browser scales it to the panel's width
const W = 300;
const H = 170;
const LEFT = 38;
const RIGHT = 8;
const TOP = 8;
const BOTTOM = 22;

const x = (moveNo: number) => LEFT + (moveNo / Math.max(props.total, 1)) * (W - LEFT - RIGHT);
const y = (rate: number) => TOP + (1 - rate) * (H - TOP - BOTTOM);
const percent = (rate: number) => `${Math.round(rate * 100)}%`;
const line = (points: RatePoint[]) => points.map((p) => `${x(p.moveNo)},${y(p.rate)}`).join(' ');

const before = computed(() => props.points.filter((p) => p.moveNo <= (props.tryFrom ?? props.total)));
/** The real moves after the start of the explore mode, with the last point before them so that the line has no gap. */
const after = computed(() => (props.tryFrom === null ? [] : props.points.slice(Math.max(before.value.length - 1, 0))));
const isTried = (p: RatePoint) => props.tryFrom !== null && p.moveNo > props.tryFrom;

const svg = ref<SVGSVGElement | null>(null);
const hovered = ref<RatePoint | null>(null);
const dragging = ref(false);

/** Which move is under the mouse or finger (0 = the empty board). */
function moveAt(e: PointerEvent): number {
  const box = svg.value!.getBoundingClientRect();
  const inside = (((e.clientX - box.left) / box.width) * W - LEFT) / (W - LEFT - RIGHT);
  return Math.round(Math.min(Math.max(inside, 0), 1) * props.total);
}

function onDown(e: PointerEvent): void {
  if (e.button !== 0) return;
  dragging.value = true;
  svg.value!.setPointerCapture(e.pointerId); // keep following when the pointer leaves the chart
  emit('go', moveAt(e));
}

function onMove(e: PointerEvent): void {
  const moveNo = moveAt(e);
  if (dragging.value) emit('go', moveNo);
  if (e.pointerType !== 'mouse') return; // a finger covers the popup anyway
  hovered.value = [...before.value, ...props.tried].reduce<RatePoint | null>(
    (near, p) => (near && Math.abs(near.moveNo - moveNo) <= Math.abs(p.moveNo - moveNo) ? near : p),
    null,
  );
}

/** The popup sits above its point; near the edges it moves inwards, near the top below the point. */
const tipPlace = computed(() => {
  const p = hovered.value!;
  const left = Math.min(Math.max(x(p.moveNo) / W, 0.18), 0.82);
  const below = p.rate > 0.75;
  return {
    left: `${left * 100}%`,
    top: `${(y(p.rate) / H) * 100}%`,
    transform: `translate(-50%, ${below ? '12px' : 'calc(-100% - 12px)'})`,
  };
});
</script>

<style scoped>
.chart {
  position: relative;
}
svg {
  display: block;
  width: 100%;
  cursor: pointer;
  touch-action: pan-y; /* a finger can still scroll the frame up and down over the chart */
  user-select: none;
}
.grid {
  stroke: #e4dfd3;
  stroke-width: 1;
}
.grid.middle {
  stroke: #c9c2b2;
  stroke-dasharray: 4 4;
}
.tick {
  font-size: 11px;
  fill: #777;
}
/* on a phone the whole drawing is small (the same condition as in ReplayPanel.vue): larger texts in it */
@container main (max-width: 480px) and (max-aspect-ratio: 21/20) {
  svg {
    overflow: visible; /* "100%" is a bit wider than its place */
  }
  .tick {
    font-size: 20px;
  }
}
.curve {
  fill: none;
  stroke: #2b6cb0;
  stroke-width: 2;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.curve.after {
  stroke: #bccde0;
}
.curve.tried {
  stroke: #c2570c;
}
.cursor {
  stroke: #555;
  stroke-width: 1;
}
.crosshair {
  stroke: #b5ad9b;
  stroke-width: 1;
}
.dot {
  fill: #2b6cb0;
  stroke: #fff;
  stroke-width: 2;
}
.dot.tried {
  fill: #c2570c;
}
.tip {
  position: absolute;
  padding: 4px 8px;
  border-radius: 6px;
  background: #2b2b2b;
  color: #f4f1ea;
  font-size: 0.8rem;
  white-space: nowrap;
  pointer-events: none; /* the mouse stays on the chart */
}
</style>
