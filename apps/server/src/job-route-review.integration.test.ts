import { expect, it } from "vitest"
import { ownerJobsFixture } from "./testing/owner-jobs-fixture.ts"

const reviewUrl = "/sources/revision-fixture/setup?studyId=study-fixture&editionId=edition-fixture"
async function legacyAttempt(unknown: boolean) {
  const prepared = await ownerJobsFixture("openrouter", false, true)
  const execution = prepared.fixture.storage.execution
  const now = new Date().toISOString()
  const job = execution.claimNextJob({
    token: "legacy-review",
    now,
    expiresAt: new Date(Date.now() + 120000).toISOString(),
  })
  if (job?.state !== "running") throw new TypeError("Missing legacy projection job")
  const lease = { jobId: job.id, token: job.lease.token, fence: job.lease.fence, now }
  execution.reserveAttempt({ ...lease, attemptId: "legacy-attempt", preparedAt: now })
  execution.markAttemptDispatching({ ...lease, attemptId: "legacy-attempt", dispatchedAt: now })
  if (unknown) execution.pauseUnknownProviderJob(lease)
  else {
    execution.recordAttemptReceipt({
      ...lease,
      attemptId: "legacy-attempt",
      receivedAt: now,
      responseBody: Buffer.from("synthetic old receipt"),
      usage: { kind: "known", inputTokens: 4, outputTokens: 2 },
    })
    execution.failProviderJob({ lease, code: "malformed-output", retryable: true })
  }
  const command = (action: string, fields: Readonly<Record<string, string>> = {}) =>
    fetch(`${prepared.fixture.origin}/api/study-jobs/${job.id}/${action}`, {
      method: "POST",
      headers: {
        cookie: prepared.cookie,
        origin: prepared.fixture.origin,
        "content-type": "application/json",
      },
      body: JSON.stringify({ expectedSetupRevisionId: job.setupRevisionId, ...fields }),
    })
  return { ...prepared, execution, job, command }
}

it("shows legacy paid retry as re-review-required and refuses it without mutating receipts or budget", async () => {
  // Given
  const prepared = await legacyAttempt(false)
  try {
    const saved = prepared.execution.getJob(prepared.job.id)
    const attempt = prepared.execution.getAttempt("legacy-attempt")
    // When
    const read = await fetch(`${prepared.fixture.origin}/api/study-jobs`)
    const body = await read.json()
    const retry = await prepared.command("retry")
    // Then
    expect({ projection: body.jobs[0], status: retry.status }).toMatchObject({
      projection: {
        state: "failed",
        canRetry: false,
        explanation: expect.stringContaining(reviewUrl),
      },
      status: 409,
    })
    expect(await retry.json()).toMatchObject({
      error: "route-re-review-required",
      transmission: "not-sent",
      reviewUrl,
    })
    expect(prepared.execution.getJob(prepared.job.id)).toEqual(saved)
    expect(prepared.execution.getAttempt("legacy-attempt")).toEqual(attempt)
    expect(prepared.execution.getRun(prepared.job.runId)?.reservedCalls).toBe(1)
  } finally {
    await prepared.fixture.close()
  }
})

it("blocks legacy unknown retry but retains explicit stop, unknown usage and spent allowance", async () => {
  // Given
  const prepared = await legacyAttempt(true)
  try {
    const saved = prepared.execution.getAttempt("legacy-attempt")
    // When
    const retry = await prepared.command("resolve", {
      choice: "retry-approved",
      confirmation: "retry-approved",
      reason: "Synthetic second-call request",
    })
    // Then
    expect(retry.status).toBe(409)
    expect(await retry.json()).toMatchObject({
      error: "route-re-review-required",
      transmission: "not-sent",
      reviewUrl,
    })
    expect(prepared.execution.getAttempt("legacy-attempt")).toEqual(saved)
    const stopped = await prepared.command("resolve", {
      choice: "stop-approved",
      confirmation: "stop-approved",
      reason: "Stop historical work without replay",
    })
    expect(stopped.status).toBe(200)
    expect(prepared.execution.getAttempt("legacy-attempt")).toMatchObject({
      state: "outcome_unknown",
      resolution: "stop-approved",
      usage: { kind: "unknown" },
    })
    expect(prepared.execution.getRun(prepared.job.runId)?.reservedCalls).toBe(1)
    expect(prepared.execution.listAttempts(prepared.job.runId)).toHaveLength(1)
  } finally {
    await prepared.fixture.close()
  }
})
