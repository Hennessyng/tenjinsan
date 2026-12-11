import type { Job } from "@reading-studio/contracts"
import { LessonFixtureDraft } from "@reading-studio/generation/lesson"
import { fixtureOutlineProvider } from "@reading-studio/generation/outline"
import { questionsStage } from "../src/production-questions.ts"
import type { ManagedWorkflow } from "./managed-workflow-fixture.ts"
import { fixtureQuestionReply } from "./whole-book-question-reply.ts"

export const pair = (en: string, ja = "合成の学習内容") => ({ en, ja })
export function chapterOutput(flow: ManagedWorkflow) {
  const setup = flow.storage.sources.getSetup(flow.setupId)
  const normalization =
    setup && flow.storage.sources.getNormalization(setup.analysis.normalizationRevisionId)
  const resource = normalization?.resources.find((resource) => resource.status === "included")
  const block =
    resource?.status === "included"
      ? resource.blocks.find((block) => block.text.length > 0)
      : undefined
  if (!resource || !block) throw new TypeError("Missing synthetic source")
  const statement = {
    text: "Synthetic interpretation, bounded by the qualification",
    citations: [
      { resourcePath: resource.path, blockId: block.id, start: 0, end: block.text.length },
    ],
  }
  return {
    complete: true,
    claimStatus: "claims",
    purpose: statement,
    claims: [statement],
    concepts: [],
    definitions: [],
    examples: [],
    qualifications: [statement],
    uncertainties: [],
    summary: statement,
  }
}
export function synthesisOutput(flow: ManagedWorkflow) {
  const partial = flow.analysis()
  const maps = partial.wholeBook
  const summary = maps?.maps[0]?.summary
  if (!maps || !summary) throw new TypeError("Missing chapter map")
  const statement = {
    text: "Synthetic progression with a retained limit",
    citations: summary.sources.map(({ resourcePath, blockId, start, end }) => ({
      resourcePath,
      blockId,
      start,
      end,
    })),
  }
  return {
    complete: true,
    representedGroupIds: maps.groups.map((group) => group.id),
    thesis: [statement],
    progression: [statement],
    connections: [],
    conflicts: [],
    changesOfPosition: [],
    uncertainties: [],
  }
}
export function questionOutput(flow: ManagedWorkflow, job: Job) {
  const stage = questionsStage(flow.storage, job)
  const setup = flow.storage.sources.getSetup(flow.setupId)
  if (!setup) throw new TypeError("Missing current synthetic setup")
  const result = fixtureQuestionReply({
    model: flow.capacity.model,
    settings: setup.generation.settings,
    prompt: `${stage.instruction}\n[]`,
    schema: {},
    signal: new AbortController().signal,
  })
  if (result?.kind !== "output") throw new TypeError("Missing synthetic question reply")
  const output: unknown = JSON.parse(result.text)
  return output
}
export function approveBrief(flow: ManagedWorkflow) {
  const draft = flow.storage.briefs.save({
    studyId: flow.studyId,
    expectedRevisionId: null,
    content: {
      originalQuestion: pair("What does the source support?"),
      refinedQuestion: null,
      questionChoice: "original",
      supportingQuestions: [pair("Where is the qualification?")],
      purpose: "Synthetic test",
      context: "Synthetic context only",
      depth: "focused",
      language: "paired",
      spoilerPolicy: "avoid",
      exclusions: ["Synthetic excluded area"],
    },
  })
  flow.storage.briefs.decide({ studyId: flow.studyId, revisionId: draft.id, action: "approve" })
  const brief = flow.storage.briefs.approved(draft.id)
  if (!brief) throw new TypeError("Missing approved synthetic brief")
  return brief
}
export function outlineOutput(flow: ManagedWorkflow, briefId: string) {
  const brief = flow.storage.briefs.approved(briefId)
  if (!brief) throw new TypeError("Missing approved brief")
  return fixtureOutlineProvider({
    brief,
    analysis: flow.analysis(),
    previous: null,
    feedback: null,
  })
}
export function lessonOutput(flow: ManagedWorkflow, index: number) {
  const outline = flow.storage.outlines.current(flow.studyId)
  const section = outline?.draft.content.sections[index]
  if (outline?.status !== "approved" || !section) throw new TypeError("Missing approved section")
  const content = pair("An explicitly synthetic interpretation")
  const assumptions = [pair("Illustrative, not a source measurement")]
  const sceneId = `${section.id}-scene`
  return LessonFixtureDraft.parse({
    outlineRevisionId: outline.draft.id,
    sections: [
      {
        id: section.id,
        title: section.title,
        content,
        attribution: { kind: "interpretation", sources: section.sources },
        blocks: [
          {
            id: `${section.id}-claim`,
            label: pair("Claim"),
            content,
            attribution: { kind: "author-claim", sources: section.sources },
            assumptions: [],
          },
          {
            id: `${section.id}-example`,
            label: pair("Example"),
            content,
            attribution: { kind: "original-example" },
            assumptions: [],
          },
        ],
        caveats: outline.draft.content.qualifications.map((finding) => ({
          id: finding.id,
          text: pair(finding.text),
          sources: finding.sources,
        })),
        scenes: [
          {
            id: sceneId,
            kind: "comparison",
            title: section.title,
            practice: [],
            variants: [
              { id: "source", label: pair("Source"), explanation: pair("The stated evidence") },
              {
                id: "reading",
                label: pair("Reading"),
                explanation: pair("A provisional interpretation"),
              },
            ],
          },
        ],
        sceneNotes: [{ id: sceneId, attribution: { kind: "illustrative-model" }, assumptions }],
        practice: [
          {
            id: `${section.id}-practice`,
            prompt: pair("What should be checked?"),
            options: [
              { id: "check", label: pair("Check the source"), feedback: pair("Retain the limit") },
              {
                id: "assume",
                label: pair("Assume"),
                feedback: pair("An assumption is not evidence"),
              },
            ],
          },
        ],
      },
    ],
  })
}
