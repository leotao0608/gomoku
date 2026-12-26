<template>
  <!-- "Exit this game?" Yes / No, in a window over the page. Esc and a click next to it mean No. -->
  <dialog
    ref="dialog"
    :aria-labelledby="`${id}-title`"
    :aria-describedby="`${id}-text`"
    @pointerdown="onPress"
    @click="onClick"
  >
    <div class="content">
      <h2 :id="`${id}-title`">Exit this game?</h2>
      <p :id="`${id}-text`">The game isn't finished. If you exit now, your progress won't be saved.</p>
      <div class="buttons">
        <button type="button" class="yes" @click="yes">Yes</button>
        <button type="button" autofocus @click="dialog?.close()">No</button>
      </div>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import { ref, useId } from 'vue';
import { useCloseOutside } from '../composables/useCloseOutside';

const emit = defineEmits<{ yes: [] }>();

const id = useId();
const dialog = ref<HTMLDialogElement | null>(null);
const { onPress, onClick } = useCloseOutside(dialog);

function yes(): void {
  dialog.value?.close();
  emit('yes');
}
// the parent opens it: <ExitDialog ref="question" />, then question.value.open()
defineExpose({ open: () => dialog.value?.showModal() });
</script>

<style scoped>
dialog {
  box-sizing: border-box;
  width: min(340px, calc(100vw - 32px));
  padding: 0; /* it is on .content: see useCloseOutside.ts */
  border: none;
  border-radius: 12px;
  background: #fffdf8;
  color: #222;
  box-shadow: 0 10px 40px rgb(0 0 0 / 0.3);
}
dialog::backdrop {
  background: rgb(0 0 0 / 0.4);
}
.content {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px;
}
h2 {
  margin: 0;
  font-size: 1.25rem;
}
p {
  margin: 0;
  line-height: 1.45;
}
.buttons {
  display: flex;
  gap: 8px;
}
button {
  min-width: 80px;
  padding: 8px 16px;
  border: 1px solid #2b2b2b;
  border-radius: 8px;
  background: #fff;
  color: #222;
  font: inherit;
  cursor: pointer;
}
button.yes {
  border-color: #b00020;
  background: #b00020;
  color: #fff;
}
button:focus-visible {
  outline: 2px solid #2b6cb0;
  outline-offset: 2px;
}
</style>
