import { resolve } from "node:path"
import { defineConfig, devices } from "@playwright/test"

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: ["summary-normal-app.spec.ts", "summary-response.spec.ts"],
  workers: 1,
  retries: 0,
  timeout: 90000,
  forbidOnly: true,
  reporter: "list",
  outputDir: resolve(".sisyphus/runs/TEN-30/normal-app-results"),
  use: { ...devices["Desktop Chrome"], trace: "off" },
})
