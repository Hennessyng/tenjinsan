import { rmSync } from "node:fs"
import { contentDigest, Job } from "@reading-studio/contracts"
import { expect, it } from "vitest"
import { bookMapFixture, FixtureAdapter, fixtureWorker } from "./book-map-fixture.ts"

it("retains an old chapter receipt while refusing legacy execution without dispatch or mutation", async () => {
  const fixture = bookMapFixture()
  try {
    const setup = fixture.storage.sources.getSetup("setup-1")
    const grant = fixture.storage.sources.getGrant("grant-1")
    if (!setup || !grant) throw new TypeError("Missing historical book fixture")
    const inputRevisionId = fixture.storage.workflow.ensureAnalysisInput(setup.id)
    fixture.storage.execution.appendRun({
      id: "history-run",
      inputRevisionId,
      budget: { maxCalls: 1 },
      reservedCalls: 0,
      state: "running",
    })
    fixture.storage.execution.appendJob(
      Job.parse({
        id: "history-job",
        runId: "history-run",
        inputRevisionId,
        setupRevisionId: setup.id,
        provider: setup.analysis.provider,
        model: setup.analysis.model,
        promptVersion: setup.analysis.analysisPromptVersion,
        schemaVersion: setup.analysis.analysisSchemaVersion,
        grant,
        stage: "analysis",
        checkpoint: null,
        cancellationRequested: false,
        state: "queued",
        usage: { kind: "known", inputTokens: 0, outputTokens: 0 },
      }),
    )
    const now = "2026-09-23T00:00:00Z"
    const job = fixture.storage.execution.claimNextJob({
      token: "history",
      now,
      expiresAt: "2026-09-23T00:10:00Z",
    })
    if (job?.state !== "running") throw new TypeError("Missing historical seed claim")
    const lease = { jobId: job.id, token: job.lease.token, fence: job.lease.fence, now }
    fixture.storage.execution.reserveAttempt({
      ...lease,
      attemptId: "history-receipt",
      preparedAt: now,
    })
    fixture.storage.execution.markAttemptDispatching({
      ...lease,
      attemptId: "history-receipt",
      dispatchedAt: now,
    })
    fixture.storage.execution.recordAttemptReceipt({
      ...lease,
      attemptId: "history-receipt",
      receivedAt: now,
      responseBody: Buffer.from("Synthetic historical receipt"),
      usage: { kind: "unknown" },
    })
    fixture.storage.execution.completeJob({
      ...lease,
      resultHash: contentDigest("historical checkpoint"),
    })
    const before = {
      counts: fixture.storage.counts(),
      jobs: fixture.storage.execution.listOwnerJobs("owner-1"),
      receipt: fixture.storage.execution.getAttemptReceipt("history-receipt"),
      attempt: fixture.storage.execution.getAttempt("history-receipt"),
    }
    const adapter = new FixtureAdapter()
    const legacy = fixtureWorker(fixture.storage, adapter)
    expect(() => legacy.pipeline.prepare(setup.id, grant.id)).toThrow("route-re-review-required")
    expect((await legacy.worker.runNext()).kind).toBe("idle")
    expect(adapter.requests).toEqual([])
    expect(fixture.storage.counts()).toEqual(before.counts)
    expect(fixture.storage.execution.listOwnerJobs("owner-1")).toEqual(before.jobs)
    expect(fixture.storage.execution.getAttemptReceipt("history-receipt")).toEqual(before.receipt)
    expect(fixture.storage.execution.getAttempt("history-receipt")).toEqual(before.attempt)
    expect(fixture.storage.sources.getSetup(setup.id)).toEqual(setup)
    expect(fixture.storage.sources.getGrant(grant.id)).toEqual(grant)
  } finally {
    fixture.storage.close()
    rmSync(fixture.directory, { recursive: true, force: true })
  }
})
