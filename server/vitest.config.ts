import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
  define: {
    __TIDEPOOL_VERSION__: JSON.stringify('test'),
  },
});
