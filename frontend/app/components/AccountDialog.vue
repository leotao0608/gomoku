<template>
  <!--
    The forms of an account, in a window over the page: sign in, sign up, change the password, delete.
    <dialog> with showModal() is the browser's own: it keeps the keyboard inside, and Esc closes it.
    The x and a click next to the window close it too.
    The names in autocomplete="..." tell password managers what each field is.
  -->
  <dialog
    ref="dialog"
    :aria-labelledby="titleId"
    @close="emit('close')"
    @pointerdown="onPress"
    @click="onClick"
  >
    <form v-if="form" :key="form" @submit.prevent="submit">
      <div class="top">
        <h2 :id="titleId">{{ TITLE[form] }}</h2>
        <button type="button" class="x" aria-label="Close" @click="dialog?.close()">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M5 5l14 14M19 5L5 19" />
          </svg>
        </button>
      </div>

      <template v-if="done">
        <p role="status">{{ done }}</p>
        <div class="buttons">
          <button type="button" class="main" @click="dialog?.close()">OK</button>
        </div>
      </template>

      <template v-else>
        <template v-if="form === 'login' || form === 'register'">
          <label>
            Username
            <input
              v-model="name"
              name="username"
              autocomplete="username"
              autocapitalize="none"
              spellcheck="false"
              required
              autofocus
              :pattern="form === 'register' ? '[A-Za-z0-9_\\-]{3,20}' : undefined"
              :title="form === 'register' ? NAME_RULE : undefined"
            />
            <span v-if="form === 'register'" class="muted">{{ NAME_RULE }}</span>
          </label>
        </template>
        <template v-else>
          <!-- not shown: lets a password manager know whose password this is -->
          <input class="hidden" name="username" autocomplete="username" :value="username" tabindex="-1" readonly />
          <p v-if="form === 'delete'">
            This deletes the account <b>{{ username }}</b> with all its games and its record. You can't undo it.
          </p>
        </template>

        <label v-if="form !== 'register'">
          {{ form === 'password' ? 'Current password' : 'Password' }}
          <input
            v-model="password"
            name="password"
            :type="fieldType"
            autocomplete="current-password"
            required
            :autofocus="form !== 'login'"
          />
        </label>
        <label v-if="form === 'register' || form === 'password'">
          {{ form === 'register' ? 'Password' : 'New password' }}
          <input
            v-model="newPassword"
            name="new-password"
            :type="fieldType"
            autocomplete="new-password"
            required
            minlength="8"
            maxlength="128"
          />
          <span class="muted">At least 8 characters.</span>
        </label>
        <label class="check"><input v-model="visible" type="checkbox" /> Show password</label>

        <template v-if="form === 'register'">
          <p class="muted">There is no way to reset a forgotten password, so keep it somewhere safe.</p>
          <p class="muted">Games you played as a guest stay in this browser's own list.</p>
        </template>
        <p v-if="error" class="error" role="alert">{{ error }}</p>

        <div class="buttons">
          <button type="submit" class="main" :class="{ danger: form === 'delete' }" :disabled="busy">
            {{ busy ? 'Please wait…' : ACTION[form] }}
          </button>
          <button type="button" @click="dialog?.close()">Cancel</button>
        </div>

        <p v-if="form === 'login'" class="other">
          No account yet? <button type="button" class="link" @click="emit('switch', 'register')">Sign up</button>
        </p>
        <p v-if="form === 'register'" class="other">
          Already have an account? <button type="button" class="link" @click="emit('switch', 'login')">Sign in</button>
        </p>
      </template>
    </form>
  </dialog>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { AccountForm } from '../composables/useAccount';

const props = defineProps<{
  form: AccountForm | null; // null: closed
  username: string | null;
  busy: boolean;
  error: string | null;
  done: string | null; // it worked: this text instead of the form
}>();
const emit = defineEmits<{
  close: [];
  switch: [form: AccountForm];
  login: [username: string, password: string];
  register: [username: string, password: string];
  password: [password: string, newPassword: string];
  delete: [password: string];
}>();

