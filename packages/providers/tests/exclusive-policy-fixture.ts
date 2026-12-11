import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isSubscriptionProvider, type Job, StudySetupRevision } from "@reading-studio/contracts"
import { openStorage } from "@reading-studio/storage"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"

export function exclusivePolicyFixture(
  provider: StudySetupRevision["analysis"]["provider"],
  stage: Job["stage"] = "analysis",
) {
  const directory = mkdtempSync(join(tmpdir(), "ten26-exclusive-"))
  const storage = openStorage({
    databasePath: join(directory, "studio.sqlite"),
    privateDataRoot: join(directory, "private"),
  })
  const fixture = completeGraphFixtures("openrouter")
  const destination = isSubscriptionProvider(provider)
    ? {
        provider,
        accountId: "synthetic-account",
        workspaceId: null,
        installationId: "installation-1",
        connectionRevision: 0,
        billingRoute: "subscription-provider-managed",
        executionPolicy: "tool-managed-v1",
        identityBinding: "local-generation-and-observations",
        observedAccount: { email: null, planType: "fixture", workspaceId: null },
      }
    : undefined
  const setup = StudySetupRevision.parse({
    ...fixture.setup,
    analysis: {
      ...fixture.setup.analysis,
      provider,
      model: provider === "anthropic" ? "claude-sonnet-4-6" : "fixture-model",
      ...(destination ? { destination } : {}),
    },
  })
  storage.sources.createOwner("owner-1")
  storage.sources.createInstallation({ id: "installation-1", ownerId: "owner-1" })
  storage.sources.persistDocument({
    edition: fixture.edition,
    normalization: fixture.normalization,
  })
  storage.sources.createStudy({ id: setup.studyId, ownerId: "owner-1", editionId: setup.editionId })
  storage.sources.appendSetup({ record: setup, parentRevisionId: null })
  const grant = storage.sources.appendGrant({
    ...fixture.grant,
    categories: ["book-text", "derived-study-material", "reader-context"],
    ...(destination ? { destination } : {}),
  })
  const inputRevisionId = storage.workflow.ensureAnalysisInput(setup.id)
  storage.execution.appendRun({
    ...fixture.run,
    inputRevisionId,
    reservedCalls: 0,
    state: "running",
  })
  const job = storage.execution.appendJob({
    ...fixture.job,
    provider,
    model: setup.analysis.model,
    inputRevisionId,
    setupRevisionId: setup.id,
    grant,
    stage,
    state: "queued",
    checkpoint: null,
    promptVersion:
      stage === "analysis" ? setup.analysis.analysisPromptVersion : setup.generation.promptVersion,
    schemaVersion:
      stage === "analysis" ? setup.analysis.analysisSchemaVersion : setup.generation.schemaVersion,
  })
  return {
    storage,
    setup,
    grant,
    job,
    authority: {
      storage,
      ownerId: "owner-1",
      installationId: "installation-1",
      localSubscriptions: true,
    },
    close: () => {
      storage.close()
      rmSync(directory, { recursive: true, force: true })
    },
  }
}
