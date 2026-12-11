import { queueQuestions } from "@reading-studio/generation/queue-questions"
import { afterEach, expect, it, vi } from "vitest"
import { questionHandoffFixture } from "./question-handoff-fixture.ts"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each(["not-scheduled", "queued", "running"] as const)(
  "reports questions %s after verified analysis, not an old failed analysis window",
  async (state) => {
    const fixture = await questionHandoffFixture()
    const { setup, grant, pipeline, storage, flow } = fixture
    try {
      pipeline.prepare(setup.id, grant.id)
      const window = storage.execution.listSetupJobs(setup.id)[0]
      if (window?.state !== "queued") throw new TypeError("Missing queued analysis window")
      storage.execution.appendJob({
        ...window,
        id: "old-analysis",
        state: "failed",
        error: { code: "input-limit", retryable: false },
      })
      const analysis = await fixture.completeAnalysis()
      expect(analysis.wholeBook?.phase).toBe("complete")
      if (state !== "not-scheduled") queueQuestions(storage, setup.id, grant.id, analysis)
      if (state === "running") {
        const claimed = storage.execution.claimNextJob({
          token: "synthetic-questions-lease",
          now: "2026-01-01T00:00:00Z",
          expiresAt: "2026-01-01T00:01:00Z",
        })
        expect(claimed?.stage).toBe("questions")
      }
      const before = storage.counts()
      const response = await flow.app.request(
        `http://127.0.0.1:8787/api/interview-readiness/${setup.studyId}`,
      )
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        kind: "progress",
        stage: "questions",
        state,
        reason: null,
      })
      expect(storage.counts()).toEqual(before)
      expect(flow.network).not.toHaveBeenCalled()
    } finally {
      await fixture.close()
    }
  },
)
