import { Job, type SubscriptionProvider } from "@reading-studio/contracts"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import type { ManagedWorkflow } from "./managed-workflow-fixture.ts"

export function appendLegacySubscription(flow: ManagedWorkflow, provider: SubscriptionProvider) {
  const { storage } = flow
  const template = storage.execution.listSetupJobs(flow.setupId)[0]
  const run = template && storage.execution.getRun(template.runId)
  if (!template || !run) throw new TypeError("Missing managed fixture job")
  storage.execution.requestCancellation({ jobId: template.id })
  const legacy = completeGraphFixtures()
  const destination = {
    provider,
    accountId: "fixture-account",
    workspaceId: null,
    installationId: flow.authority().installationId,
    connectionRevision: 0,
    billingRoute: "subscription-allowance",
  }
  const setup = storage.sources.appendSetup({
    record: {
      ...legacy.setup,
      id: "legacy-setup",
      studyId: flow.studyId,
      analysis: { ...legacy.setup.analysis, provider, destination },
    },
    parentRevisionId: flow.setupId,
  })
  const grant = storage.sources.appendGrant({
    ...legacy.grant,
    id: "legacy-grant",
    setupRevisionId: setup.id,
    ownerId: flow.authority().ownerId,
    installationId: destination.installationId,
    destination,
  })
  const inputRevisionId = storage.workflow.ensureAnalysisInput(setup.id)
  storage.execution.appendRun({ ...run, id: "legacy-run", inputRevisionId })
  const job = storage.execution.appendJob(
    Job.parse({
      ...template,
      id: "legacy-job",
      runId: "legacy-run",
      inputRevisionId,
      setupRevisionId: setup.id,
      provider,
      model: setup.analysis.model,
      promptVersion: setup.analysis.analysisPromptVersion,
      schemaVersion: setup.analysis.analysisSchemaVersion,
      grant,
    }),
  )
  return { job, setup, grant }
}
