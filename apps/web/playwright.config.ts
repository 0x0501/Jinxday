import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end suite. Runs against the dev server (`bun run dev`, port 3000) and the local
 * Postgres; every spec reseeds the database, so never point it at real data.
 *   bunx playwright test                 # desktop + mobile
 *   bunx playwright test --project=mobile
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: [['list']],
  outputDir: process.env.PW_OUTPUT_DIR ?? 'test-results',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    channel: 'chrome',
    locale: 'en-US',
    timezoneId: 'Asia/Shanghai',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    {
      name: 'mobile',
      use: {
        ...devices['Pixel 7'],
        channel: 'chrome',
        locale: 'en-US',
        timezoneId: 'Asia/Shanghai',
      },
    },
  ],
})
