import { defineConfig } from "@playwright/test"

export default defineConfig({
  testDir: ".",
  testMatch: "ten27-*.spec.ts",
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: "list",
  outputDir: "../../.sisyphus/runs/TEN-27/playwright-results",
  use: { browserName: "chromium", trace: "retain-on-failure" },
})
