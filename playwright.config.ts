import { defineConfig, devices } from '@playwright/test'

// End-to-end smoke tests: the built app (vite preview) against three fake
// Takes v0.5 sites (scripts/fake-takes.ts). No relay: the Locker isn't
// covered here, its protocol has unit tests in src/worker.
//
//   bun run build && bun run test:e2e

const PORT = 4317

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI']
    ? [['list'], ['html', { open: 'never' }]]
    : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    ...devices['Pixel 7'],
  },
  webServer: [
    {
      command: 'bun scripts/fake-takes.ts',
      url: 'http://localhost:8701/.well-known/audetic.json',
      reuseExistingServer: !process.env['CI'],
    },
    {
      command: `bunx vite preview --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !process.env['CI'],
    },
  ],
})
