<template>
  <!--
    "Contact me" and "Report a bug", in a window over the page. The x, Esc and a click next to the window
    close it; what you have written stays until it is sent, so a wrong click loses nothing.
  -->
  <dialog
    ref="dialog"
    :aria-labelledby="titleId"
    @close="onClosed"
    @pointerdown="onPress"
    @click="onClick"
  >
    <form v-if="form" :key="form" @submit.prevent="emit('send', { ...fields })">
      <button type="button" class="x" aria-label="Close" @click="emit('close')">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M5 5l14 14M19 5L5 19" />
        </svg>
      </button>

      <template v-if="sent">
        <h2 :id="titleId">Thank you!</h2>
        <p role="status">{{ thanks }}</p>
        <button type="button" class="main" autofocus @click="emit('close')">OK</button>
      </template>

      <template v-else-if="form === 'contact'">
        <div class="center">
          <h2 :id="titleId">Get in touch</h2>
          <button type="button" class="link" @click="emit('switch', 'bug')">Report a bug?</button>
        </div>
        <label class="beside">
          <span>Name<span class="star">*</span></span>
          <input v-model="fields.name" name="name" autocomplete="name" placeholder="Your name" required autofocus :maxlength="NAME_MAX" />
        </label>
        <label class="beside">
          <span>Email<span class="star">*</span></span>
          <input v-model="fields.email" type="email" name="email" autocomplete="email" placeholder="you@example.com" required />
        </label>
        <label>
          <span>Message<span class="star">*</span></span>
          <textarea v-model="fields.text" name="message" rows="7" placeholder="Write your message here" required :maxlength="TEXT_MAX" />
        </label>
        <p class="muted">Your name and email address are only used to answer you.</p>
      </template>

      <template v-else>
        <h2 :id="titleId" class="with-icon">
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            <!-- a bug: feelers, head, body with a line down its back, six legs -->
            <g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 4 7.5 2M15 4l1.5-2M8.5 8a3.5 3.5 0 0 1 7 0" />
              <path d="M7 9.5h10V15a5 5 0 0 1-10 0ZM12 9.5V20" />
              <path d="M7 11 3.5 9M7 14H3M7.6 17 4.5 19.5M17 11l3.5-2M17 14h4M16.4 17l3.1 2.5" />
            </g>
          </svg>
          Report a bug
        </h2>
        <label>
          Name
          <span class="optional">
            <input v-model="fields.name" name="name" autocomplete="name" placeholder="Your name" autofocus :maxlength="NAME_MAX" />
            <span class="muted">(optional)</span>
          </span>
        </label>
        <label>
          Email
          <span class="optional">
            <input v-model="fields.email" type="email" name="email" autocomplete="email" placeholder="you@example.com" />
            <span class="muted">(optional)</span>
          </span>
        </label>
        <label>
          <span>Bug category<span class="star">*</span></span>
          <select v-model="fields.category" name="category" required :class="{ empty: !fields.category }">
            <option value="" disabled hidden>Select a category</option>
            <option v-for="(text, value) in CATEGORY" :key="value" :value="value">{{ text }}</option>
          </select>
        </label>
        <label>
          <span>Short description<span class="star">*</span></span>
          <textarea v-model="fields.text" name="description" rows="5" required :maxlength="TEXT_MAX" />
        </label>
        <p class="muted">Your browser, the size of the window and the game you are in are sent along, to help find the bug.</p>
      </template>

      <template v-if="!sent">
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <button type="submit" class="main" :disabled="busy">
          {{ busy ? 'Sending…' : form === 'bug' ? 'Report bug' : 'Send message' }}
        </button>
        <p class="muted"><span class="star">*</span> Required fields</p>
      </template>
    </form>
  </dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, useId, watch } from 'vue';
import { useCloseOutside } from '../composables/useCloseOutside';
import { CATEGORY, NAME_MAX, TEXT_MAX } from '../composables/useContact';
import type { ContactForm, NewMessage } from '../composables/useContact';

