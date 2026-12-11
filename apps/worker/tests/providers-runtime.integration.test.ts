import { afterEach, expect, it, vi } from "vitest"
import { managedProviderFixture } from "./managed-provider-fixture.ts"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it("executes a managed structured stage through the persisted worker claim", async () => {
  // Given
  const flow = await managedProviderFixture()
  await flow.respond({ answer: "ok" })
  try {
    // When
    const result = await flow.worker.runNext()
    // Then
    expect(result).toMatchObject({ kind: "provider", job: { state: "completed" } })
    expect(await flow.requests()).toHaveLength(1)
    expect(flow.storage.execution.listAttempts(flow.queued.runId)).toHaveLength(1)
  } finally {
    await flow.close()
  }
})
