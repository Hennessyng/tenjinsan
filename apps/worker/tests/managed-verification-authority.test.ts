import { interpretationVerified } from "@reading-studio/generation"
import { afterEach, expect, it } from "vitest"
import { outlineContractFixture } from "./outline-contract-fixture.ts"

const fixtures: ReturnType<typeof outlineContractFixture>[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.close()
})

it.each(["questions", "outline", "lesson"] as const)(
  "does not finalize cached legacy %s work by treating old analysis as verified",
  (stage) => {
    // Given
    const fixture = outlineContractFixture()
    fixtures.push(fixture)
    const before = fixture.storage.sources.getSetup(fixture.job.setupRevisionId)
    // When / Then
    expect(() => interpretationVerified(fixture.storage, { ...fixture.job, stage })).toThrow(
      "route-re-review-required",
    )
    expect(fixture.storage.sources.getSetup(fixture.job.setupRevisionId)).toEqual(before)
    expect(fixture.storage.counts().attempts).toBe(0)
  },
)
