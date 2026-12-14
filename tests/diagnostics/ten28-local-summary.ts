import { assertNever, contentDigest, Digest } from "@reading-studio/contracts"
import { z } from "zod"
import { openLocalInput } from "./ten28-local-input.ts"
import type { inspectOriginal } from "./ten28-local-inventory.ts"

type Section = { readonly spine: number; readonly text: string }

export function auditSections(original: Awaited<ReturnType<typeof inspectOriginal>>) {
  return original.spine.flatMap(
    (r) => r.body?.passages.map((text) => ({ spine: r.ordinal, text })) ?? [],
  )
}

const span = z.tuple([z.number().int().nonnegative(), z.number().int().positive()])
const anchor = { section: z.number().int().positive(), source: span }
const reviewSchema = z.strictObject({
  sourceHash: Digest,
  summaryHash: Digest,
  decisions: z.array(
    z.discriminatedUnion("verdict", [
      z.strictObject({ ...anchor, verdict: z.literal("covered"), passage: span }),
      z.strictObject({ ...anchor, verdict: z.literal("contradicted"), passage: span }),
      z.strictObject({ ...anchor, verdict: z.literal("omitted") }),
    ]),
  ),
})

function resolves(text: string, [start, end]: z.infer<typeof span>) {
  return (
    end <= text.length &&
    start < end &&
    Boolean(text.slice(start, end).trim()) &&
    !/[\uDC00-\uDFFF]/u.test(text.charAt(start)) &&
    !/[\uD800-\uDBFF]/u.test(text.charAt(end - 1))
  )
}

export function summaryAudit(sections: readonly Section[], summary?: string, review?: unknown) {
  const all = sections.map((_, index) => index + 1)
  const empty = { covered: [], omitted: [], contradicted: [], unreviewed: all }
  if (!summary?.trim()) return { ...empty, status: "not-evaluated" }
  if (review === undefined) return { ...empty, status: "unreviewed" }
  const invalid = { ...empty, status: "invalid-review" }
  const parsed = reviewSchema.safeParse(review)
  if (
    !parsed.success ||
    parsed.data.sourceHash !== contentDigest(JSON.stringify(sections)) ||
    parsed.data.summaryHash !== contentDigest(summary)
  )
    return invalid
  const seen = new Set<number>()
  const counts: Record<"covered" | "omitted" | "contradicted", number[]> = {
    covered: [],
    omitted: [],
    contradicted: [],
  }
  for (const decision of parsed.data.decisions) {
    const { section, source } = decision
    const actual = sections[section - 1]
    if (!actual || seen.has(section) || !resolves(actual.text, source)) return invalid
    switch (decision.verdict) {
      case "covered":
      case "contradicted":
        if (!resolves(summary, decision.passage)) return invalid
        break
      case "omitted":
        break
      default:
        return assertNever(decision)
    }
    seen.add(section)
    counts[decision.verdict].push(section)
  }
  const unreviewed = all.filter((ordinal) => !seen.has(ordinal))
  const status = counts.contradicted.length
    ? "contradicted"
    : !seen.size
      ? "unreviewed"
      : counts.covered.length === all.length
        ? "reviewed"
        : "incomplete"
  return { ...counts, status, unreviewed }
}

export function incompleteControl(sections: readonly Section[]) {
  const summary = sections[0]?.text
  if (!summary || sections.length < 2) return summaryAudit(sections)
  let offset = 0
  const decisions = sections.map(({ text }, index) => {
    const start = offset
    offset += text.length
    const anchor = { section: index + 1, source: [0, text.length] }
    return summary.slice(start, offset) === text
      ? { ...anchor, verdict: "covered", passage: [start, offset] }
      : { ...anchor, verdict: "omitted" }
  })
  return summaryAudit(sections, summary, {
    sourceHash: contentDigest(JSON.stringify(sections)),
    summaryHash: contentDigest(summary),
    decisions,
  })
}

async function privateText(path: string) {
  await using file = await openLocalInput(path, "evidence")
  const before = await file.stat()
  if (!before.isFile() || before.size > 1024 * 1024) throw new RangeError("Invalid audit input")
  const buffer = Buffer.alloc(before.size + 1)
  const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
  if (bytesRead !== before.size || before.ctimeMs !== (await file.stat()).ctimeMs)
    throw new TypeError("Unstable audit input")
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    buffer.subarray(0, bytesRead),
  )
}

export async function localComparison(sections: readonly Section[], inputs = process.env) {
  const { TEN28_SUMMARY, TEN28_REVIEW, TEN28_REVIEW_SHA256 } = inputs
  if (!TEN28_SUMMARY) return summaryAudit(sections)
  const summary = await privateText(TEN28_SUMMARY)
  if (!TEN28_REVIEW) return summaryAudit(sections, summary)
  const raw = await privateText(TEN28_REVIEW)
  const review: unknown = contentDigest(raw) === TEN28_REVIEW_SHA256 ? JSON.parse(raw) : null
  return summaryAudit(sections, summary, review)
}

export function requireReview(actual: ReturnType<typeof summaryAudit>, inputs = process.env) {
  const requested = [inputs.TEN28_SUMMARY, inputs.TEN28_REVIEW, inputs.TEN28_REVIEW_SHA256].some(
    (value) => value !== undefined,
  )
  if (requested && actual.status !== "reviewed") throw new TypeError("Review failed")
}
