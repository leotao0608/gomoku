<template>
  <div class="page">
    <h1>Gomoku</h1>

    <p v-if="state.loading" class="muted">Loading…</p>

    <SetupPanel v-else-if="!state.game" :busy="state.thinking" :error="state.error" @start="newGame" />

    <div v-else class="game">
      <GameBoard
        :board="board!"
        :last-move="lastMove"
        :winning-line="winningLine"
        :human-color="state.game.humanColor"
        :interactive="myTurn && !state.thinking"
        :pending="state.pending"
        @play="play"
      />
      <GameStatus
        :game="state.game"
        :thinking="state.thinking"
        :last-ai="state.lastAi"
        :win-rate="humanWinRate"
        :error="state.error"
        @leave="leave"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import { useGame } from './composables/useGame';

// The page runs twice: on the server (SSR, no localStorage there) and in the browser.
const { state, myTurn, board, lastMove, winningLine, humanWinRate, resume, newGame, play, leave } = useGame({
  fetch: (input, init) => fetch(input, init), // a wrapper: window.fetch must not be called as deps.fetch()
  storage: import.meta.client ? window.localStorage : null,
});

onMounted(resume); // only in the browser: continue a saved game after a reload
</script>

<style>
body {
  margin: 0;
  font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  background: #f4f1ea;
  color: #222;
}
</style>

<style scoped>
.page {
  max-width: 900px;
  margin: 0 auto;
  padding: 16px;
}
h1 {
  margin: 0 0 16px;
  font-size: 1.6rem;
}
.game {
  display: flex;
  flex-wrap: wrap;
  gap: 24px;
  align-items: flex-start;
}
.muted {
  color: #777;
}
</style>
