import { expect, it } from "vitest"
import { createApp } from "./app.ts"

it("serves summary entry and saved-reader URLs from the ordinary built Studio without authoring POST routes", async () => {
  // Given
  const app = createApp({
    libraryOwnerId: "synthetic-library",
    studioAssets: {
      index: "<!doctype html><html><body><main>synthetic-studio-shell</main></body></html>",
      files: new Map(),
    },
    security: {
      trustedOrigins: ["http://localhost"],
      trustProxy: false,
      apiBodyBytes: 1024,
      loginBodyBytes: 1024,
      loginRateLimit: { attempts: 5, windowMs: 1000 },
      uploadBodyBytes: 1024,
    },
  })
  // When / Then
  for (const path of ["/sources/revision/summary", "/sources/revision/summary/setup-summary"]) {
    const response = await app.request(`http://localhost${path}`)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain("synthetic-studio-shell")
    expect(response.headers.get("cache-control")).toBe("private, no-store")
    const posted = await app.request(`http://localhost${path}`, {
      method: "POST",
      headers: { origin: "http://localhost", "content-type": "application/json" },
      body: "{}",
    })
    expect(posted.status).toBe(405)
  }
})
