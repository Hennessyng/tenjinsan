import { Job, RunBudget } from "@reading-studio/contracts"
import { sourceViewerFixture } from "@reading-studio/server/source-viewer-fixture"
import { expect } from "vitest"
import {
  type MatrixProvider,
  type MatrixResponse,
  matrixModel,
  matrixSend,
  matrixSetupId,
} from "./matrix-inference-boundary.ts"
import { readMatrixSnapshot } from "./matrix-snapshot.ts"
import { rejectStaleCommit } from "./matrix-stale-commit.ts"
import type { WireFault } from "./production-wire.ts"

function response(value: Response): MatrixResponse {
  let body: Promise<unknown> | undefined
  return { status: () => value.status, json: () => (body ??= value.json()) }
}

export async function offlineMatrixFixture(mode: "local" | "hosted" | "legacy-api") {
  const fixture = await sourceViewerFixture({
    managedChatGPT: true,
    serverHost: mode === "hosted" ? "0.0.0.0" : "127.0.0.1",
  })
  let fault: WireFault = "normal"
  let created = 0
  let accepted = 0
  let restarted = 0
  let captured = false
  let fenced = false
  const post = async (path: string, data: object) =>
    response(
      await fetch(`${fixture.origin}${path}`, {
        method: "POST",
        headers: { origin: fixture.origin, "content-type": "application/json" },
        body: JSON.stringify(data),
      }),
    )
  const paths = { databasePath: fixture.databasePath, privateDataRoot: fixture.privateDataRoot }
  const createSetup = async (provider: MatrixProvider) => {
    const draft = await post("/api/study-setup/revision-fixture", {
      provider,
      model: matrixModel(provider),
    })
    const id = await matrixSetupId(draft)
    created++
    const setup = fixture.storage.sources.getSetup(id)
    if (!setup) throw new TypeError("Missing synthetic setup")
    await matrixSend(
      await post(`/api/study-setup/revision-fixture/${id}`, { decision: "send" }),
      id,
    )
    const grant = fixture.storage.sources.getGrant(`grant-${id}`)
    if (grant?.kind !== "active") throw new TypeError("Missing normal synthetic Send grant")
    if (created > 1) return id
    const inputRevisionId = fixture.storage.workflow.ensureAnalysisInput(id)
    const runId = `run-${id}`
    fixture.storage.execution.appendRun({
      id: runId,
      inputRevisionId,
      budget: RunBudget.parse({ maxCalls: 2 }),
      reservedCalls: 0,
      state: "running",
    })
    const questions = fault === "invalid-citation"
    fixture.storage.execution.appendJob(
      Job.parse({
        id: `job-${id}`,
        runId,
        inputRevisionId,
        setupRevisionId: id,
        provider,
        model: setup.analysis.model,
        promptVersion: questions
          ? setup.generation.promptVersion
          : setup.analysis.analysisPromptVersion,
        schemaVersion: questions
          ? setup.generation.schemaVersion
          : setup.analysis.analysisSchemaVersion,
        grant,
        stage: questions ? "questions" : "analysis",
        checkpoint: null,
        cancellationRequested: false,
        state: "queued",
        usage: { kind: "known", inputTokens: 0, outputTokens: 0 },
      }),
    )
    const now = new Date().toISOString()
    const job = fixture.storage.execution.claimNextJob({
      token: "offline-claim",
      now,
      expiresAt: new Date(Date.now() + 120000).toISOString(),
    })
    if (job?.state !== "running") throw new TypeError("Missing offline claim")
    const lease = { jobId: job.id, token: job.lease.token, fence: job.lease.fence, now }
    for (let index = 0; index < (fault === "hold" ? 1 : 2); index++) {
      const attemptId = `${runId}-${index}`
      expect(
        fixture.storage.execution.reserveAttempt({ ...lease, attemptId, preparedAt: now }).kind,
      ).toBe("prepared")
      fixture.storage.execution.markAttemptDispatching({ ...lease, attemptId, dispatchedAt: now })
      if (fault === "hold") {
        accepted++
        return id
      }
      fixture.storage.execution.recordAttemptReceipt({
        ...lease,
        attemptId,
        receivedAt: now,
        responseBody: Buffer.from(
          JSON.stringify({
            kind: "output",
            text: "synthetic malformed history",
            usage: { kind: "known", inputTokens: 8, outputTokens: 4 },
          }),
        ),
        usage: { kind: "known", inputTokens: 8, outputTokens: 4 },
      })
    }
    fixture.storage.execution.failProviderJob({ lease, code: "malformed-output", retryable: false })
    return id
  }
  const recover = () => {
    fixture.storage.execution.claimNextJob({
      token: "offline-recovery",
      now: new Date(Date.now() + 120001).toISOString(),
      expiresAt: new Date(Date.now() + 240001).toISOString(),
    })
  }
  return {
    fixture,
    createSetup,
    post,
    deployment: {
      origin: fixture.origin,
      ...(mode === "legacy-api" ? {} : { inferenceProvider: "chatgpt-subscription" as const }),
      page: { request: { get: async (url: string) => response(await fetch(url)) } },
      snapshot: async (setupId?: string) =>
        readMatrixSnapshot(paths.databasePath, paths.privateDataRoot, setupId),
      fault: async (value: WireFault) => {
        fault = value
      },
      wireCount: async () => 0,
      heldCount: async () => accepted,
      restartWorker: async () => {
        restarted++
        recover()
      },
      releaseHeld: async () => {
        recover()
      },
      rememberLease: async () => {
        captured = true
      },
      rejectStaleCommit: async (
        jobId: string,
        lease: { readonly token: string; readonly fence: number },
      ) => {
        fenced = rejectStaleCommit(paths, jobId, lease)
        return fenced
      },
    },
    observations: () => ({ restarted, captured, fenced, seededAccepted: accepted }),
    close: fixture.close,
  }
}
