import { AnalysisRevision, analysisCacheKey, wholeBookScope } from "@reading-studio/contracts"
import type { briefFixture } from "./brief-fixture.ts"

export function historicalWholeBookFork(fixture: Awaited<ReturnType<typeof briefFixture>>) {
  const old = fixture.storage.workflow.getAnalysis("analysis-interview")
  const setup = fixture.storage.sources.getLatestSetup("study-fixture")
  const normalization = fixture.storage.sources.getNormalization("revision-fixture")
  const scope = normalization && wholeBookScope(normalization)
  if (!old || !setup || !scope) throw new TypeError("Missing historical whole-book source")
  const cacheInput = { ...old.cacheInput, scope }
  const analysis = fixture.storage.workflow.appendAnalysis({
    parentRevisionId: null,
    record: AnalysisRevision.parse({
      ...old,
      id: "analysis-whole-fork",
      cacheInput,
      cacheKey: analysisCacheKey(cacheInput),
      chapters: scope.selected.map((chapter) => ({ ...chapter, status: "complete" })),
    }),
  })
  const complete = fixture.storage.sources.appendSetup({
    parentRevisionId: setup.id,
    record: { ...setup, id: "setup-whole-fork", analysis: cacheInput },
  })
  fixture.storage.interviews.create({
    ...fixture.definition,
    id: "interview-whole-fork",
    analysisRevisionId: analysis.id,
    contextRevisionId: fixture.storage.workflow.ensureAnalysisInput(complete.id),
    shortlist: fixture.definition.shortlist.map((id) => `${id}-whole`),
    steps: fixture.definition.steps.map((step) => ({
      ...step,
      question: {
        ...step.question,
        id: `${step.question.id}-whole`,
        revisionId: `${step.question.revisionId}-whole`,
        analysisRevisionId: analysis.id,
      },
    })),
  })
  return { setup: complete, analysis, original: old }
}
