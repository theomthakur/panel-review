import { defineConfig } from '@playwright/test';

// Runs both scenarios in a real browser against the real server and web app.
// `npm run e2e` starts both via `npm run dev` unless they're already running.
export default defineConfig({
  testDir: './e2e',
  testIgnore: /ask\.spec\.ts/, // run by playwright.ask.config.ts on its own ports
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  outputDir: './e2e/.results',
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173/api/ready',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
