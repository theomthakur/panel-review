import { defineConfig } from '@playwright/test';

// "Ask the investigation" in a real browser, on its own ports so the app on
// :5173/:3001 keeps running. The server uses the scripted test model
// (ASK_MODEL=scripted) so the run is deterministic and needs no API key; the UI
// labels those answers "not live". Live answers need Anthropic credentials.
export default defineConfig({
  testDir: './e2e',
  testMatch: /ask\.spec\.ts/,
  timeout: 30_000,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5273', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  outputDir: './e2e/.results-ask',
  webServer: [
    { command: 'npx --prefix server tsx server/src/mock-sources.ts', env: { MOCK_PORT: '3102' }, url: 'http://localhost:3102/admin/state', reuseExistingServer: false, timeout: 60_000 },
    { command: 'npm --prefix server start', env: { PORT: '3101', ASK_MODEL: 'scripted', SOURCES_URL: 'http://localhost:3102' }, url: 'http://localhost:3101/api/ready', reuseExistingServer: false, timeout: 60_000 },
    { command: 'npm --prefix web run dev', env: { WEB_PORT: '5273', API_TARGET: 'http://localhost:3101' }, url: 'http://localhost:5273', reuseExistingServer: false, timeout: 60_000 },
  ],
});
