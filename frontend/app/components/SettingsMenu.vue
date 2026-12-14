<template>
  <!--
    The settings, behind a gear button at the top right of the page. The panel opens on click and closes
    on a second click, a click anywhere else, or Esc.
  -->
  <div ref="root" class="settings" @keydown.esc="close">
    <button
      type="button"
      class="gear"
      aria-label="Settings"
      :aria-expanded="open"
      :aria-controls="panelId"
      @click="open = !open"
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <!-- a gear: 8 teeth around a ring -->
        <path
          fill="currentColor"
          d="M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.03 7.03 0 0 0-1.63-.94l-.36-2.54A.5.5 0 0 0 13.89 2h-3.84a.5.5 0 0 0-.49.42l-.36 2.54c-.59.24-1.13.56-1.63.94l-2.39-.96a.5.5 0 0 0-.61.22L2.65 8.48a.5.5 0 0 0 .12.64l2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.3.61.22l2.39-.96c.5.38 1.04.7 1.63.94l.36 2.54c.04.24.25.42.49.42h3.84c.24 0 .45-.18.49-.42l.36-2.54c.59-.24 1.13-.56 1.63-.94l2.39.96c.22.08.48 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58ZM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z"
        />
      </svg>
    </button>

    <div v-show="open" :id="panelId" class="panel" role="group" aria-label="Settings">
      <ToggleSwitch v-model="numbers" label="Move numbers" />
      <ToggleSwitch v-model="sound" label="Sound">
        <!-- a small speaker: the box and cone, plus two sound waves -->
        <svg class="speaker" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path fill="currentColor" d="M3 9v6h4l5 4V5L7 9H3Z" />
          <path
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"
          />
        </svg>
      </ToggleSwitch>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue';

const numbers = defineModel<boolean>('numbers', { required: true });
const muted = defineModel<boolean>('muted', { required: true });
// the switch says "Sound on", the saved setting says "muted": one is the opposite of the other
const sound = computed({
  get: () => !muted.value,
  set: (on: boolean) => (muted.value = !on),
});

const open = ref(false);
const root = ref<HTMLElement | null>(null);
const panelId = useId();

function close(): void {
  open.value = false;
}
// a click outside the menu closes it
function onPointerDown(e: PointerEvent): void {
  if (open.value && root.value && !root.value.contains(e.target as Node)) close();
}
onMounted(() => document.addEventListener('pointerdown', onPointerDown));
onBeforeUnmount(() => document.removeEventListener('pointerdown', onPointerDown));
</script>

<style scoped>
.settings {
  position: relative;
}
.gear {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid #b9b0a0;
  border-radius: 8px;
  background: #fff;
  color: #5c554a;
  cursor: pointer;
}
.gear:hover,
.gear[aria-expanded='true'] {
  border-color: #5c554a;
  color: #222;
}
.gear:focus-visible {
  outline: 2px solid #2b6cb0;
  outline-offset: 2px;
}
.speaker {
  color: #5c554a;
}
.panel {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 30;
  min-width: 200px;
  padding: 6px 12px;
  border: 1px solid #ddd6c8;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.15);
}
</style>
