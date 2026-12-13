<template>
  <form class="setup" @submit.prevent="emit('start', color, opponent)">
    <fieldset>
      <legend>Your stones</legend>
      <label><input v-model="color" type="radio" value="black" /> Black (you move first)</label>
      <label><input v-model="color" type="radio" value="white" /> White (the AI moves first)</label>
    </fieldset>

    <fieldset>
      <legend>Opponent</legend>
      <label><input v-model="opponent" type="radio" value="strong" /> Strong: neural network + MCTS</label>
      <label><input v-model="opponent" type="radio" value="weak" /> Weak: MinMax, depth 2</label>
    </fieldset>

    <button type="submit" :disabled="busy">{{ busy ? 'Starting…' : 'Start game' }}</button>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </form>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import type { Color, OpponentKind } from '../composables/useGame';

defineProps<{ busy: boolean; error: string | null }>();
const emit = defineEmits<{ start: [color: Color, opponent: OpponentKind] }>();

const color = ref<Color>('black');
const opponent = ref<OpponentKind>('strong');
</script>

<style scoped>
.setup {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-width: 380px;
}
fieldset {
  border: 1px solid #ccc;
  border-radius: 8px;
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: #fff;
}
legend {
  font-weight: 600;
  padding: 0 4px;
}
button {
  align-self: flex-start;
  padding: 8px 20px;
  font-size: 1rem;
  border: none;
  border-radius: 6px;
  background: #2b2b2b;
  color: #fff;
  cursor: pointer;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.error {
  color: #b00020;
  margin: 0;
}
</style>
