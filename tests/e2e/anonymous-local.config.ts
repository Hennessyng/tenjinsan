import { defineConfig } from "@playwright/test"
import base from "../../playwright.config.ts"

export default defineConfig({
  ...base,
  testDir: import.meta.dirname,
  webServer: {
    ...base.webServer,
    command: "bun run dev -- --host 127.0.0.1 --port 4173",
    url: "http://127.0.0.1:4173/",
    reuseExistingServer: true,
  },
})
