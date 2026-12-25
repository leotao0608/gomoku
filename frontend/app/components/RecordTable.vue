<template>
  <!-- how often you won, lost and drew, per level of the AI (only for accounts) -->
  <table>
    <caption>
      Your record
    </caption>
    <thead>
      <tr>
        <td />
        <th scope="col">Won</th>
        <th scope="col">Lost</th>
        <th scope="col">Draw</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="line in record" :key="line.opponent">
        <th scope="row">{{ LEVEL[line.opponent] }}</th>
        <td :class="{ won: line.won }">{{ line.won }}</td>
        <td :class="{ lost: line.lost }">{{ line.lost }}</td>
        <td>{{ line.drawn }}</td>
      </tr>
    </tbody>
  </table>
</template>

<script setup lang="ts">
import { LEVEL } from '../composables/useMyGames';
import type { LevelRecord } from '../composables/useMyGames';

defineProps<{ record: LevelRecord[] }>();
</script>

<style scoped>
table {
  width: 100%;
  padding: 10px 14px;
  border: 1px solid #ddd6c8;
  border-radius: 12px;
  background: #fff;
}
caption {
  margin-bottom: 8px;
  font-weight: 600;
  text-align: left;
}
th,
td {
  padding: 3px 0;
  text-align: right;
  font-variant-numeric: tabular-nums; /* all digits equally wide: straight columns */
}
thead th {
  color: #666;
  font-size: 0.85rem;
  font-weight: 400;
}
tbody th {
  text-align: left;
  font-weight: 400;
}
.won {
  color: #1a7f37;
  font-weight: 700;
}
.lost {
  color: #b00020;
  font-weight: 700;
}
</style>
