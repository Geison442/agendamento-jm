import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tools",
  testMatch: "agenda.spark.browser.test.mjs",
  workers: 1,
  timeout: 75000,
  use: {
    ...devices["Desktop Edge"],
    channel: "msedge",
    baseURL: "http://127.0.0.1:4173",
    actionTimeout: 15000,
    trace: "off",
    screenshot: "off",
    video: "off"
  },
  webServer: {
    command: "node tools/local-site.mjs",
    url: "http://127.0.0.1:4173/",
    reuseExistingServer: false
  }
});
