import {
  ContentId,
  contentDigest,
  Digest,
  type EvidenceDraft,
  type LessonRevision,
} from "@reading-studio/contracts"
import { lessonSources } from "@reading-studio/generation/review"
import type { Storage } from "@reading-studio/storage"
import { z } from "zod"
import { recipe } from "./prose-search.ts"

const label = z.string().trim().min(1).max(120)
export const Proposal = z.strictObject({
  action: z.literal("propose-graph"),
  expectedId: z.string(),
  passage: Digest,
  fromEn: label,
  toEn: label,
  fromJa: label,
  toJa: label,
  en: label,
  ja: label,
})

export function graphProposal(
  storage: Storage,
  context: { owner: string; lesson: LessonRevision; draft: EvidenceDraft },
  action: z.infer<typeof Proposal>,
) {
  const { owner, lesson, draft } = context
  const setup = storage.sources.getSetup(lesson.setupRevisionId)
  if (!setup || setup.studyId !== lesson.studyId || action.expectedId !== draft.id) return null
  const source = storage.sources.getNormalization(setup.analysis.normalizationRevisionId)
  if (!source || !storage.fullBookConsent.isCurrentSource(setup.editionId, source.id)) return null
  const index = contentDigest(
    JSON.stringify([recipe, owner, setup.id, source, setup.analysis.scope]),
  )
  const graph = storage.knowledge
    .read(owner, setup.id)
    ?.find(
      (record) => record.kind === "graph" && record.index === index && record.recipe === recipe,
    )
  if (graph?.kind !== "graph") return null
  const edge = graph.edges.find((candidate) => candidate.evidence.id === action.passage)
  if (!edge || (edge.type !== "supports" && edge.type !== "qualifies")) return null
  const evidence = edge.evidence
  const span = lessonSources(lesson).find(
    (item) =>
      item.normalizationRevisionId === source.id &&
      item.resourcePath === evidence.resourcePath &&
      item.blockId === evidence.blockId &&
      item.start === evidence.start &&
      item.end === evidence.end,
  )
  if (!span) return null
  const sourceId = ContentId.parse(contentDigest(JSON.stringify(span)))
  const section = draft.projection.sections.find((s) =>
    s.sourceNotes.some((note) => note.id === sourceId && note.quotation === evidence.text),
  )
  if (!section) return null
  const id = `graph-${contentDigest(JSON.stringify([graph.id, action.passage]))}`
  const qualification = { en: action.en, ja: action.ja }
  const scene = {
    id,
    kind: "layered-diagram",
    title: { en: "Proposed relationship", ja: "関係の候補" },
    practice: [],
    layers: [
      { id: "from", label: { en: action.fromEn, ja: action.fromJa }, explanation: qualification },
      { id: "to", label: { en: action.toEn, ja: action.toJa }, explanation: qualification },
    ],
    links: [{ from: "from", to: "to", type: edge.type, sourceId, qualification }],
  }
  return {
    ...draft.projection,
    sections: draft.projection.sections.map((s) =>
      s === section ? { ...s, scenes: [...s.scenes, scene] } : s,
    ),
  }
}
