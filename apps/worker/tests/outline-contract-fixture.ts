import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  AnalysisCacheInput,
  AnalysisRevision,
  analysisCacheKey,
  type Bilingual,
  BriefContent,
  Job,
  OutlineContent,
} from "@reading-studio/contracts"
import { fixtureOutlineProvider } from "@reading-studio/generation/outline"
import { generationStage } from "@reading-studio/generation/provider-stages"
import { openStorage } from "@reading-studio/storage"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"

export function outlineContractFixture(supportingQuestions: readonly Bilingual[] = []) {
  const directory = mkdtempSync(join(tmpdir(), "outline-contract-"))
  const storage = openStorage({
    databasePath: join(directory, "studio.sqlite"),
    privateDataRoot: join(directory, "private"),
  })
  const graph = completeGraphFixtures("openrouter")
  const analysis = AnalysisRevision.parse({
    ...graph.analysis,
    cacheKey: analysisCacheKey(AnalysisCacheInput.parse(graph.setup.analysis)),
    qualifications: graph.analysis.claims.map((claim) => ({
      ...claim,
      id: `qualification-${claim.id}`,
      text: "Only synthetic evidence supports this illustration.",
    })),
  })
  storage.sources.createOwner("owner-1")
  storage.sources.createInstallation({ id: "installation-1", ownerId: "owner-1" })
  storage.sources.persistDocument({ edition: graph.edition, normalization: graph.normalization })
  storage.sources.createStudy({
    id: graph.setup.studyId,
    ownerId: "owner-1",
    editionId: graph.edition.id,
  })
  storage.sources.appendSetup({ record: graph.setup, parentRevisionId: null })
  const grant = storage.sources.appendGrant({
    ...graph.grant,
    categories: ["book-text", "derived-study-material", "reader-context"],
  })
  storage.workflow.appendAnalysis({ record: analysis, parentRevisionId: null })
  storage.interviews.create({
    id: "interview-1",
    studyId: graph.setup.studyId,
    analysisRevisionId: analysis.id,
    contextRevisionId: "context-1",
    groups: [{ id: "focus", label: { en: "Focus", ja: "焦点" } }],
    shortlist: [graph.question.id],
    steps: [{ groupId: "focus", purpose: "preference", question: graph.question }],
  })
  const draft = storage.briefs.save({
    studyId: graph.setup.studyId,
    expectedRevisionId: null,
    content: BriefContent.parse({
      originalQuestion: { en: "How does the example work?", ja: "例はどう機能しますか？" },
      refinedQuestion: null,
      questionChoice: "original",
      supportingQuestions,
      purpose: "Synthetic test",
      context: "Synthetic context",
      depth: "overview",
      language: "paired",
      spoilerPolicy: "allow",
      exclusions: ["RETAINED_EXCLUSION_SENTINEL"],
    }),
  })
  storage.briefs.decide({ studyId: graph.setup.studyId, revisionId: draft.id, action: "approve" })
  const brief = storage.briefs.approved(draft.id)
  if (!brief) throw new TypeError("Synthetic approved brief missing")
  const good = OutlineContent.parse(
    fixtureOutlineProvider({ brief, analysis, previous: null, feedback: null }),
  )
  const job = Job.parse({
    ...graph.job,
    grant,
    id: "outline-contract-fixture",
    runId: "outline-contract-run",
    inputRevisionId: brief.id,
    stage: "outline",
  })
  const stage = generationStage(storage, job)
  return {
    storage,
    brief,
    analysis,
    good,
    stage,
    job,
    graph,
    close: () => {
      storage.close()
      rmSync(directory, { recursive: true, force: true })
    },
  }
}
