import { afterEach, expect, it } from "vitest"
import { ownerJobsFixture } from "./testing/owner-jobs-fixture.ts"

const fixtures: Awaited<ReturnType<typeof ownerJobsFixture>>[] = []
afterEach(async () => {
  for (const { fixture } of fixtures.splice(0)) await fixture.close()
})

it.each(["question-revision-conflict", "bank-incompatible"])(
  "exposes safe %s failure and retry eligibility through read-only progress",
  async (code) => {
    // Given
    const prepared = await ownerJobsFixture("chatgpt-subscription")
    fixtures.push(prepared)
    const { fixture } = prepared
    const execution = fixture.storage.execution
    const now = new Date().toISOString()
    const job = execution.claimNextJob({
      token: "progress",
      now,
      expiresAt: new Date(Date.now() + 120000).toISOString(),
    })
    if (job?.state !== "running") throw new TypeError("Synthetic claim missing")
    execution.failProviderJob({
      lease: { jobId: job.id, token: job.lease.token, fence: job.lease.fence, now },
      code,
      retryable: false,
    })
    const before = fixture.storage.counts()
    const saved = execution.getJob(job.id)
    // When
    const response = await fetch(`${fixture.origin}/api/study-jobs?setup=setup-jobs`)
    const again = await fetch(`${fixture.origin}/api/study-jobs?setup=setup-jobs`)
    // Then
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.jobs).toEqual([
      expect.objectContaining({
        state: "failed",
        stage: "analysis",
        failureCode: code,
        canRetry: false,
        attempts: 0,
      }),
    ])
    expect(await again.json()).toEqual(body)
    expect(fixture.storage.counts()).toEqual(before)
    expect(execution.getJob(job.id)).toEqual(saved)
  },
)
