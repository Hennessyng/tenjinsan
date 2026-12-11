import { expect, it } from "vitest"
import { generationFixture, generationWorker } from "./managed-generation-fixture.ts"

it("pauses an unknown section attempt across lease expiry without another call", async () => {
  // Given
  const { flow } = await generationFixture()
  const before = (await flow.requests()).length
  // When
  const first = await flow.invoke({ fixtureTransport: "disconnect" })
  expect(first).toMatchObject({
    kind: "provider",
    job: { state: "paused", reason: "outcome_unknown" },
  })
  if (first.kind !== "provider") throw new TypeError("Missing unknown section")
  await flow.reopen()
  const restarted = await generationWorker(flow, {
    clock: () => new Date(Date.now() + 120001),
  }).runNext()
  // Then
  expect(restarted.kind).toBe("idle")
  expect(flow.storage.execution.listAttempts(first.job.runId)).toMatchObject([
    { state: "outcome_unknown", resolution: "awaiting-owner", usage: { kind: "unknown" } },
  ])
  expect(flow.storage.execution.getRun(first.job.runId)?.reservedCalls).toBe(1)
  expect(await flow.requests()).toHaveLength(before + 1)
  expect(flow.storage.counts().lessons).toBe(0)
  expect(flow.network).not.toHaveBeenCalled()
})
