import { defineConfig } from 'vitest/config';

// The logic tests need no browser: useGame() gets a fake fetch and a fake localStorage.
export default defineConfig({
  test: {
    include: ['tests/**/*.spec.ts'],
    environment: 'node',
  },
});
