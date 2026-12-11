import { expect, it } from "vitest"
import { sourceViewerFixture } from "./testing/source-viewer-fixture.ts"

it("attributes legacy missing-model Anthropic drafts to the unchanged model-choice guard before consent", async () => {
  const fixture = await sourceViewerFixture()
  try {
    const response = await fetch(`${fixture.origin}/api/study-setup/revision-fixture`, {
      method: "POST",
      headers: { origin: fixture.origin, "content-type": "application/json" },
      body: JSON.stringify({ provider: "anthropic" }),
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "Unsupported model" })
    expect(fixture.storage.counts()).toMatchObject({ setups: 0, grants: 0, jobs: 0, attempts: 0 })
  } finally {
    await fixture.close()
  }
})
