import { defineConfig, devices } from '@playwright/test'

/**
 * E2E configuration for the in-memory harness.
 * ------------------------------------------------------------------
 * Boots tests/e2e/support/test-server.mjs, which serves the real built
 * frontend (dist/) and implements the API contract in memory, reusing the
 * real server/httpSecurity.js for cookies + CSRF.
 *
 * Use this when the native SQLite addon cannot load in the environment
 * (the production server would crash on startup there).
 *
 *   npm run build && npm run test:e2e:harness
 */
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: /.*\.spec\.js$/,
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  timeout: 45_000,
  expect: { timeout: 10_000 },

  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    serviceWorkers: 'block'
  },

  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],

  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'node tests/e2e/support/test-server.mjs',
        url: 'http://127.0.0.1:4173/api/health',
        reuseExistingServer: true,
        timeout: 60_000,
        env: { E2E_PORT: '4173' }
      }
})
