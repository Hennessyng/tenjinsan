import { defaultSettings } from "@reading-studio/providers"
import { z } from "zod"
import { managedServerChoice } from "./managed-server-session.ts"
import { sourceViewerFixture } from "./source-viewer-fixture.ts"

export async function ownerJobsFixture(
  provider: "openrouter" | "openai" | "chatgpt-subscription" = "openrouter",
  studioAssets = false,
  managedShell = provider === "chatgpt-subscription",
) {
  const fixture = await sourceViewerFixture({ studioAssets, managedChatGPT: managedShell })
  const storage = fixture.storage
  const owner = storage.sources.listStudiesByEdition("edition-fixture")[0]
  if (!owner) throw new TypeError("Fixture study missing")
  const installationId =
    storage.sources.getInstallation(owner.ownerId) ??
    storage.sources.createInstallation({
      id: "installation-jobs",
      ownerId: owner.ownerId,
    })
  const drafted =
    provider === "chatgpt-subscription"
      ? await fetch(`${fixture.origin}/api/study-setup/revision-fixture`, {
          method: "POST",
          headers: { origin: fixture.origin, "content-type": "application/json" },
          body: JSON.stringify(managedServerChoice),
        })
      : null
  if (drafted && drafted.status !== 201) throw new TypeError("Managed projection draft failed")
  const managed = drafted
    ? storage.sources.getSetup(
        z.object({ setupId: z.string() }).parse(await drafted.json()).setupId,
      )
    : null
  if (provider === "chatgpt-subscription" && !managed)
    throw new TypeError("Missing managed projection setup")
  storage.sources.appendSetup({
    parentRevisionId: managed?.id ?? null,
    record: {
      id: "setup-jobs",
      studyId: owner.id,
      editionId: owner.editionId,
      ...(managed?.batchedVerificationReserve
        ? { batchedVerificationReserve: managed.batchedVerificationReserve }
        : {}),
      analysis: managed?.analysis ?? {
        editionHash: "a".repeat(64),
        normalizationRevisionId: "revision-fixture",
        scope: {
          kind: "partial",
          selected: [{ resourcePath: "chapter-one.xhtml", blockIds: ["opening"] }],
          exclusions: [],
        },
        provider,
        model: "gpt-4.1-mini",
        analysisPromptVersion: "analysis-1",
        analysisSchemaVersion: "analysis-1",
        settings: defaultSettings,
      },
      generation: managed?.generation ?? {
        promptVersion: "generation-1",
        schemaVersion: "generation-1",
        settings: defaultSettings,
      },
    },
  })
  const grant = storage.sources.appendGrant({
    id: "grant-setup-jobs",
    kind: "active",
    setupRevisionId: "setup-jobs",
    installationId,
    ownerId: owner.ownerId,
    categories: managed ? ["book-text", "derived-study-material", "reader-context"] : ["book-text"],
    ...(managed?.analysis.destination ? { destination: managed.analysis.destination } : {}),
    approvedAt: new Date().toISOString(),
  })
  const inputRevisionId = storage.workflow.ensureAnalysisInput("setup-jobs")
  storage.execution.appendRun({
    id: "run-jobs",
    inputRevisionId,
    budget: {
      maxCalls: 2,
      maxSourceCharacters: 32000,
      maxOutputTokens: 6000,
      maxTransientRetries: 2,
      maxSchemaRepairs: 1,
    },
    reservedCalls: 0,
    state: "running",
  })
  storage.execution.appendJob({
    id: "job-jobs",
    runId: "run-jobs",
    inputRevisionId,
    setupRevisionId: "setup-jobs",
    provider,
    model: managed?.analysis.model ?? "gpt-4.1-mini",
    promptVersion: managed?.analysis.analysisPromptVersion ?? "analysis-1",
    schemaVersion: managed?.analysis.analysisSchemaVersion ?? "analysis-1",
    grant,
    stage: "analysis",
    checkpoint: null,
    cancellationRequested: false,
    usage: { kind: "known", inputTokens: 0, outputTokens: 0 },
    state: "queued",
  })
  const login = await fetch(`${fixture.origin}/login`, {
    method: "POST",
    redirect: "manual",
    headers: { origin: fixture.origin, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fixture.credentials),
  })
  const cookie = login.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ")
  return { fixture, cookie }
}
