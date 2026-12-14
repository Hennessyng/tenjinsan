import {
  analysisCacheKey,
  BATCHED_VERIFICATION_VERSION,
  contentDigest,
  type EvidenceDraft,
  type LessonRevision,
  PublicationProjection,
  synthesisFindings,
  wholeBookScope,
} from "@reading-studio/contracts"
import { matchesDeclaredResources } from "@reading-studio/providers"
import type { Storage } from "@reading-studio/storage"
import { lessonSources } from "./review-projection.ts"

export function directionPart(included: readonly number[], chapter: number) {
  const ordinal = included.indexOf(chapter) + 1
  if (!ordinal) throw new TypeError("Excluded reading part")
  return { en: `Part ${ordinal}`, ja: `第${ordinal}部` }
}

export function directionScene(storage: Storage, lesson: LessonRevision, draft: EvidenceDraft) {
  const { sources } = storage
  const setup = sources.getLatestSetup(lesson.studyId)
  if (
    setup?.id !== lesson.setupRevisionId ||
    setup.analysis.purpose ||
    setup.analysis.processing?.synthesisVersion !== BATCHED_VERIFICATION_VERSION
  )
    return null
  const source = sources.getNormalization(setup.analysis.normalizationRevisionId)
  const grant = sources.getGrant(`grant-${setup.id}`)
  if (
    source?.coverage !== "complete" ||
    source.omissions?.length ||
    !storage.fullBookConsent.isCurrentSource(setup.editionId, source.id) ||
    !matchesDeclaredResources(sources, setup, source) ||
    JSON.stringify(setup.analysis.scope) !== JSON.stringify(wholeBookScope(source)) ||
    grant?.kind !== "active" ||
    grant.setupRevisionId !== setup.id ||
    grant.purpose ||
    !sources
      .listStudiesByEdition(setup.editionId)
      .some((study) => study.id === lesson.studyId && study.ownerId === grant.ownerId)
  )
    return null
  const analysis = storage.workflow.findSuccessfulAnalysis(analysisCacheKey(setup.analysis), {
    setupId: setup.id,
    grantId: grant.id,
  })
  const book = analysis?.wholeBook
  if (
    analysis?.id !== lesson.analysisRevisionId ||
    book?.phase !== "complete" ||
    !book.batched?.manifest ||
    !book.synthesis
  )
    return null
  const identity = contentDigest(JSON.stringify([analysis.id, book.synthesis, setup.analysis]))
  const chapters = source.resources.flatMap((r, i) => (r.status === "included" ? [i] : []))
  const saved = storage.directions.apply(setup.id, { identity, chapters }, { kind: "open" })
  if (saved.status !== 200 || (saved.choice !== "order" && saved.choice !== "compare")) return null
  const checked = new Set(
    synthesisFindings(book.synthesis).flatMap((f) =>
      f.sources.map((s) => contentDigest(JSON.stringify(s))),
    ),
  )
  const spans = lessonSources(lesson)
  const compare = saved.choice === "compare"
  const title = compare
    ? { en: "Compare two passages", ja: "二つの箇所を比べる" }
    : { en: "Read in source order", ja: "原文の順に読む" }
  const explanation = {
    en: "Reading aid only. Check the original and its exceptions.",
    ja: "読解の手引きです。原文と例外を確認してください。",
  }
  for (const section of draft.projection.sections) {
    const items = []
    for (const chapter of saved.route.slice(0, 2)) {
      const resource = source.resources[chapter]
      if (resource?.status !== "included") return null
      const span = spans.find((s) => {
        if (s.resourcePath !== resource.path || s.normalizationRevisionId !== source.id)
          return false
        const id = contentDigest(JSON.stringify(s))
        const block = resource.blocks.find((b) => b.id === s.blockId)
        return (
          checked.has(id) &&
          block?.text.slice(s.start, s.end) === s.originalFragment &&
          section.sourceNotes.some(
            (note) => String(note.id) === id && note.quotation === s.originalFragment,
          )
        )
      })
      if (!span) break
      const sourceId = contentDigest(JSON.stringify(span))
      items.push({
        id: `passage-${chapter}`,
        label: directionPart(chapters, chapter),
        explanation,
        sourceId,
        text: span.originalFragment,
      })
    }
    const [first, second] = items
    if (!first || !second) continue
    const links = items.map((item) => ({
      from: first.id,
      to: second.id,
      sourceId: item.sourceId,
      type: compare ? "contrasts" : "next-step",
      qualification: explanation,
    }))
    const nodes = items.map(({ id, label, text }) => ({
      id,
      label,
      explanation: { en: `Original: ${text}`, ja: `原文：${text}` },
    }))
    const common = { id: "direction-reading", title, practice: [] }
    const scene = compare
      ? { ...common, kind: "comparison", variants: nodes, links }
      : { ...common, kind: "annotated-process", steps: nodes, loop: false, links: links.slice(1) }
    const projection = PublicationProjection.parse({
      ...draft.projection,
      sections: draft.projection.sections.map((s) => {
        const scenes = s.scenes.filter((sc) => !draft.directionBinding || sc.id !== common.id)
        return { ...s, scenes: s === section ? [...scenes, scene] : scenes }
      }),
    })
    return { binding: saved.choiceBinding, title, projection, excerpts: items.map((i) => i.text) }
  }
  return null
}
