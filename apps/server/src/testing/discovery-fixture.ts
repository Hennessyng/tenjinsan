import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  contentDigest,
  LocalSubscriptionSession,
  StudySetupRevision,
  subscriptionDestination,
} from "@reading-studio/contracts"
import { LOCAL_CHATGPT_INFERENCE_POLICY } from "@reading-studio/providers"
import { openStorage } from "@reading-studio/storage"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import { vi } from "vitest"
import { createApp } from "../app.ts"

export async function discoveryFixture(local = true) {
  const directory = await mkdtemp(join(tmpdir(), "ten26-discovery-"))
  const storage = openStorage({
    databasePath: join(directory, "studio.sqlite"),
    privateDataRoot: join(directory, "private"),
  })
  const ownerId = storage.libraryOwnerId()
  const installationId = storage.sources.createInstallation({
    id: "discovery-installation",
    ownerId,
  })
  const metadata = LocalSubscriptionSession.parse({
    status: "connected",
    generation: "00000000-0000-4000-8000-000000000001",
    connectionRevision: 0,
    billingRoute: "subscription-provider-managed",
    authUrl: null,
    expiresAt: null,
    catalog: "checked",
    account: { email: null, accountId: "synthetic", planType: "fixture", workspaceId: null },
    models: [{ model: "listed-model", label: "Listed ChatGPT" }],
  })
  const chatStatus = vi.spyOn(storage.subscriptionLogin, "status").mockReturnValue(metadata)
  vi.spyOn(storage.subscriptionLogin, "canDispatch").mockReturnValue(true)
  vi.spyOn(storage.subscriptionLogin, "profileBlocked").mockReturnValue(false)
  const refresh = vi
    .spyOn(storage.subscriptionLogin, "refresh")
    .mockRejectedValue(new TypeError("Discovery must stay cached"))
  const grokStatus = vi.spyOn(storage.grokSubscriptionLogin, "status").mockReturnValue(metadata)
  const grokConnect = vi
    .spyOn(storage.grokSubscriptionLogin, "connect")
    .mockRejectedValue(new TypeError("Legacy login must not run"))
  const legacy = storage.providerConnections.codex(ownerId, installationId)
  const legacyModels = vi
    .spyOn(legacy, "models")
    .mockResolvedValue([{ provider: "codex", model: "legacy-model", label: "Legacy Codex" }])
  const legacyConnect = vi
    .spyOn(legacy, "connect")
    .mockRejectedValue(new TypeError("Legacy login must not run"))
  const graph = completeGraphFixtures("openrouter")
  storage.sources.persistDocument({ edition: graph.edition, normalization: graph.normalization })
  storage.sources.createStudy({ id: graph.setup.studyId, ownerId, editionId: graph.edition.id })
  const origin = local ? "http://127.0.0.1:8787" : "https://studio.example.test"
  const app = createApp({
    reviewStorage: storage,
    sources: storage.sources,
    libraryOwnerId: ownerId,
    serverHost: local ? "127.0.0.1" : "0.0.0.0",
    security: {
      trustedOrigins: [origin],
      trustProxy: false,
      apiBodyBytes: 8192,
      loginBodyBytes: 4096,
      loginRateLimit: { attempts: 5, windowMs: 60000 },
      uploadBodyBytes: 8192,
    },
  })
  function nativeReceipt(kind: "completed" | "generic" | "refused" | "foreign") {
    const destination = subscriptionDestination("chatgpt-subscription", installationId, metadata)
    if (!destination) throw new TypeError("Missing synthetic destination")
    const setup = StudySetupRevision.parse({
      ...graph.setup,
      analysis: {
        ...graph.setup.analysis,
        provider: "chatgpt-subscription",
        model: "listed-model",
        destination:
          kind === "foreign" ? { ...destination, accountId: "different-account" } : destination,
        analysisPromptVersion: "whole-book-2",
        analysisSchemaVersion: "whole-book-2",
        processing: {
          preprocessingVersion: "packed-capacity-3",
          synthesisVersion: "maps-original-check-2",
          capacityId: "synthetic-only",
          inferencePolicyVersion: LOCAL_CHATGPT_INFERENCE_POLICY,
        },
      },
    })
    storage.sources.appendSetup({ record: setup, parentRevisionId: null })
    const grant = storage.sources.appendGrant({
      ...graph.grant,
      ownerId,
      installationId,
      destination: setup.analysis.destination,
    })
    const inputRevisionId = storage.workflow.ensureAnalysisInput(setup.id)
    storage.execution.appendRun({
      ...graph.run,
      inputRevisionId,
      reservedCalls: 0,
      state: "running",
    })
    storage.execution.appendJob({
      ...graph.job,
      provider: "chatgpt-subscription",
      model: "listed-model",
      grant,
      inputRevisionId,
      stage: "analysis",
      state: "queued",
      promptVersion: "whole-book-2",
      schemaVersion: "whole-book-2",
    })
    const now = "2026-10-25T12:00:00Z"
    const job = storage.execution.claimNextJob({
      token: "discovery-worker",
      now,
      expiresAt: "2026-10-25T12:01:00Z",
    })
    if (job?.state !== "running") throw new TypeError("Missing synthetic observation claim")
    const lease = { jobId: job.id, token: job.lease.token, fence: job.lease.fence, now }
    const attempt = storage.execution.reserveAttempt({
      ...lease,
      attemptId: "observed-attempt",
      preparedAt: now,
    })
    if (attempt.kind !== "prepared") throw new TypeError("Missing synthetic observation attempt")
    storage.execution.markAttemptDispatching({
      ...lease,
      attemptId: attempt.attempt.id,
      dispatchedAt: now,
    })
    const receipt =
      kind === "refused"
        ? {
            kind: "error",
            code: "rate-limited",
            diagnostic: "rate-limited",
            usage: { kind: "unknown" },
            outputFormat: "native-json-schema",
          }
        : {
            kind: "output",
            text: '{"answer":"synthetic"}',
            usage: { kind: "unknown" },
            ...(kind === "generic" ? {} : { outputFormat: "native-json-schema" }),
          }
    storage.execution.recordAttemptReceipt({
      ...lease,
      attemptId: attempt.attempt.id,
      receivedAt: now,
      responseBody: new TextEncoder().encode(JSON.stringify(receipt)),
      usage: { kind: "unknown" },
    })
    if (kind === "refused")
      storage.execution.failProviderJob({ lease, code: "rate-limited", retryable: false })
    else
      storage.execution.completeJob({
        ...lease,
        resultHash: contentDigest('{"answer":"synthetic"}'),
      })
    return job.id
  }
  const legacyGrant = () => {
    storage.sources.appendSetup({ record: graph.setup, parentRevisionId: null })
    storage.sources.appendGrant({
      ...graph.grant,
      id: `grant-${graph.setup.id}`,
      ownerId,
      installationId,
    })
    return graph.setup.id
  }
  return {
    app,
    origin,
    storage,
    graph,
    metadata,
    chatStatus,
    refresh,
    grokStatus,
    grokConnect,
    legacyModels,
    legacyConnect,
    nativeReceipt,
    legacyGrant,
    close: async () => {
      storage.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}