const TITLE: Record<AccountForm, string> = {
  login: 'Sign in',
  register: 'Sign up',
  password: 'Change password',
  delete: 'Delete account',
};
const ACTION: Record<AccountForm, string> = {
  login: 'Sign in',
  register: 'Sign up',
  password: 'Change password',
  delete: 'Delete for good',
};
const NAME_RULE = '3 to 20 letters, digits, "_" or "-".';

const dialog = ref<HTMLDialogElement | null>(null);
const titleId = useId();

// A click on the dark page around the window counts as a click on the <dialog> itself. It has to start
// there too: when you select text in a field, the mouse button may come up outside of the window.
let pressedOutside = false;
function onPress(e: PointerEvent): void {
  pressedOutside = e.target === dialog.value;
}
function onClick(e: MouseEvent): void {
  if (pressedOutside && e.target === dialog.value) dialog.value?.close();
}

const name = ref('');
const password = ref('');
const newPassword = ref('');
const visible = ref(false);
const fieldType = computed(() => (visible.value ? 'text' : 'password'));

function forgetPasswords(): void {
  password.value = '';
  newPassword.value = '';
  visible.value = false;
}
watch(
  () => props.form,
  (form) => {
    forgetPasswords(); // never keep them longer than needed
    if (!form) {
      name.value = '';
      dialog.value?.close();
    } else if (!dialog.value?.open) dialog.value?.showModal();
  },
  { flush: 'post' }, // after the form is on the page, so that the right field gets the cursor
);
watch(
  () => props.done,
  (done) => done && forgetPasswords(),
);

function submit(): void {
  if (props.form === 'login') emit('login', name.value, password.value);
  else if (props.form === 'register') emit('register', name.value, newPassword.value);
  else if (props.form === 'password') emit('password', password.value, newPassword.value);
  else if (props.form === 'delete') emit('delete', password.value);
}
</script>

<style scoped>
dialog {
  box-sizing: border-box;
  width: min(360px, calc(100vw - 32px));
  padding: 0; /* it is on the form: a click in the padding is not a click outside */
  border: none;
  border-radius: 12px;
  background: #fffdf8;
  color: #222;
  box-shadow: 0 10px 40px rgb(0 0 0 / 0.3);
}
dialog::backdrop {
  background: rgb(0 0 0 / 0.4);
}
form {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px;
}
.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
h2 {
  margin: 0;
  font-size: 1.25rem;
}
p {
  margin: 0;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-weight: 600;
}
label .muted {
  font-weight: 400;
}
input:not([type='checkbox']) {
  padding: 9px 10px;
  border: 1px solid #b9b0a0;
  border-radius: 8px;
  background: #fff;
  font: inherit;
  font-weight: 400;
  font-size: 1rem; /* smaller than 16px would make an iPhone zoom in */
}
label.check {
  flex-direction: row;
  align-items: center;
  gap: 6px;
  font-size: 0.9rem;
  font-weight: 400;
}
.hidden {
  display: none;
}
.buttons {
  display: flex;
  gap: 8px;
}
button {
  padding: 8px 16px;
  border: 1px solid #2b2b2b;
  border-radius: 8px;
  background: #fff;
  color: #222;
  font: inherit;
  cursor: pointer;
}
button.main {
  background: #2b2b2b;
  color: #fff;
}
button.danger {
  border-color: #b00020;
  background: #b00020;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button.link {
  padding: 0;
  border: none;
  background: none;
  text-decoration: underline;
}
button.x {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  margin: -8px -8px -8px 0; /* a large button, but the x itself lines up with the fields */
  padding: 0;
  border: none;
  background: none;
  color: #5c554a;
}
button.x:hover {
  background: #eee9dd;
  color: #222;
}
button:focus-visible,
input:focus-visible {
  outline: 2px solid #2b6cb0;
  outline-offset: 2px;
}
.other {
  font-size: 0.9rem;
}
.muted {
  color: #666;
  font-size: 0.85rem;
}
.error {
  color: #b00020;
}
</style>
