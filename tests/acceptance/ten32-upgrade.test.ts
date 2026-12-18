import { createHash } from "node:crypto"
import { analysisCacheKey, assertNever, NormalizationRevision } from "@reading-studio/contracts"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import * as child from "../../packages/ingestion/src/pdf-subprocess.ts"
import { pdfFixture } from "../../packages/ingestion/tests/document-fixtures.ts"
import { extract } from "./ten29/corpus-support.ts"
import { persistedSource } from "./ten29/persisted-source.ts"

afterEach(() => {
  vi.restoreAllMocks()
})

it.each(["missing", "changed", "reordered"] as const)(
  "keeps the original PDF page identity when worker output is %s",
  async (fault) => {
    const bytes = pdfFixture(["Opening", "Middle", "Final"])
    const run = child.runPdfProcess
    vi.spyOn(child, "runPdfProcess").mockImplementation(async (...args) => {
      const result = z
        .object({
          pages: z.array(z.union([z.string(), z.object({ page: z.number(), text: z.string() })])),
        })
        .passthrough()
        .parse(JSON.parse(await run(...args)))
      switch (fault) {
        case "missing":
          result.pages.splice(1, 1)
          break
        case "changed":
          return JSON.stringify(result).replace("Middle", "Altered")
        case "reordered":
          result.pages.reverse()
          break
        default:
          return assertNever(fault)
      }
      return JSON.stringify(result)
    })
    const { normalization } = await extract(bytes, "pdf")
    expect(normalization.coverage).toBe("partial")
    expect(normalization.omissions).toContainEqual({
      path: "pdf/page-2",
      reason: `${fault}-content`,
    })
    expect(normalization.resources[2]).toMatchObject({
      path: "pdf/page-3",
      blocks: [{ text: "Final", locator: { page: 3 } }],
    })
  },
)

it("keeps legacy work bound to its original revision after an identical-byte upgrade", async () => {
  const bytes = Buffer.from("Original 本文 𠮷")
  const current = await extract(bytes, "txt")
  const key = [current.edition.originalHash, "txt-parser-2", "txt-normalizer-2", "inventory-1"]
  const legacy = NormalizationRevision.parse({
    ...current.normalization,
    id: `normalization-${createHash("sha256").update(JSON.stringify(key)).digest("hex")}`,
  })
  const book = await persistedSource(bytes, { edition: current.edition, normalization: legacy })
  try {
    const { sources, fullBookConsent } = book.storage
    const before = book.storage.counts()
    const grant = sources.getGrant("grant-whole")
    expect(grant?.kind).toBe("active")
    const fresh = sources.persistDocument(current)
    expect(sources.persistDocument(current)).toEqual(fresh)
    expect(sources.getNormalization(legacy.id)).toEqual(legacy)
    expect(sources.getSetup(book.setup.id)).toEqual(book.setup)
    expect(sources.getGrant("grant-whole")).toEqual(grant)
    expect(fullBookConsent.isCurrentSource(current.edition.id, legacy.id)).toBe(false)
    expect(fullBookConsent.isCurrentSource(current.edition.id, fresh.normalization.id)).toBe(true)
    expect(analysisCacheKey(book.setup.analysis)).not.toBe(
      analysisCacheKey({ ...book.setup.analysis, normalizationRevisionId: fresh.normalization.id }),
    )
    expect(book.storage.counts()).toMatchObject({ grants: before.grants, jobs: 0, attempts: 0 })
  } finally {
    await book.close()
  }
})
