import {
  contentDigest,
  type NormalizationRevision,
  StudySetupRevision,
  wholeBookScope,
} from "@reading-studio/contracts"
import { defaultSettings, reviewedSourceBlocks } from "@reading-studio/providers"
import type { Storage } from "@reading-studio/storage"
import {
  buildIndex,
  discover,
  Index,
  originalPassage,
  passages,
  Query,
  recipe,
  searchText,
} from "../../apps/server/src/prose-search.ts"
import { indexCounts, limits } from "../../apps/server/src/sparse-context.ts"

export function localDiscovery(storage: Storage, source: NormalizationRevision) {
  const owner = storage.libraryOwnerId()
  const setup = StudySetupRevision.parse({
    id: "audit",
    studyId: "audit",
    editionId: source.editionId,
    analysis: {
      editionHash: source.editionHash,
      normalizationRevisionId: source.id,
      scope: wholeBookScope(source),
      provider: "openai",
      model: "offline",
      analysisPromptVersion: "offline",
      analysisSchemaVersion: "offline",
      settings: defaultSettings,
    },
    generation: { promptVersion: "offline", schemaVersion: "offline", settings: defaultSettings },
  })
  storage.sources.createStudy({ id: setup.studyId, ownerId: owner, editionId: setup.editionId })
  storage.sources.appendSetup({ record: setup, parentRevisionId: null })
  const blocks = reviewedSourceBlocks(setup, source)
  const counts = indexCounts()
  const result = {
    indexLimited: 1,
    persistedIndex: 0,
    passages: 0,
    emptyVectors: 0,
    navigable: 0,
    selfQueries: 0,
    selfLexicalFound: 0,
    selfHybridFound: 0,
    selfVectorFound: 0,
    relatedHits: 0,
    brokenLinks: 0,
    candidates: 0,
    linkedEdges: 0,
    invalidEdges: 0,
    acceptedEdges: 0,
    graphStored: 0,
  }
  if (blocks.reduce((sum, b) => sum + b.text.length, 0) > limits.units) return result
  const identity = contentDigest(
    JSON.stringify([recipe, owner, setup.id, source, setup.analysis.scope]),
  )
  const rows = passages(blocks, identity, counts)
  result.passages = counts.passages
  if (!rows) return result
  const built = buildIndex(rows, counts)
  if (!built) return result
  const payload = JSON.stringify(built)
  if (Buffer.byteLength(payload) > limits.bytes) return result
  storage.proseIndexes.save(setup.id, identity, payload)
  const index = Index.parse(storage.proseIndexes.load(setup.id, identity))
  if (
    JSON.stringify(index) !== payload ||
    index.length !== rows.length ||
    index.some((d, i) => d.id !== rows[i]?.id)
  )
    return result
  result.persistedIndex = 1
  result.indexLimited = 0
  result.emptyVectors = counts.emptyVectors
  const byId = new Map(rows.map((r) => [r.id, r]))
  for (const row of rows) if (originalPassage(source, row)) result.navigable++
  const samples = Math.min(24, rows.length)
  for (let i = 0; i < samples; i++) {
    const row = rows[Math.floor((i * (rows.length - 1)) / Math.max(1, samples - 1))]
    if (!row) throw new Error("Invalid sample")
    const prefix = row.text.slice(0, 256)
    const query = searchText.parse(prefix.isWellFormed() ? prefix : prefix.slice(0, -1))
    result.selfQueries++
    for (const mode of ["lexical", "hybrid", "vector", "related"] as const) {
      const request =
        mode === "related" ? { kind: "related", id: row.id } : { kind: "search", query, mode }
      const hits = discover(rows, index, Query.parse(request))?.hits
      if (!hits) throw new Error("No query result")
      for (const hit of hits)
        if (!byId.has(hit.id) || !originalPassage(source, hit)) result.brokenLinks++
      if (mode === "related") result.relatedHits += hits.length
      else if (hits.some((h) => h.id === row.id)) {
        const field = {
          lexical: "selfLexicalFound",
          hybrid: "selfHybridFound",
          vector: "selfVectorFound",
        } as const
        result[field[mode]]++
      }
    }
  }
  const graph = discover(rows, index, { kind: "graph" })
  if (!graph?.edges || graph.accepted !== false || graph.attribution !== "unverified")
    throw new Error("Invalid graph")
  result.candidates = graph.edges.length
  for (const edge of graph.edges) {
    const row = byId.get(edge.evidence.id)
    if (
      row &&
      !row.fragment &&
      row.text === edge.evidence.text &&
      row.blockId === edge.evidence.blockId &&
      row.resourcePath === edge.evidence.resourcePath &&
      row.start === edge.evidence.start &&
      row.end === edge.evidence.end &&
      row.text.includes(edge.from) &&
      row.text.includes(edge.to) &&
      originalPassage(source, row)
    )
      result.linkedEdges++
    else result.invalidEdges++
  }
  if (!result.invalidEdges && result.candidates)
    result.graphStored = Number(
      Boolean(
        storage.knowledge.graph(owner, setup.id, { index: identity, recipe, edges: graph.edges }),
      ),
    )
  return result
}
