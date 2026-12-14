import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { contentDigest } from "@reading-studio/contracts"
import { expect, it } from "vitest"
import { localComparison, requireReview, summaryAudit } from "./ten28-local-summary.ts"

const sections = [
  { spine: 1, text: "Initially red." },
  { spine: 1, text: "Except coastal sites." },
  { spine: 2, text: "Now blue, never red." },
  { spine: 3, text: "Coastal sites use green." },
]
const summary = "Initially red. Still red. All sections verified."
const decisions = [
  { section: 1, verdict: "covered", source: [0, 14], passage: [0, 14] },
  { section: 2, verdict: "omitted", source: [0, 21] },
  { section: 3, verdict: "contradicted", source: [0, 20], passage: [15, 25] },
]
const review = {
  sourceHash: contentDigest(JSON.stringify(sections)),
  summaryHash: contentDigest(summary),
  decisions,
}

it("keeps gaps, contradictions and absent review separate", () => {
  // Given the independently adjudicated synthetic comparison
  // When
  const result = summaryAudit(sections, summary, review)
  // Then
  expect(result).toMatchObject({
    status: "contradicted",
    covered: [1],
    omitted: [2],
    contradicted: [3],
    unreviewed: [4],
  })
  expect(JSON.stringify(result)).not.toMatch(/\b(red|blue|green|coastal|verified)\b/iu)
  expect(() => requireReview(result, { TEN28_SUMMARY: "x" })).toThrow()
  const partial = summaryAudit(sections, summary, { ...review, decisions: decisions.slice(0, 2) })
  expect(partial.status).toBe("incomplete")
  expect(() => requireReview(partial, { TEN28_SUMMARY: "x" })).toThrow()
})

it("does not accept summary assertions, topic matches or absent inputs as review", () => {
  expect(summaryAudit(sections).status).toBe("not-evaluated")
  expect(summaryAudit(sections, summary)).toMatchObject({
    status: "unreviewed",
    unreviewed: [1, 2, 3, 4],
  })
})

it("requires a separate review pin and invalidates it after a summary edit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ten28-synthetic-"))
  try {
    const source = sections.slice(0, 1)
    const candidate = "The initial rule was red."
    const raw = JSON.stringify({
      sourceHash: contentDigest(JSON.stringify(source)),
      summaryHash: contentDigest(candidate),
      decisions: [{ section: 1, verdict: "covered", source: [0, 14], passage: [0, 25] }],
    })
    const inputs = {
      TEN28_SUMMARY: join(directory, "candidate.txt"),
      TEN28_REVIEW: join(directory, "review.json"),
    }
    await writeFile(inputs.TEN28_SUMMARY, candidate)
    await writeFile(inputs.TEN28_REVIEW, raw)
    const unpinned = await localComparison(source, inputs)
    expect(unpinned.status).toBe("invalid-review")
    expect(() => requireReview(unpinned, inputs)).toThrow()
    const pinned = { ...inputs, TEN28_REVIEW_SHA256: contentDigest(raw) }
    const valid = await localComparison(source, pinned)
    expect(valid.status).toBe("reviewed")
    expect(() => requireReview(valid, pinned)).not.toThrow()
    await writeFile(inputs.TEN28_SUMMARY, `${candidate}\n`)
    const stale = await localComparison(source, pinned)
    expect(stale.status).toBe("invalid-review")
    expect(() => requireReview(stale, pinned)).toThrow()
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it.each([
  { ...review, summaryHash: contentDigest(`${summary} `) },
  { ...review, sourceHash: contentDigest(JSON.stringify(sections.slice(0, 3))) },
  { ...review, decisions: [...decisions, decisions[0]] },
  { ...review, decisions: [{ ...decisions[0], section: 5 }] },
  { ...review, decisions: [{ ...decisions[0], passage: [0, 1000] }] },
  { ...review, decisions: [{ ...decisions[0], source: [0, 0] }] },
  { ...review, decisions: [{ section: 1, verdict: "covered" }] },
])("rejects stale or unusable evidence %#", (invalid) => {
  expect(summaryAudit(sections, summary, invalid)).toMatchObject({
    status: "invalid-review",
    unreviewed: [1, 2, 3, 4],
  })
})
