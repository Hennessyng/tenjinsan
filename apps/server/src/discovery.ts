import { once } from "node:events"
import { Worker } from "node:worker_threads"
import { contentDigest, SetupRevisionId, wholeBookScope } from "@reading-studio/contracts"
import { reviewedSourceBlocks } from "@reading-studio/providers"
import type { Storage } from "@reading-studio/storage"
import type { Hono } from "hono"
import { z } from "zod"
import type { AppEnvironment } from "./middleware/access.ts"
import { discover, Index, originalPassage, Passage, Query, recipe } from "./prose-search.ts"
import { limits } from "./sparse-context.ts"

const Built = z.object({ rows: z.array(Passage), index: Index, payload: z.string().nullable() })
async function prepare(workerData: unknown) {
  const worker = new Worker(new URL("./prose-index.worker.ts", import.meta.url), {
    execArgv: ["--experimental-transform-types"],
    workerData,
  })
  try {
    const [reply] = await once(worker, "message", { signal: AbortSignal.timeout(30000) })
    return Built.nullable().parse(reply)
  } catch (error) {
    if (error instanceof Error) return null
    throw error
  } finally {
    await worker.terminate()
  }
}

export function configureDiscovery(app: Hono<AppEnvironment>, storage: Storage) {
  const { sources, proseIndexes } = storage
  let warm: { identity: string; data: z.infer<typeof Built> } | undefined
  let pending: { identity: string; work: ReturnType<typeof prepare> } | undefined
  const failures = new Map<string, number>()
  app.on(["GET", "POST"], "/api/discovery/:setup", async (context) => {
    context.header("Cache-Control", "private, no-store")
    const missing = () => context.json({ error: "not-found" }, 404)
    const limited = () => context.json({ error: "local-index-unavailable" }, 503)
    const opening = context.req.method === "GET"
    const body: unknown = opening
      ? { kind: "related", id: context.req.query("passage") }
      : await context.req.json().catch(() => null)
    const query = Query.safeParse(body)
    if (!query.success) return context.json({ error: "invalid-discovery-request" }, 400)
    const id = SetupRevisionId.safeParse(context.req.param("setup"))
    const setup = id.success ? sources.getSetup(id.data) : null
    if (!setup) return missing()
    const owner = context.get("ownerId")
    const studies = sources.listStudiesByEdition(setup.editionId)
    if (!studies.some((s) => s.id === setup.studyId && s.ownerId === owner)) return missing()
    const source = sources.getNormalization(setup.analysis.normalizationRevisionId)
    if (!source || source.editionHash !== setup.analysis.editionHash) return missing()
    if (opening && context.req.query("revision") !== source.id) return missing()
    const current = () =>
      sources.getLatestSetup(setup.studyId)?.id === setup.id &&
      storage.fullBookConsent.isCurrentSource(setup.editionId, source.id)
    if (!current()) return context.json({ error: "stale-source" }, 409)
    const scope = setup.analysis.scope
    const identity = contentDigest(JSON.stringify([recipe, owner, setup.id, source, scope]))
    let reused = true
    if (warm?.identity !== identity) {
      if ((failures.get(identity) ?? 0) > Date.now()) return limited()
      if (pending && pending.identity !== identity)
        return context.json({ error: "local-index-busy" }, 503)
      if (!pending) {
        const blocks = reviewedSourceBlocks(setup, source)
        if (blocks.reduce((n, b) => n + b.text.length, 0) > limits.units) return limited()
        const cached = proseIndexes.load(setup.id, identity)
        pending = { identity, work: prepare({ blocks, identity, cached }) }
      }
      const active = pending
      const data = await active.work.finally(() => {
        if (active === pending) pending = undefined
      })
      if (!data) {
        const oldest = failures.keys().next()
        if (failures.size >= 16 && !oldest.done) failures.delete(oldest.value)
        failures.set(identity, Date.now() + 60_000)
        return limited()
      }
      failures.delete(identity)
      if (!current()) return context.json({ error: "stale-source" }, 409)
      if (warm?.identity !== identity && data.payload !== null) {
        proseIndexes.save(setup.id, identity, data.payload)
        reused = false
      }
      warm = { identity, data: { ...data, payload: null } }
    }
    if (opening) {
      const row = warm.data.rows.find((r) => r.id === context.req.query("passage"))
      const edition = sources.getEdition(setup.editionId)
      if (!row || !edition || edition.id !== source.editionId) return missing()
      const original = originalPassage(source, row)
      if (!original) return missing()
      if (context.req.query("return") === "1")
        return context.json({ index: identity, study: setup.studyId })
      return context.json({ edition, normalization: source, ...original })
    }
    const result = discover(warm.data.rows, warm.data.index, query.data)
    if (!result) return missing()
    if (
      "edges" in result &&
      !storage.knowledge.graph(owner, setup.id, {
        index: identity,
        recipe,
        edges: result.edges,
      })
    )
      return limited()
    const fullScope = JSON.stringify(scope) === JSON.stringify(wholeBookScope(source))
    return context.json({
      ...result,
      recipe,
      index: identity,
      revision: source.id,
      chapters: source.resources.map((resource) => resource.path),
      reused,
      coverage: fullScope ? source.coverage : "partial",
      readingCredit: false,
    })
  })
}
