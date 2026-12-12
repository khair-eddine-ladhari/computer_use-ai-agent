import { defineConfig, devices } from "@playwright/test";

const BASE_URL = "http://127.0.0.1:3100";

export default defineConfig({
  testDir: "./tests/e2e",

  fullyParallel: false,
  workers: 1,
  retries: 0,

  reporter: "list",

  use: {
    baseURL: BASE_URL,

    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },

  projects: [
    {
      name: "chromium",

      use: {
        ...devices["Desktop Chrome"],

        viewport: {
          width: 1440,
          height: 900,
        },
      },
    },
  ],

  webServer: {
    command:
      "npm run start -- --hostname 127.0.0.1 --port 3100",

    url: BASE_URL,

    // Start a dedicated server for this test run.
    reuseExistingServer: false,

    timeout: 120_000,

    // Show server output in the test terminal.
    stdout: "pipe",
    stderr: "pipe",
  },
});