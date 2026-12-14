<template>
  <!--
    A small (i) button; its popup ("tooltip") holds technical details, so the page itself stays short.
    Usage:  <InfoTip label="About the strong AI">Text, <b>bold</b>, ...</InfoTip>
            longer texts: several <span class="para">...</span>, each one a short paragraph
    The text goes between the tags: that's a "slot", the parent fills it in.

    It opens three ways, because not everyone has a mouse:
      mouse     hover over the (i)                  -> open while the mouse is over it (or the popup)
      touch     tap the (i); tap anywhere else       -> open / close (phones have no hover)
      keyboard  Tab onto the (i); Esc or Tab away    -> open / close
  -->
  <span ref="root" class="infotip" @pointerenter="onEnter" @pointerleave="onLeave" @keydown.esc="close">
    <button
      type="button"
      class="icon"
      :aria-label="label"
      :aria-expanded="open"
      :aria-describedby="open ? id : undefined"
      @click="pinned = !pinned"
      @focus="onFocus"
      @blur="keyboard = false"
    >
      i
    </button>
    <span v-show="open" :id="id" ref="bubble" role="tooltip" class="bubble" :style="{ translate: `${shift}px 0`, '--shift': `${shift}px` }">
      <slot />
    </span>
  </span>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';

// label: what a screen reader says for the button, e.g. "About the strong AI"
defineProps<{ label: string }>();

const id = useId(); // a unique id (the same on the server and in the browser), links button and popup

// three independent reasons to be open; any one is enough
const hovered = ref(false); // the mouse is over the (i) or the popup
const keyboard = ref(false); // focused with the keyboard (Tab)
const pinned = ref(false); // clicked / tapped open
const open = computed(() => hovered.value || keyboard.value || pinned.value);

let leaveTimer: ReturnType<typeof setTimeout> | undefined;

function onEnter(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return; // a finger "enters" on every tap: that's handled by click
  clearTimeout(leaveTimer);
  hovered.value = true;
}
function onLeave(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return;
  // a short delay, so moving the mouse across the small gap to the popup doesn't close it
  leaveTimer = setTimeout(() => (hovered.value = false), 150);
}
function onFocus(e: FocusEvent) {
  // :focus-visible = the browser thinks the focus should be shown, i.e. it came from the keyboard
  // (a mouse click also focuses a button, but then the click opens it)
  keyboard.value = (e.target as HTMLElement).matches(':focus-visible');
}
function close() {
  hovered.value = keyboard.value = pinned.value = false;
}

// a tap or click anywhere outside closes a pinned popup
const root = ref<HTMLElement | null>(null);
function onDocumentPointerDown(e: PointerEvent) {
  if (pinned.value && root.value && !root.value.contains(e.target as Node)) pinned.value = false;
}
onMounted(() => document.addEventListener('pointerdown', onDocumentPointerDown));
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown);
  clearTimeout(leaveTimer);
});

// keep the popup on the screen: it opens to the left of the (i); if that would go past the left edge
// (e.g. an (i) in the middle of a phone screen), move it right by the missing amount
const bubble = ref<HTMLElement | null>(null);
const shift = ref(0);
watch(open, async (isOpen) => {
  shift.value = 0;
  if (!isOpen) return;
  await nextTick(); // wait until it's shown, so it has a size
  const left = bubble.value?.getBoundingClientRect().left ?? 0;
  const margin = 8;
  if (left < margin) shift.value = margin - left;
});
</script>

<style scoped>
.infotip {
  position: relative;
  display: inline-flex;
}
.icon {
  width: 16px;
  height: 16px;
  padding: 0;
  border: 1.5px solid #8a8172;
  border-radius: 50%;
  background: #fff;
  color: #5c554a;
  font: italic 700 10px/1 Georgia, 'Times New Roman', serif;
  cursor: pointer; /* the normal hand, not the "help" question mark */
}
.icon:hover,
.icon[aria-expanded='true'] {
  border-color: #2b2b2b;
  color: #2b2b2b;
}
.icon:focus-visible {
  outline: 3px solid #2b6cb0;
  outline-offset: 2px;
}
.bubble {
  position: absolute;
  top: calc(100% + 8px);
  right: -6px; /* opens to the left: the (i) icons sit at the right of what they explain */
  z-index: 20;
  width: max-content;
  max-width: min(300px, calc(100vw - 16px));
  padding: 10px 12px;
  border-radius: 8px;
  background: #2b2b2b;
  color: #f4f1ea;
  font-size: 0.85rem;
  font-weight: 400;
  line-height: 1.45;
  text-align: left;
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.2);
}
/* longer texts: <span class="para">...</span> blocks with a little space between them
   (:slotted = style the parent's content that was put into the slot) */
.bubble :slotted(.para) {
  display: block;
}
.bubble :slotted(.para + .para) {
  margin-top: 6px;
}
/* a little arrow pointing at the (i) */
.bubble::before {
  content: '';
  position: absolute;
  top: -5px;
  right: 9px;
  width: 10px;
  height: 10px;
  background: inherit;
  transform: rotate(45deg);
  translate: calc(var(--shift, 0px) * -1) 0; /* stays at the (i) when the popup was moved */
}
</style>
