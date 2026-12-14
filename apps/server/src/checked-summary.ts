import {
  analysisCacheKey,
  BATCHED_VERIFICATION_VERSION,
  contentDigest,
  SetupRevisionId,
  type StudySetupRevision,
  synthesisFindings,
  wholeBookScope,
} from "@reading-studio/contracts"
import { savedReading } from "@reading-studio/generation"
import { matchesDeclaredResources } from "@reading-studio/providers"
import { ContractBoundaryError, type Storage, StoredRecordError } from "@reading-studio/storage"
import type { Hono } from "hono"
import type { AppEnvironment } from "./middleware/access.ts"
import { readingView } from "./reading-view.ts"

export function checkedReaderSetup(storage: Storage, setup: StudySetupRevision) {
  return (
    !setup.analysis.purpose &&
    setup.analysis.processing?.synthesisVersion === BATCHED_VERIFICATION_VERSION &&
    storage.fullBookConsent.isCurrentSource(setup.editionId, setup.analysis.normalizationRevisionId)
  )
}

export function configureCheckedSummary(app: Hono<AppEnvironment>, storage: Storage) {
  const { sources, workflow } = storage
  const path = "/api/checked-summaries/:revision/:setup"
  const progress = "/api/reading-progress/:revision/:setup"
  app.on(["GET", "POST"], [path, progress], async (context) => {
    const editing = context.req.method === "POST"
    const reading = context.req.path.startsWith("/api/reading-progress/")
    if (reading && editing) return context.body(null, 405)
    const input: unknown = editing ? await context.req.json().catch(() => null) : null
    context.header("Cache-Control", "private, no-store")
    const unavailable = () => context.json({ error: "checked-summary-unavailable" }, 409)
    const owner = context.get("ownerId")
    const id = SetupRevisionId.safeParse(context.req.param("setup"))
    try {
      const setup = id.success ? sources.getSetup(id.data) : null
      if (
        !setup ||
        setup.analysis.normalizationRevisionId !== context.req.param("revision") ||
        !sources
          .listStudiesByEdition(setup.editionId)
          .some((study) => study.id === setup.studyId && study.ownerId === owner)
      )
        return context.json({ error: "not-found" }, 404)
      if (
        !checkedReaderSetup(storage, setup) ||
        sources.getLatestSetup(setup.studyId)?.id !== setup.id
      )
        return unavailable()
      const normalization = sources.getNormalization(setup.analysis.normalizationRevisionId)
      const grant = sources.getGrant(`grant-${setup.id}`)
      if (
        !normalization ||
        !matchesDeclaredResources(sources, setup, normalization) ||
        JSON.stringify(setup.analysis.scope) !== JSON.stringify(wholeBookScope(normalization)) ||
        grant?.kind !== "active" ||
        grant.ownerId !== owner ||
        grant.setupRevisionId !== setup.id ||
        grant.purpose
      )
        return unavailable()
      const analysis = workflow.findSuccessfulAnalysis(analysisCacheKey(setup.analysis), {
        setupId: setup.id,
        grantId: grant.id,
      })
      const book = analysis?.wholeBook
      const complete = normalization.coverage === "complete" && !normalization.omissions?.length
      if (reading) {
        const snapshot = savedReading(storage.execution, setup, normalization)
        if (!snapshot) return unavailable()
        const verified = Boolean(
          complete &&
            analysis?.status === "successful" &&
            book?.phase === "complete" &&
            book.batched?.manifest &&
            book.synthesis &&
            snapshot.totals.processed === snapshot.totals.included,
        )
        return context.json({ ...snapshot, verified, setup: setup.id, revision: normalization.id })
      }
      if (
        !complete ||
        analysis?.status !== "successful" ||
        book?.phase !== "complete" ||
        !book.batched?.manifest ||
        !book.synthesis
      )
        return unavailable()
      const anchor = context.req.query("anchor")
      if (editing || anchor !== undefined) {
        const identity = contentDigest(
          JSON.stringify([analysis.id, book.synthesis, setup.analysis]),
        )
        const chapters = normalization.resources.flatMap((resource, i) =>
          resource.status === "included" ? [i] : [],
        )
        const result = storage.directions.apply(
          setup.id,
          { identity, chapters },
          editing ? input : { kind: "open" },
        )
        if (result.status !== 200) return context.json(result, result.status)
        const reading = readingView(normalization, synthesisFindings(book.synthesis), result)
        if (editing) return context.json({ ...result, view: reading?.view ?? null })
        if (!anchor || !reading || result.binding !== context.req.query("binding"))
          return unavailable()
        const passage = reading.view.passages.find((p) => p.anchor === anchor)
        const edition = sources.getEdition(setup.editionId)
        if (!passage || !edition) return unavailable()
        return context.json({
          edition,
          normalization,
          chapter: passage.chapter,
          span: reading.spans.get(passage.anchor),
        })
      }
      return context.json({
        setupId: setup.id,
        normalizationId: normalization.id,
        analysisId: analysis.id,
        partCount: book.parts.length,
        findings: synthesisFindings(book.synthesis),
      })
    } catch (error) {
      if (error instanceof ContractBoundaryError || error instanceof StoredRecordError)
        return unavailable()
      throw error
    }
  })
}
