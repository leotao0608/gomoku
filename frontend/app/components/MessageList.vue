<template>
  <!-- "Messages": one row per conversation with the site's owner. The owner sees those of everybody. -->
  <section class="list">
    <div class="top">
      <h2>Messages</h2>
      <button type="button" class="back" @click="emit('close')">Back</button>
    </div>

    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="busy && !conversations" class="muted">Loading…</p>
    <p v-if="conversations && conversations.length === 0" class="muted">
      No messages yet.
      <template v-if="!admin">
        <button type="button" class="link" @click="emit('contact')">Write to us</button> and you will find the answer here.
      </template>
    </p>

    <ul v-else-if="conversations">
      <li v-for="c in conversations" :key="c.id">
        <button type="button" class="row" :class="{ unread: c.unread, done: admin && c.done }" :disabled="busy" @click="emit('show', c.id)">
          <span class="line">
            <span class="title">
              <template v-if="admin">{{ c.username ?? c.name ?? 'Guest' }}</template>
              <template v-else>{{ subject(c) }}</template>
            </span>
            <span v-if="admin && !c.username && c.name" class="muted small">guest</span>
            <span v-if="c.unread" class="new">New</span>
            <span v-if="admin && c.done" class="muted small">✓ Done</span>
          </span>
          <span class="text">{{ c.lastText }}</span>
          <span class="muted small">
            <template v-if="admin">{{ subject(c) }} · </template>{{ timeText(c.lastAt) }}
          </span>
        </button>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { timeText } from '../composables/timeText';
import { CATEGORY } from '../composables/useContact';
import type { ConversationSummary } from '../composables/useMessages';

defineProps<{
  conversations: ConversationSummary[] | null; // null: not loaded yet
  admin: boolean; // the site's owner?
  busy: boolean;
  error: string | null;
}>();
const emit = defineEmits<{ show: [id: string]; contact: []; close: [] }>();

const subject = ({ category }: ConversationSummary): string => (category ? `Bug: ${CATEGORY[category]}` : 'Contact');
</script>

<style scoped>
.list {
  display: flex;
  flex-direction: column;
  gap: 12px;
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
ul {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
button {
  border: 1px solid #2b2b2b;
  border-radius: 6px;
  background: #fff;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.back {
  padding: 6px 14px;
  font-size: 0.85rem;
}
.link {
  padding: 0;
  border: none;
  background: none;
  text-decoration: underline;
}
.row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 10px 14px;
  border: 2px solid #ddd6c8;
  border-radius: 12px;
  text-align: left;
}
.row:hover:not(:disabled) {
  border-color: #b9b0a0;
}
.row.done {
  background: #f7f4ec;
}
.line {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.title {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.unread .text {
  font-weight: 600;
}
.new {
  padding: 0 7px;
  border-radius: 9px;
  background: #b00020;
  color: #fff;
  font-size: 0.75rem;
  font-weight: 700;
  line-height: 18px;
}
button:focus-visible {
  outline: 3px solid #2b6cb0;
  outline-offset: 2px;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.muted {
  color: #666;
}
.small {
  font-size: 0.85rem;
}
.error {
  color: #b00020;
}
</style>
