import {
  assertNever,
  contentDigest,
  Digest,
  type NormalizationRevision,
  SourceSpan,
} from "@reading-studio/contracts"
import type { reviewedSourceBlocks } from "@reading-studio/providers"
import { z } from "zod"
import { contextWeights, indexCounts, limits } from "./sparse-context.ts"

export const recipe = "prose-context-5/nfkc-ja-bigram/sentence-512/adjacent-36-ppmi-8-top16"
const offset = z.number().int().min(0).max(4095).default(0)
const mode = z.enum(["lexical", "vector", "hybrid"]).default("hybrid")
export const searchText = z.string().trim().min(1).max(256)
export const Query = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("search"),
    query: searchText,
    mode,
    offset,
  }),
  z.strictObject({ kind: z.literal("related"), id: Digest, mode, offset }),
  z.strictObject({ kind: z.literal("graph") }),
])
type Blocks = readonly Pick<
  ReturnType<typeof reviewedSourceBlocks>[number],
  "resourcePath" | "blockId" | "text"
>[]
const fold = (text: string) => text.normalize("NFKC").toLowerCase()
export function literalMatch(text: string, phrase: string) {
  return phrase.length > 0 && fold(text).includes(fold(phrase))
}
const stop = new Set(["a", "the", "in", "of", "and", "to", "is", "means", "とは"])

function terms(text: string) {
  const tokens = fold(text).match(/[\p{Script=Latin}\p{N}]+|[\p{Script=Han}ぁ-んァ-ヶー]+/gu) ?? []
  return tokens.flatMap((token) => {
    if (/^[\p{Script=Latin}\p{N}]/u.test(token)) return stop.has(token) ? [] : [token]
    const chars = [...token]
    if (chars.length === 1) return chars
    return chars
      .slice(1)
      .map((c, i) => `${chars[i]}${c}`)
      .filter((t) => !stop.has(t))
  })
}

export const Passage = z.object({
  id: Digest,
  resourcePath: z.string(),
  blockId: z.string(),
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
  text: z.string().max(512),
  fragment: z.boolean(),
})
type Rows = z.infer<typeof Passage>[]

export function originalPassage(source: NormalizationRevision, row: Rows[number]) {
  const chapter = source.resources.findIndex((r) => r.path === row.resourcePath)
  const resource = source.resources[chapter]
  if (resource?.status !== "included") return null
  const block = resource.blocks.find((b) => b.id === row.blockId)
  if (!block || row.end > block.text.length || block.text.slice(row.start, row.end) !== row.text)
    return null
  const span = SourceSpan.safeParse({
    editionId: source.editionId,
    normalizationRevisionId: source.id,
    resourcePath: resource.path,
    blockId: block.id,
    start: row.start,
    end: row.end,
    originalFragment: row.text,
  })
  return span.success ? { chapter, span: span.data } : null
}

export function passages(blocks: Blocks, index: Digest, counts?: { passages: number }) {
  const rows: Rows = []
  for (const { resourcePath, blockId, text } of blocks) {
    for (const sentence of text.matchAll(/\S[\s\S]*?(?:[。！？]+|[.!?]+(?=\s|$)|\n|$)/gu)) {
      let start = sentence.index
      const stop = start + sentence[0].trimEnd().length
      const fragment = stop - start > 512
      while (start < stop) {
        if (rows.length >= limits.passages && !counts) return null
        let end = Math.min(stop, start + 512)
        if (end < stop) {
          const space = text.slice(start, end).lastIndexOf(" ")
          if (space > 0) end = start + space + 1
          else if (!text.slice(start, end).isWellFormed()) end--
        }
        if (counts) counts.passages++
        if (rows.length < limits.passages) {
          const id = contentDigest(JSON.stringify([index, resourcePath, blockId, start, end]))
          const span = { id, resourcePath, blockId, start, end, fragment }
          rows.push({ ...span, text: text.slice(start, end) })
        }
        start = end
      }
    }
  }
  return rows.length && (!counts || counts.passages <= limits.passages) ? rows : null
}
const Vector = z.array(z.tuple([z.string(), z.number().positive()])).max(limits.features)
export const Index = z.array(z.object({ id: Digest, words: z.array(z.string()), vector: Vector }))
type Index = z.infer<typeof Index>

function normalize(weights: ReadonlyMap<string, number>) {
  const norm = Math.sqrt([...weights.values()].reduce((sum, n) => sum + n * n, 0))
  return [...weights].map(([word, n]): [string, number] => [word, n / norm])
}

// Positive pointwise mutual information over nearby words in this book only.
export function buildIndex(rows: Rows, counts = indexCounts()): Index | null {
  if (rows.length > limits.passages) return null
  const documents = rows.map((row) => terms(row.text))
  const project = contextWeights(documents, counts)
  if (!project) return null
  const index: Index = []
  for (const [i, row] of rows.entries()) {
    const words = [...new Set(documents[i])]
    counts.lexicalTerms += words.length
    const weights = project(words)
    if (!weights) return null
    index.push({ id: row.id, words, vector: normalize(weights) })
  }
  return index
}

