import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173/cripon-edt/',
    viewport: { width: 1500, height: 950 },
    acceptDownloads: true,
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
  },
  webServer: {
    command: 'node tests/e2e/server.mjs',
    url: 'http://localhost:4173/cripon-edt/',
    reuseExistingServer: true,
  },
});
