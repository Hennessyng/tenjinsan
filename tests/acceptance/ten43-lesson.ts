import { InterviewDefinition, LessonRevision } from "@reading-studio/contracts"
import { fixtureOutlineProvider } from "@reading-studio/generation/outline"
import type { Storage } from "@reading-studio/storage"
import type { exerciseNormalV4 } from "./ten29/normal-v4-fixture.ts"

type Run = Extract<Awaited<ReturnType<typeof exerciseNormalV4>>, { kind: "processed" }>

export function authoredLesson(storage: Storage, { setup, analysis }: Run) {
  const { studyId } = setup
  const question = { en: "Which rules changed?", ja: "どの規則が変わりましたか。" }
  const common = {
    analysisRevisionId: analysis.id,
    policy: { custom: false, unsure: true, skip: true },
    minSelections: 1,
    maxSelections: 1,
    mode: "single",
    prompt: question,
    options: [
      { id: "first", label: { en: "Opening", ja: "冒頭" } },
      { id: "last", label: { en: "Ending", ja: "結末" } },
    ],
  }
  const definition = InterviewDefinition.parse({
    id: "direction-interview",
    studyId,
    analysisRevisionId: analysis.id,
    contextRevisionId: "direction-context",
    groups: [{ id: "group", label: question }],
    shortlist: ["angle", "context", "decision"],
    steps: ["angle", "context", "decision"].map((id) => ({
      groupId: "group",
      purpose: "preference",
      question: { ...common, id, revisionId: `revision-${id}` },
    })),
  })
  storage.interviews.create(definition)
  const brief = storage.briefs.save({
    studyId,
    expectedRevisionId: null,
    content: {
      originalQuestion: question,
      refinedQuestion: null,
      questionChoice: "original",
      supportingQuestions: [],
      purpose: "Trace the rules",
      context: "Private fixture context",
      depth: "focused",
      language: "paired",
      spoilerPolicy: "avoid",
      exclusions: [],
    },
  })
  storage.briefs.decide({ studyId, revisionId: brief.id, action: "approve" })
  const approved = storage.briefs.approved(brief.id)
  if (!approved) throw new TypeError("Missing synthetic brief")
  const outline = storage.outlines.save({
    studyId,
    briefRevisionId: brief.id,
    expectedRevisionId: null,
    feedback: null,
    content: fixtureOutlineProvider({ brief: approved, analysis, previous: null, feedback: null }),
  })
  storage.outlines.decide({ studyId, revisionId: outline.id, action: "approve" })
  const lesson = LessonRevision.parse({
    id: "direction-lesson",
    studyId,
    briefRevisionId: brief.id,
    outlineRevisionId: outline.id,
    setupRevisionId: setup.id,
    analysisRevisionId: analysis.id,
    coverage: {
      kind: "partial",
      sources: analysis.claims.flatMap((c) => c.sources),
      limitations: [],
    },
    sections: outline.content.sections.map((section) => ({
      id: section.id,
      title: question,
      content: { en: "Read the exceptions.", ja: "例外を確認しましょう。" },
      attribution: { kind: "interpretation", sources: section.sources },
      reviewerFlags: [],
      scenes: [],
      practice: [],
    })),
  })
  storage.workflow.appendLesson({ parentRevisionId: null, record: lesson })
  return lesson
}