function relation({ fragment, ...row }: Rows[number], searchOnly = false) {
  if (fragment) return []
  const wording = fold(row.text)
  if (
    /[「」『』“”"'‘’:,;、()]|という|ではない|によれば|によると|かもしれ|とされ|と述べ|とは限ら|だろう|ならば/u.test(
      wording,
    ) ||
    /\b(no|not|never|says?|said|claims?|reports?|according|denies|if|unless|argues?|suggests?|believes?|may|might|possibly|perhaps|or|but|he|she|they|it|them|this|that)\b/u.test(
      wording,
    ) ||
    (!searchOnly && /\band\b/u.test(wording)) ||
    wording.match(/\b(?:means|supports|qualifies|contradicts)\b|とは/gu)?.length !== 1
  )
    return []
  const match =
    /^([^.!?。！？\n]{1,64}?)( means |とは| supports | qualifies | contradicts )([^.!?。！？\n]+)[.。]?$/iu.exec(
      row.text,
    )
  if (!match?.[1] || !match[2] || !match[3]) return []
  if (!match[1].trim() || !match[3].trim() || fold(match[1].trim()) === fold(match[3].trim()))
    return []
  const verb = fold(match[2].trim())
  const type = verb === "means" || verb === "とは" ? "defines" : verb
  return [{ from: match[1], to: match[3], type, evidence: row, layer: "source-pattern" }]
}

function equivalents(rows: Rows, phrase: string) {
  const labels = new Set<string>()
  if (!phrase) return labels
  for (const row of rows) {
    if (row.fragment) continue
    const pair = /^([a-z][a-z -]{0,60})\s*\(([\p{Script=Han}ぁ-んァ-ヶー]{2,32})\)[.。]?$/u.exec(
      fold(row.text),
    )
    if (!pair?.[1] || !pair[2]) continue
    const en = pair[1].trim()
    if (en === phrase) labels.add(pair[2])
    if (pair[2] === phrase) labels.add(en)
  }
  return labels.size === 1 ? labels : new Set<string>()
}

export function discover(rows: Rows, index: Index, query: z.infer<typeof Query>) {
  let vector: Map<string, number>
  let words: Set<string>
  let phrase = ""
  switch (query.kind) {
    case "graph":
      return {
        accepted: false,
        attribution: "unverified",
        edges: rows.flatMap((row) => relation(row)),
      }
    case "related": {
      const seed = index.find((row) => row.id === query.id)
      if (!seed) return null
      const anchor = rows.find((row) => row.id === query.id)
      const definition = anchor && relation(anchor)[0]
      if (definition?.type === "defines") phrase = fold(definition.from)
      words = new Set(seed.words)
      vector = new Map(seed.vector)
      break
    }
    case "search": {
      phrase = fold(query.query)
      words = new Set(terms(query.query))
      const weights = new Map<string, number>()
      for (const doc of index) {
        if (!doc.words.some((word) => words.has(word))) continue
        for (const [term, n] of doc.vector) weights.set(term, (weights.get(term) ?? 0) + n)
      }
      vector = new Map(normalize(weights))
      break
    }
    default:
      return assertNever(query)
  }
  const aliases = equivalents(rows, phrase)
  const hits = rows.flatMap((row, i) => {
    const doc = index[i]
    if (!doc || (query.kind === "related" && query.id === row.id)) return []
    const context = doc.vector.reduce((sum, [t, n]) => sum + n * (vector.get(t) ?? 0), 0)
    const exact = literalMatch(row.text, phrase) ? 1 : 0
    const lexical = exact + doc.words.filter((w) => words.has(w)).length / Math.max(1, words.size)
    const alias = [...aliases].find((label) => fold(row.text).includes(label))
    const definition = relation(row, query.kind === "search").some((edge) => {
      if (edge.type !== "defines") return false
      const subject = fold(edge.from)
      return subject === phrase || subject === `the term ${phrase}` || aliases.has(subject)
    })
    const caveat =
      /\b(except|unless|however|not|never|contradicts)\b|ただし|例外|一方|ではない/iu.test(row.text)
    const qualification = Boolean((lexical || alias) && caveat)
    let score: number
    switch (query.mode) {
      case "lexical":
        if (!lexical) return []
        score = lexical
        break
      case "vector":
        if (context < 0.05) return []
        score = context
        break
      case "hybrid":
        if (!lexical && !alias && context < 0.05) return []
        score = lexical + context + (alias ? 1 : 0) + (definition ? 5 : qualification ? 3 : 0)
        if (query.kind === "search" && fold(row.text.trim()) === phrase) score += 10
        break
      default:
        return assertNever(query.mode)
    }
    return [{ ...row, lexical, context, score, alias, definition, qualification }]
  })
  const end = query.offset + 20
  return {
    hits: hits.sort((a, b) => b.score - a.score).slice(query.offset, end),
    total: hits.length,
    next: end < hits.length ? end : null,
    offset: query.offset,
  }
}
