import { defineConfig } from '@playwright/test';

const PERF_SPECS = '**/canvas-runtime-performance.spec.ts';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  timeout: 30_000,
  retries: 1,
  use: {
    browserName: 'chromium',
    headless: true,
  },
  reporter: 'list',
  projects: [
    { name: 'default', testIgnore: PERF_SPECS },
    // Frame-timing budgets are meaningless while other workers saturate the CPU
    { name: 'perf', testMatch: PERF_SPECS, dependencies: ['default'] },
  ],
});
