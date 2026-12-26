<template>
  <!--
    One conversation: what was written, and a field to answer. Everything in it was typed in by strangers,
    so it is only ever shown as text ({{ }}), never as HTML (v-html).
  -->
  <section class="thread">
    <div class="top">
      <h2>{{ title }}</h2>
      <button type="button" class="back" @click="emit('back')">Back</button>
    </div>

    <dl v-if="admin" class="info">
      <dt>From</dt>
      <dd>{{ sender }}</dd>
      <template v-if="conversation.email">
        <dt>Email</dt>
        <dd><a :href="mailto">{{ conversation.email }}</a></dd>
      </template>
      <template v-if="conversation.details">
        <dt>Details</dt>
        <dd class="details">{{ conversation.details }}</dd>
      </template>
    </dl>

    <ol>
      <li v-for="m in conversation.messages" :key="m.id" :class="{ mine: m.fromAdmin === admin }">
        <p class="text">{{ m.text }}</p>
        <p class="muted">{{ m.fromAdmin === admin ? 'You' : other }} · {{ timeText(m.createdAt) }}</p>
      </li>
    </ol>

    <form v-if="conversation.username" @submit.prevent="emit('reply', draft)">
      <label :for="fieldId">{{ admin ? 'Your answer' : 'Your message' }}</label>
      <textarea :id="fieldId" v-model="draft" rows="4" required :maxlength="TEXT_MAX" />
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="buttons">
        <button type="submit" class="main" :disabled="busy || !draft.trim()">Send</button>
        <button v-if="admin" type="button" :disabled="busy" @click="emit('done', !conversation.done)">{{ doneText }}</button>
      </div>
    </form>
    <template v-else>
      <p class="muted">
        A guest can't read answers here.
        <template v-if="conversation.email">Answer by <a :href="mailto">email</a>.</template>
        <template v-else>There is no email address either, so you can't answer.</template>
      </p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="buttons">
        <button type="button" :disabled="busy" @click="emit('done', !conversation.done)">{{ doneText }}</button>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { timeText } from '../composables/timeText';
import { CATEGORY, TEXT_MAX } from '../composables/useContact';
import type { Conversation } from '../composables/useMessages';

const props = defineProps<{
  conversation: Conversation;
  admin: boolean; // the site's owner?
  busy: boolean;
  error: string | null;
}>();
const emit = defineEmits<{ reply: [text: string]; done: [done: boolean]; back: [] }>();

const fieldId = useId();
const draft = ref('');
// the answer is in the conversation now (if sending fails, it stays in the field)
watch(
  () => props.conversation.messages.length,
  () => (draft.value = ''),
);

const title = computed(() => {
  const { category } = props.conversation;
  return category ? `Bug: ${CATEGORY[category]}` : 'Contact';
});
const other = computed(() => {
  const { username, name } = props.conversation;
  return props.admin ? (username ?? name ?? 'Guest') : 'DeepFive Gomoku';
});
const sender = computed(() => {
  const { username, name } = props.conversation;
  if (!username) return `${name ?? 'no name'} (guest)`;
  return name && name !== username ? `${name} (account: ${username})` : username;
});
const doneText = computed(() => (props.conversation.done ? 'Not done yet' : 'Mark as done'));

/** Opens your mail program. The address is what somebody typed in, so ? and & must not count as options. */
const mailto = computed(() => {
  const email = props.conversation.email ?? '';
  const at = email.lastIndexOf('@');
  const address = `${encodeURIComponent(email.slice(0, at))}@${encodeURIComponent(email.slice(at + 1))}`;
  return `mailto:${address}?subject=${encodeURIComponent('DeepFive Gomoku: your message')}`;
});
</script>

<style scoped>
.thread {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  max-width: 520px; /* as wide as the start screen */
}
.top {
  position: sticky; /* the title and "Back" stay when the rest scrolls */
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 4px;
  background: #f4f1ea; /* the page's color: what scrolls under it is hidden */
}
h2 {
  margin: 0;
  font-size: 1.25rem;
}
p {
  margin: 0;
}
.info {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 12px;
  margin: 0;
  padding: 12px 14px;
  border: 1px solid #d6cdbb;
  border-radius: 8px;
  background: #faf7f0;
  font-size: 0.9rem;
}
dt {
  color: #666;
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.details {
  color: #666;
  font-size: 0.85rem;
  white-space: pre-line;
}
ol {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
/* yours at the right, the other side's at the left */
li {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  align-self: flex-start;
  gap: 2px;
  max-width: 85%;
}
li.mine {
  align-items: flex-end;
  align-self: flex-end;
}
.text {
  padding: 9px 12px;
  border: 1px solid #ddd6c8;
  border-radius: 12px;
  background: #fff;
  line-height: 1.45;
  overflow-wrap: anywhere;
  white-space: pre-wrap; /* keep the line breaks */
}
.mine .text {
  border-color: #2b2b2b;
  background: #2b2b2b;
  color: #fff;
}
form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
label {
  font-weight: 600;
}
textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 60px;
  padding: 9px 10px;
  border: 1px solid #b9b0a0;
  border-radius: 8px;
  background: #fff;
  color: #222;
  font: inherit;
  font-size: 1rem; /* smaller than 16px would make an iPhone zoom in */
  resize: vertical;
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
button.back {
  padding: 6px 14px;
  border-radius: 6px;
  font-size: 0.85rem;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
a {
  color: #2b6cb0;
}
a:focus-visible,
button:focus-visible,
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
