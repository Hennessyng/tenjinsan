import { analysisCacheKey, contentDigest } from "@reading-studio/contracts"
import type { liveStudyFixture } from "@reading-studio/storage/live-study-fixture"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"

export function historicalLesson(fixture: ReturnType<typeof liveStudyFixture>) {
  const { storage } = fixture
  const graph = completeGraphFixtures("openrouter")
  const [old] = fixture.queue("old", 1)
  const setup = storage.sources.getSetup("setup-old")
  if (!old || !setup) throw new TypeError("Synthetic historical setup missing")
  const sources = graph.analysis.claims
    .flatMap((claim) => claim.sources)
    .map((span) => ({
      ...span,
      editionId: setup.editionId,
      normalizationRevisionId: setup.analysis.normalizationRevisionId,
    }))
  const analysis = storage.workflow.appendAnalysis({
    parentRevisionId: null,
    record: {
      ...graph.analysis,
      id: "historical-analysis",
      editionId: setup.editionId,
      cacheInput: setup.analysis,
      cacheKey: analysisCacheKey(setup.analysis),
      claims: [{ id: "historical-claim", text: "Synthetic claim", sources }],
    },
  })
  storage.interviews.create({
    id: "historical-interview",
    studyId: setup.studyId,
    analysisRevisionId: analysis.id,
    contextRevisionId: "historical-context",
    groups: [{ id: "focus", label: { en: "Focus", ja: "視点" } }],
    steps: [
      {
        groupId: "focus",
        purpose: "preference",
        question: { ...graph.question, analysisRevisionId: analysis.id },
      },
    ],
    shortlist: [graph.question.id],
  })
  const title = { en: "Synthetic question", ja: "合成の質問" }
  const brief = storage.briefs.save({
    studyId: setup.studyId,
    expectedRevisionId: null,
    content: {
      originalQuestion: title,
      refinedQuestion: null,
      questionChoice: "original",
      supportingQuestions: [],
      purpose: "Synthetic",
      context: "Synthetic",
      depth: "focused",
      language: "paired",
      spoilerPolicy: "avoid",
      exclusions: [],
    },
  })
  storage.briefs.decide({ studyId: setup.studyId, revisionId: brief.id, action: "approve" })
  const outline = storage.outlines.save({
    studyId: setup.studyId,
    briefRevisionId: brief.id,
    expectedRevisionId: null,
    feedback: null,
    content: {
      title,
      theme: title,
      sections: [
        {
          id: "historical-section",
          title,
          theme: title,
          learningGoals: [title],
          visualIntents: [title],
          sources,
          questionIndex: 0,
          visualKind: "illustrative-model",
          visualEvidence: [],
          flags: [],
        },
      ],
      qualifications: [],
      excludedAreas: [],
    },
  })
  storage.outlines.decide({ studyId: setup.studyId, revisionId: outline.id, action: "approve" })
  storage.execution.appendRun({
    id: "historical-lesson-run",
    inputRevisionId: outline.id,
    budget: {},
    reservedCalls: 0,
    state: "completed",
  })
  storage.execution.appendJob({
    ...old,
    id: "historical-lesson",
    runId: "historical-lesson-run",
    inputRevisionId: outline.id,
    stage: "lesson",
    state: "completed",
    resultHash: contentDigest("synthetic historical completion"),
  })
}
