import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { appSummaryFixture } from "./app-summary-fixture.ts"

const fixtures: Awaited<ReturnType<typeof appSummaryFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
it("uses ordinary managed-session authorization for app-summary-1 without inheriting strict synthetic-only dispatch", async () => {
  // Given: the boundary still opens only the registered synthetic RPC executable.
  const fixture = await appSummaryFixture()
  fixtures.push(fixture)
  const review = z
    .object({ setupId: z.string(), reviewBinding: z.string() })
    .parse((await fixture.draft()).body)
  await fixture.post(`/api/summaries/${fixture.normalization.id}/${review.setupId}`, {
    reviewBinding: review.reviewBinding,
    acknowledgeLimits: true,
    acknowledgeOmissions: true,
  })
  // When
  await fixture.run()
  // Then
  expect(fixture.session.session.mock.calls).toHaveLength(1)
  expect(fixture.session.session.mock.calls[0]?.[2]).toBe(false)
  expect(fixture.network).not.toHaveBeenCalled()
  expect(fixture.session.connect).not.toHaveBeenCalled()
})
