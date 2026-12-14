import {
  BlockId,
  contentDigest,
  Digest,
  type NormalizationRevision,
  RecoverySelection,
  ResourcePath,
  recoveryReview,
  SetupRevisionId,
  type StudySetupRevision,
} from "@reading-studio/contracts"
import type Database from "better-sqlite3"
import { z } from "zod"

const evidence = z.strictObject({
  id: Digest,
  resourcePath: ResourcePath,
  blockId: BlockId,
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
  text: z.string().min(1).max(512),
})
const Edge = z.strictObject({
  evidence,
  from: z.string().min(1),
  to: z.string().min(1),
  type: z.enum(["defines", "supports", "qualifies", "contradicts"]),
  layer: z.literal("source-pattern"),
})
const base = {
  version: z.literal("local-history-1"),
  setupId: SetupRevisionId,
  source: Digest,
  revision: z.number().int().positive(),
  dispatch: z.literal(false),
  accepted: z.literal(false),
}
export const Edit = z.strictObject({ parent: Digest, text: z.string().trim().min(1).max(4096) })
export const LocalNote = z.strictObject({
  order: z.number().int().positive(),
  text: Edit.shape.text,
})
export const KnowledgeRecord = z.discriminatedUnion("kind", [
  z.strictObject({ ...base, kind: z.literal("note"), ...LocalNote.shape }),
  z.strictObject({ ...base, kind: z.literal("review"), selection: RecoverySelection }),
  z.strictObject({ ...base, kind: z.literal("correction"), ...Edit.shape }),
  z.strictObject({
    ...base,
    kind: z.literal("graph"),
    index: Digest,
    recipe: z.enum([
      "prose-context-1/nfkc-ja-bigram/512/positive-pmi-8",
      "prose-context-2/nfkc-ja-bigram/sentence-512/positive-pmi-8",
      "prose-context-3/nfkc-ja-bigram/sentence-512/positive-pmi-8",
      "prose-context-4/nfkc-ja-bigram/sentence-512/adjacent-36-ppmi-8-top16",
      "prose-context-5/nfkc-ja-bigram/sentence-512/adjacent-36-ppmi-8-top16",
    ]),
    edges: z.array(Edge).max(4096),
  }),
])
type Record = z.infer<typeof KnowledgeRecord>
type Entry = Record & { id: Digest }
export function followsInterpretation(
  record: Extract<Record, { kind: "review" }>,
  entries: readonly Entry[],
  heads: ReadonlyMap<number, Digest>,
) {
  const { selection } = record
  if (selection.stage !== "check" || !selection.region) return true
  const parent = entries.find((item) => item.id === selection.parent)
  return (
    parent?.kind === "review" &&
    heads.get(selection.asset.order) === parent.id &&
    parent.selection.stage === "interpret" &&
    parent.selection.decision === "affirmed" &&
    JSON.stringify(parent.selection.region) === JSON.stringify(selection.region)
  )
}
export type Binding = { readonly source: NormalizationRevision; readonly setup: StudySetupRevision }
export function fingerprint({ source, setup }: Binding) {
  return contentDigest(JSON.stringify([source, setup.analysis.scope]))
}

function anchored(binding: Binding, graph: Extract<Record, { kind: "graph" }>) {
  return graph.edges.every(({ evidence: anchor, from, to, type }) => {
    const { resourcePath, blockId, start, end, text } = anchor
    const resource = binding.source.resources.find((r) => r.path === resourcePath)
    if (resource?.status !== "included") return false
    const block = resource.blocks.find((b) => b.id === blockId)
    const scope = binding.setup.analysis.scope.selected.find((s) => s.resourcePath === resourcePath)
    if (!block || !scope?.blockIds.includes(blockId) || end > block.text.length) return false
    const id = contentDigest(JSON.stringify([graph.index, resourcePath, blockId, start, end]))
    if (anchor.id !== id || block.text.slice(start, end) !== text) return false
    const phrase = text.replace(/[.。]$/u, "")
    if (!phrase.startsWith(from) || !phrase.endsWith(to)) return false
    const verb = phrase.slice(from.length, -to.length).toLowerCase()
    return type === "defines" ? [" means ", "とは"].includes(verb) : verb === ` ${type} `
  })
}

const Row = z.object({ id: Digest, record_json: z.string() })
export function history(sqlite: Database.Database, binding: Binding) {
  const rows = sqlite
    .prepare("SELECT id, record_json FROM knowledge_history WHERE setup_id=? ORDER BY revision")
    .all(binding.setup.id)
  const entries: (Record & { id: Digest })[] = []
  const heads = new Map<number, Digest>()
  const source = fingerprint(binding)
  for (const row of rows) {
    const { id, record_json } = Row.parse(row)
    const record = KnowledgeRecord.parse(JSON.parse(record_json))
    if (
      contentDigest(record_json) !== id ||
      record.setupId !== binding.setup.id ||
      record.revision !== entries.length + 1 ||
      record.source !== source
    )
      throw new TypeError("Invalid history binding")
    switch (record.kind) {
      case "note":
        if (!binding.source.assets?.[record.order - 1]) throw new TypeError("Unknown asset")
        heads.set(record.order, id)
        break
      case "review": {
        const review = recoveryReview(binding.source, record.selection)
        if (!review.selection || !followsInterpretation(record, entries, heads))
          throw new TypeError("Invalid recovery evidence")
        heads.set(review.selection.asset.order, id)
        break
      }
      case "correction": {
        const head = [...heads].find(([, value]) => value === record.parent)
        if (!head) throw new TypeError("Stale correction")
        heads.set(head[0], id)
        break
      }
      case "graph":
        if (!anchored(binding, record)) throw new TypeError("Invalid graph evidence")
        break
    }
    entries.push({ ...record, id })
  }
  return { entries, heads }
}
