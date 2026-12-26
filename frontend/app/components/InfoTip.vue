<template>
  <!--
    A small (i) button; its popup ("tooltip") holds technical details, so the page itself stays short.
    Usage:  <InfoTip label="About the hard AI">Text, <b>bold</b>, ...</InfoTip>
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
    <!-- popover: the browser draws it above everything else, so no frame around the (i) can cut it off -->
    <span
      v-show="open"
      :id="id"
      ref="bubble"
      popover="manual"
      role="tooltip"
      class="bubble"
      :class="{ above: place.above }"
      :style="{ left: `${place.left}px`, top: `${place.top}px`, '--arrow': `${place.arrow}px` }"
    >
      <slot />
    </span>
  </span>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useId, watch } from 'vue';

// label: what a screen reader says for the button, e.g. "About the hard AI"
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
onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown);
  // the popup has a fixed place in the window: when the (i) moves away from it, close it
  // (true: scroll events don't "bubble" up, but the document can catch them on the way down)
  document.addEventListener('scroll', onDocumentScroll, true);
  window.addEventListener('resize', close);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown);
  document.removeEventListener('scroll', onDocumentScroll, true);
  window.removeEventListener('resize', close);
  clearTimeout(leaveTimer);
});
function onDocumentScroll(e: Event) {
  if (open.value && root.value && (e.target as Node).contains(root.value)) close();
}

// Where the popup goes, in window coordinates. It opens below the (i) and to the left, because the (i)
// icons sit at the right of what they explain. It never leaves the window: it moves right if there is no
// room at the left, and goes above the (i) if there is more room than below.
const MARGIN = 8; // to the window's edges, and to the (i)
const bubble = ref<HTMLElement | null>(null);
const place = reactive({ left: 0, top: 0, above: false, arrow: 0 });
watch(open, async (isOpen) => {
  if (!isOpen) return bubble.value?.hidePopover();
  await nextTick(); // v-show has to be done with it first
  if (!bubble.value || !root.value) return;
  bubble.value.showPopover(); // now it has a size
  const icon = root.value.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = bubble.value;
  place.left = Math.max(MARGIN, Math.min(icon.right + 6, window.innerWidth - MARGIN) - width);
  const below = icon.bottom + MARGIN;
  place.above = below + height > window.innerHeight - MARGIN && icon.top > window.innerHeight - icon.bottom;
  const top = place.above ? icon.top - MARGIN - height : below;
  place.top = Math.max(MARGIN, Math.min(top, window.innerHeight - MARGIN - height));
  place.arrow = icon.left + icon.width / 2 - place.left; // the arrow points at the middle of the (i)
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
  position: fixed;
  inset: auto; /* the browser would put a popover in the middle of the window */
  box-sizing: border-box;
  width: max-content;
  max-width: min(300px, calc(100vw - 16px));
  margin: 0;
  padding: 10px 12px;
  border: none;
  overflow: visible; /* for the arrow */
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
  left: calc(var(--arrow, 0px) - 5px);
  width: 10px;
  height: 10px;
  background: inherit;
  transform: rotate(45deg);
}
.bubble.above::before {
  top: auto;
  bottom: -5px;
}
</style>