const props = defineProps<{
  form: ContactForm | null; // null: closed
  username: string | null; // null: a guest
  busy: boolean;
  error: string | null;
  sent: boolean; // it worked: a thank-you instead of the form
}>();
const emit = defineEmits<{ close: []; switch: [form: ContactForm]; send: [message: NewMessage] }>();

const dialog = ref<HTMLDialogElement | null>(null);
const titleId = useId();
const { onPress, onClick } = useCloseOutside(dialog);

/** Closed by Esc or a click outside. The browser says so a moment later: it may be open again by then. */
function onClosed(): void {
  if (!dialog.value?.open) emit('close');
}

const fields = reactive<NewMessage>({ name: '', email: '', category: '', text: '' });

const thanks = computed(() => {
  if (props.username) return 'You will find the answer in "Messages", in the menu under your name.';
  return fields.email.trim() ? 'The answer will come by email.' : 'Your report has arrived.';
});

watch(
  () => [props.form, props.sent],
  () => {
    if (!props.form) dialog.value?.close();
    else if (!dialog.value?.open) dialog.value?.showModal();
    // the other form, or the thank-you: the browser looks for "autofocus" only when the window opens
    else dialog.value.querySelector<HTMLElement>('[autofocus]')?.focus();
  },
  { flush: 'post' }, // after the form is on the page
);
watch(
  () => props.sent,
  (sent) => {
    if (sent) return;
    // closed after sending: the next message starts empty (the name and the address stay)
    fields.category = '';
    fields.text = '';
  },
);
watch(
  () => props.username,
  (now, before) => {
    // somebody else is here now. Signed in: your name is a good start
    fields.name = now ?? '';
    if (before) Object.assign(fields, { email: '', category: '', text: '' });
  },
);
</script>

<style scoped>
dialog {
  box-sizing: border-box;
  width: min(420px, calc(100vw - 32px));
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
  position: relative; /* for the x */
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px;
}
h2 {
  margin: 0;
  font-size: 1.25rem;
}
.with-icon {
  display: flex;
  align-items: center;
  gap: 8px;
}
.center {
  text-align: center;
}
p {
  margin: 0;
  line-height: 1.45;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-weight: 600;
}
label.beside {
  flex-direction: row;
  align-items: center;
}
label.beside > span {
  flex: 0 0 64px;
}
label.beside > input {
  flex: 1;
}
.star {
  color: #b00020;
}
input,
select,
textarea {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  padding: 9px 10px;
  border: 1px solid #b9b0a0;
  border-radius: 8px;
  background: #fff;
  color: #222;
  font: inherit;
  font-weight: 400;
  font-size: 1rem; /* smaller than 16px would make an iPhone zoom in */
}
select {
  padding: 9px 6px; /* the browser adds 4px of its own */
}
textarea {
  min-height: 80px;
  resize: vertical;
}
::placeholder,
select.empty {
  color: #767676;
}
select.empty option {
  color: #222;
}
/* "(optional)" lies on the field's right end; the text of the field stops before it */
.optional {
  position: relative;
}
.optional input {
  padding-right: 88px;
}
.optional .muted {
  position: absolute;
  top: 50%;
  right: 12px;
  translate: 0 -50%;
  font-weight: 400;
  pointer-events: none;
}
button {
  border: 1px solid #2b2b2b;
  border-radius: 8px;
  background: #fff;
  color: #222;
  font: inherit;
  cursor: pointer;
}
button.main {
  padding: 10px 16px;
  background: #2b2b2b;
  color: #fff;
  font-weight: 600;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button.link {
  padding: 0;
  border: none;
  background: none;
  font-size: 0.9rem;
  text-decoration: underline;
}
button.x {
  position: absolute;
  top: 14px;
  right: 14px;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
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
input:focus-visible,
select:focus-visible,
textarea:focus-visible {
  outline: 2px solid #2b6cb0;
  outline-offset: 2px;
}
.muted {
  color: #666;
  font-size: 0.85rem;
}
.error {
  color: #b00020;
}
</style>
