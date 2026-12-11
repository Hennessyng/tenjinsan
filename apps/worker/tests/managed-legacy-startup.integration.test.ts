import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { contentDigest } from "@reading-studio/contracts"
import { LessonFixtureDraft } from "@reading-studio/generation/lesson"
import { queueGenerationStage } from "@reading-studio/generation/provider-stages"
import { openStorage } from "@reading-studio/storage"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { runProductionWorker } from "../src/production-runtime.ts"
import { lessonFixture } from "./lesson-fixture.ts"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
it("does not revive completed historical lessons during normal worker startup", async () => {
  // Given
  const directory = await mkdtemp(join(tmpdir(), "ten26-legacy-startup-"))
  const options = {
    databasePath: join(directory, "studio.sqlite"),
    privateDataRoot: join(directory, "private"),
  }
  const storage = openStorage(options)
  const controller = new AbortController()
  try {
    const legacy = lessonFixture(storage)
    const graph = completeGraphFixtures("openrouter")
    const grant = storage.sources.appendGrant({
      ...graph.grant,
      categories: ["book-text", "derived-study-material", "reader-context"],
    })
    storage.outlines.decide({
      studyId: "study-1",
      revisionId: legacy.outline.id,
      action: "approve",
    })
    queueGenerationStage(storage, "lesson", legacy.outline.id, "setup-1", grant.id)
    const now = "2026-10-25T12:00:00Z"
    const job = storage.execution.claimNextJob({
      token: "historical-worker",
      now,
      expiresAt: "2026-10-25T12:01:00Z",
    })
    if (job?.state !== "running") throw new TypeError("Missing legacy claim")
    const lease = { jobId: job.id, token: job.lease.token, fence: job.lease.fence, now }
    const attempt = storage.execution.reserveAttempt({
      ...lease,
      attemptId: "historical-attempt",
      preparedAt: now,
    })
    if (attempt.kind !== "prepared") throw new TypeError("Missing historical reservation")
    const output = LessonFixtureDraft.parse(legacy.draft)
    const hash = contentDigest(JSON.stringify(output))
    storage.execution.markAttemptDispatching({
      ...lease,
      attemptId: attempt.attempt.id,
      dispatchedAt: now,
    })
    const response = new TextEncoder().encode(
      JSON.stringify({ kind: "output", text: JSON.stringify(output), usage: { kind: "unknown" } }),
    )
    storage.execution.recordAttemptReceipt({
      ...lease,
      attemptId: attempt.attempt.id,
      receivedAt: now,
      responseBody: response,
      usage: { kind: "unknown" },
    })
    storage.execution.saveCheckpoint({ ...lease, checkpoint: hash })
    storage.execution.completeJob({ ...lease, resultHash: hash })
    const network = vi.fn(async () => {
      throw new TypeError("External network forbidden")
    })
    vi.stubGlobal("fetch", network)
    for (const [key, value] of Object.entries({
      DATABASE_PATH: options.databasePath,
      PRIVATE_DATA_ROOT: options.privateDataRoot,
      SERVER_HOST: "127.0.0.1",
      TRUST_PROXY: "0",
      TRUSTED_ORIGINS: "http://127.0.0.1:8787",
    }))
      vi.stubEnv(key, value)
    vi.stubEnv("STUDIO_LIVE_STUDY_TARGET", undefined)
    const refused: unknown[] = []
    vi.spyOn(console, "info").mockImplementation((raw: unknown) => {
      const event =
        typeof raw === "string"
          ? z
              .object({ event: z.literal("question-handoff-blocked"), code: z.string() })
              .safeParse(JSON.parse(raw))
          : null
      if (event?.success) {
        refused.push(event.data)
        controller.abort()
      }
    })
    // When
    await expect(
      runProductionWorker(AbortSignal.any([controller.signal, AbortSignal.timeout(2000)])),
    ).resolves.toBeUndefined()
    // Then
    expect(refused).toEqual([
      { event: "question-handoff-blocked", code: "route-re-review-required" },
    ])
    expect(network).not.toHaveBeenCalled()
    expect(storage.execution.getJob(job.id)).toMatchObject({
      state: "completed",
      checkpoint: hash,
      resultHash: hash,
    })
    expect(storage.execution.getRun(job.runId)?.reservedCalls).toBe(1)
    expect(storage.execution.getAttemptReceipt(attempt.attempt.id)).toEqual(response)
    expect(storage.counts().lessons).toBe(0)
  } finally {
    controller.abort()
    storage.close()
    await rm(directory, { recursive: true, force: true })
  }
})
