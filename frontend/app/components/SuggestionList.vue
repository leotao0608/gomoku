<template>
  <!-- the moves the AI suggests, best first; the same numbers are on the board -->
  <div>
    <ol>
      <li v-for="({ move, rate }, i) in suggestions" :key="i">
        <span class="rank" :class="{ first: i === 0 }">{{ i + 1 }}</span>
        <b>{{ pointName(move) }}</b>
        <span class="rate">{{ Math.round(rate * 100) }}% win rate</span>
        <span v-if="played && pointName(played) === pointName(move)" class="yours">your move</span>
      </li>
    </ol>
    <p v-if="suggestions.length === 1">Only one: an opening move, or a move you have to play.</p>
  </div>
</template>

<script setup lang="ts">
import { pointName } from '../composables/useGame';
import type { Move, Suggestion } from '../composables/useGame';

defineProps<{
  suggestions: Suggestion[];
  played?: Move | null; // in a replay: the move you really played, if it is on the board
}>();
</script>

<style scoped>
ol {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
li {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.9rem;
}
li b {
  min-width: 2.2em; /* the win rates stand in one column: "F7" is shorter than "F10" */
}
/* the frame is below the board (the same condition as in app.vue): only half as wide */
@container main (max-width: 830px) and (max-aspect-ratio: 21/20) {
  li {
    flex-wrap: wrap;
    gap: 2px 5px;
    font-size: 0.8rem;
    white-space: nowrap;
  }
}
/* the same look as the markers on the board (GameBoard.vue) */
.rank {
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 20px;
  height: 20px;
  border: 2px solid #1a7f37;
  border-radius: 50%;
  background: #eef8f0;
  color: #1a7f37;
  font-size: 0.75rem;
  font-weight: 700;
}
.rank.first {
  background: #1a7f37;
  color: #fff;
}
.rate {
  color: #555;
  font-variant-numeric: tabular-nums;
}
.yours {
  padding: 1px 6px;
  border-radius: 4px;
  background: #eee9dd;
  color: #555;
  font-size: 0.75rem;
}
p {
  margin: 6px 0 0;
  color: #666;
  font-size: 0.85rem;
}
</style>
