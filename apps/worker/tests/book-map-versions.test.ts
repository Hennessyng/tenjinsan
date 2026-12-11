import { afterEach, expect, it } from "vitest"
import {
  completeWholeBook,
  WholeBookAdapter,
  wholeBookFixture,
  wholeBookWorker,
} from "./whole-book-fixture.ts"

const fixtures: Awaited<ReturnType<typeof wholeBookFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
})

it.each(["prompt", "schema", "settings"] as const)(
  "preserves immutable analysis and requires current review when approved %s changes",
  async (change) => {
    // Given
    const fixture = await wholeBookFixture()
    fixtures.push(fixture)
    const adapter = new WholeBookAdapter()
    const original = await completeWholeBook(fixture, adapter)
    const before = original.analysis
    const setup = fixture.storage.sources.getSetup("setup-whole")
    const grant = fixture.storage.sources.getGrant("grant-whole")
    if (!setup || !grant) throw new TypeError("Missing reviewed fixture")
    const changed = fixture.storage.sources.appendSetup({
      record: {
        ...setup,
        id: "setup-version",
        analysis: {
          ...setup.analysis,
          analysisPromptVersion:
            change === "prompt" ? "unsupported-prompt" : setup.analysis.analysisPromptVersion,
          analysisSchemaVersion:
            change === "schema" ? "unsupported-schema" : setup.analysis.analysisSchemaVersion,
          settings: {
            ...setup.analysis.settings,
            maxOutputTokens: change === "settings" ? 500 : setup.analysis.settings.maxOutputTokens,
          },
        },
      },
      parentRevisionId: setup.id,
    })
    fixture.storage.sources.appendGrant({
      ...grant,
      id: "grant-version",
      setupRevisionId: changed.id,
    })
    const revised = wholeBookWorker(fixture, adapter)
    // When / Then
    if (change === "settings") {
      expect(revised.pipeline.prepare(changed.id, "grant-version").status).toBe("partial")
      for (let step = 0; step < 64 && (await revised.worker.runNext()).kind !== "idle"; step++)
        revised.pipeline.prepare(changed.id, "grant-version")
      const after = revised.pipeline.prepare(changed.id, "grant-version")
      expect(after.status).toBe("successful")
      expect(after.id).not.toBe(before.id)
      expect(after.cacheKey).not.toBe(before.cacheKey)
      expect(adapter.requests).toHaveLength(8)
    } else {
      const jobs = fixture.storage.execution.listOwnerJobs("owner-1")
      const receipts = jobs.flatMap((job) =>
        fixture.storage.execution
          .listAttempts(job.runId)
          .map((attempt) => fixture.storage.execution.getAttemptReceipt(attempt.id)),
      )
      expect(() => revised.pipeline.prepare(changed.id, "grant-version")).toThrow(
        "route-re-review-required",
      )
      expect(fixture.storage.execution.listOwnerJobs("owner-1")).toEqual(jobs)
      expect(
        jobs.flatMap((job) =>
          fixture.storage.execution
            .listAttempts(job.runId)
            .map((attempt) => fixture.storage.execution.getAttemptReceipt(attempt.id)),
        ),
      ).toEqual(receipts)
      expect(adapter.requests).toHaveLength(4)
    }
    expect(fixture.storage.workflow.getAnalysis(before.id)).toEqual(before)
  },
)
