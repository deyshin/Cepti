import { defineConfig } from '@playwright/test';

// End-to-end tests load the built, unpacked extension into Chromium and drive
// it against the pages in fixtures/. Build first: `npm run test:e2e` does both.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  // Every test starts its own browser profile with the extension loaded.
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list']],
  use: {
    trace: 'off',
  },
});
