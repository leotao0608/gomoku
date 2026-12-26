<template>
  <!--
    Next to the settings button: "Sign in / Sign up" for guests, your name when you are signed in. A click
    on the name opens a menu: "My games" and "Messages", the account settings, and "Sign out". On a phone there is only
    room for an icon, or the first letter of the name.
  -->
  <div ref="root" class="account" @keydown.esc="open = false">
    <button v-if="!username" type="button" class="corner" aria-label="Sign in / Sign up" @click="choose('login')">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <!-- a person: head and shoulders -->
        <path fill="currentColor" d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.4-8 5.5V21h16v-1.5c0-3.1-3.6-5.5-8-5.5Z" />
      </svg>
      <span class="wide">Sign in / Sign up</span>
    </button>

    <template v-else>
      <button
        type="button"
        class="corner"
        :aria-label="`Account: ${username}${unread ? `, new messages: ${unread}` : ''}`"
        :aria-expanded="open"
        :aria-controls="panelId"
        @click="open = !open"
      >
        <span class="letter" aria-hidden="true">{{ username.charAt(0).toUpperCase() }}</span>
        <span class="wide name">{{ username }}</span>
        <span v-if="unread" class="new" aria-hidden="true">{{ unread }}</span>
      </button>
      <div v-show="open" :id="panelId" class="panel">
        <p class="who">Signed in as <b>{{ username }}</b></p>
        <div class="section">
          <button type="button" class="item" @click="showGames">My games</button>
          <button type="button" class="item" @click="showMessages">
            Messages <span v-if="unread" class="new">{{ unread }}<span class="sr-only"> new</span></span>
          </button>
        </div>
        <div class="section">
          <button type="button" class="item" @click="choose('password')">Change password</button>
          <button type="button" class="item danger" @click="choose('delete')">Delete account</button>
        </div>
        <div class="section">
          <button type="button" class="item" :disabled="busy" @click="emit('logout')">Sign out</button>
          <p v-if="error" class="error" role="alert">{{ error }}</p>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import type { AccountForm } from '../composables/useAccount';

const props = defineProps<{
  username: string | null; // null: a guest
  unread: number; // conversations with something new
  busy: boolean;
  error: string | null;
}>();
const emit = defineEmits<{ games: []; messages: []; open: [form: AccountForm]; logout: [] }>();

const open = ref(false);
const root = ref<HTMLElement | null>(null);
const panelId = useId();

watch(
  () => props.username,
  () => (open.value = false),
);
/** The forms open in their own window (AccountDialog.vue). */
function choose(form: AccountForm): void {
  open.value = false;
  emit('open', form);
}
function showGames(): void {
  open.value = false;
  emit('games');
}
function showMessages(): void {
  open.value = false;
  emit('messages');
}
// a click outside the menu closes it
function onPointerDown(e: PointerEvent): void {
  if (open.value && !root.value?.contains(e.target as Node)) open.value = false;
}
onMounted(() => document.addEventListener('pointerdown', onPointerDown));
onBeforeUnmount(() => document.removeEventListener('pointerdown', onPointerDown));
</script>

<style scoped>
.account {
  position: relative;
}
/* the same look as the settings button next to it */
.corner {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 12px 0 8px;
  border: 1px solid #b9b0a0;
  border-radius: 8px;
  background: #fff;
  color: #5c554a;
  font: inherit;
  font-size: 0.9rem;
  cursor: pointer;
}
.corner:hover,
.corner[aria-expanded='true'] {
  border-color: #5c554a;
  color: #222;
}
button:focus-visible {
  outline: 2px solid #2b6cb0;
  outline-offset: 2px;
}
.letter {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: #2b2b2b;
  color: #fff;
  font-size: 0.8rem;
  font-weight: 700;
}
.name {
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* how many conversations have something new */
.new {
  display: inline-block;
  box-sizing: border-box;
  min-width: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: #b00020;
  color: #fff;
  font-size: 0.75rem;
  font-weight: 700;
  line-height: 18px;
  text-align: center;
}
.corner > .new {
  position: absolute; /* on the button's corner */
  top: -8px;
  right: -8px;
}
/* hidden from the eye, but still there for screen readers */
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.panel {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 30;
  min-width: 190px;
  padding: 10px 14px;
  border: 1px solid #ddd6c8;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.15);
  text-align: left;
  font-size: 0.9rem;
}
p {
  margin: 0;
}
.who {
  color: #666;
}
.item {
  display: block;
  width: 100%;
  padding: 7px 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.item:hover:enabled {
  text-decoration: underline;
}
.item:disabled {
  opacity: 0.45;
  cursor: default;
}
.item.danger {
  color: #b00020;
}
.section {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid #ddd6c8;
}
.error {
  color: #b00020;
}
/* the title needs the room: only the icon or the letter */
@media (max-width: 700px) {
  .corner {
    width: 36px;
    padding: 0;
  }
  .wide {
    display: none;
  }
}
</style>
