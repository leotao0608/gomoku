<template>
  <!-- a short message in the middle of the board; clicks go through it, and useReplay.ts takes it away again -->
  <div class="notice" role="status">It's not your turn.</div>
</template>

<style scoped>
.notice {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 10; /* above the stones */
  translate: -50% -50%;
  padding: 10px 18px;
  border-radius: 10px;
  background: rgb(43 43 43 / 0.92);
  box-shadow: 0 6px 24px rgb(0 0 0 / 0.3);
  color: #fff;
  font-weight: 600;
  white-space: nowrap;
  pointer-events: none;
  animation: appear 0.15s ease-out;
}
@keyframes appear {
  from {
    opacity: 0;
    scale: 0.94;
  }
}
@media (prefers-reduced-motion: reduce) {
  .notice {
    animation: none;
  }
}
</style>
