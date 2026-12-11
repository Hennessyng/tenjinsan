import { defineConfig } from "@playwright/test"
import base from "../../playwright.config.ts"

export default defineConfig({
  ...base,
  testDir: ".",
  testMatch: ["**/task-31-deployed.spec.ts", "**/task-31-deployed-failures.spec.ts"],
  webServer: [],
})
