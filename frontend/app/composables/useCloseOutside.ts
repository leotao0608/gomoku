/**
 * A click on the dark page around an open <dialog> closes it. For the browser, that is a click on the
 * <dialog> itself, so the dialog must have no padding of its own.
 * The click has to start outside too: when you select text in a field, the mouse button may come up there.
 *
 * Usage:  <dialog ref="dialog" @pointerdown="onPress" @click="onClick">
 */
import type { Ref } from 'vue';

export function useCloseOutside(dialog: Ref<HTMLDialogElement | null>) {
  let pressedOutside = false;

  function onPress(e: PointerEvent): void {
    pressedOutside = e.target === dialog.value;
  }
  function onClick(e: MouseEvent): void {
    if (pressedOutside && e.target === dialog.value) dialog.value?.close();
  }
  return { onPress, onClick };
}
