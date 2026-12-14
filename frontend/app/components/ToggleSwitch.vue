<template>
  <!--
    One settings row: the text on the left, an on/off switch on the right. Only the switch flips it
    (clicking the text does nothing). The switch is a button that screen readers know as a "switch"
    (role + aria-checked), named by the text next to it (aria-labelledby); the knob slides to the right
    when on. Space / Enter flip it when it has keyboard focus (buttons do that by themselves).
    Usage:  <ToggleSwitch v-model="prefs.numbers" label="Move numbers" />
            anything between the tags (an icon) is shown after the text
  -->
  <div class="switch-row">
    <span :id="labelId" class="text">{{ label }}<slot /></span>
    <button type="button" role="switch" class="track" :aria-checked="on" :aria-labelledby="labelId" @click="on = !on">
      <span class="knob" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { useId } from 'vue';

defineProps<{ label: string }>();
const on = defineModel<boolean>({ required: true }); // v-model: the parent's value, flipped from here
const labelId = useId();
</script>

<style scoped>
.switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 4px;
}
.text {
  display: flex;
  align-items: center;
  gap: 6px;
}
.track {
  position: relative;
  flex: none;
  width: 40px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 11px;
  background: #cfc8ba;
  cursor: pointer;
  transition: background 0.2s;
}
.knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
  transition: transform 0.2s;
}
.track[aria-checked='true'] {
  background: #2f8f4e;
}
.track[aria-checked='true'] .knob {
  transform: translateX(18px); /* slides to the right: on */
}
.track:focus-visible {
  outline: 2px solid #2b6cb0;
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .track,
  .knob {
    transition: none;
  }
}
</style>
