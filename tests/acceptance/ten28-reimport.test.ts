import { epubSpineHash } from "@reading-studio/contracts"
import { createProductionApplication } from "@reading-studio/server/production-app"
import { ContractBoundaryError } from "@reading-studio/storage"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import { expect, it } from "vitest"
import { z } from "zod"
import {
  bookFixtureAuthority,
  bookFixtureCapacity,
} from "../../apps/worker/tests/book-map-route-fixture.ts"
import { wholeBookWorker } from "../../apps/worker/tests/whole-book-fixture.ts"
import { importBook, RulesAdapter } from "./ten28-book.ts"
import { exerciseNormalV4 } from "./ten29/normal-v4-fixture.ts"

const origin = "http://127.0.0.1:8787"
function server(book: Awaited<ReturnType<typeof importBook>>) {
  return createProductionApplication({
    storage: book.storage,
    privateRoot: book.privateDataRoot,
    capacity: bookFixtureCapacity,
    config: {
      databasePath: book.databasePath,
      host: "127.0.0.1",
      port: 8787,
      trustedOrigins: [origin],
      trustProxy: false,
    },
  })
}

it("does not certify mismatched historical extraction on same-byte reimport", async () => {
  // Given
  const book = await importBook("stale")
  try {
    // When / Then
    await expect(book.reimport()).rejects.toThrow(ContractBoundaryError)
    expect(book.storage.sources.epubRecheck(book.normalization.id)).toBeNull()
    expect(book.storage.sources.getNormalization(book.normalization.id)).toEqual(book.normalization)
  } finally {
    await book.close()
  }
})

it.each(["svg", "old-svg", "missing"] as const)(
  "keeps %s spine omissions separate from expected XHTML on strict Send",
  async (variant) => {
    // Given
    const book = await importBook(variant)
    try {
      const { normalization, storage, edition } = book
      const path = variant === "missing" ? "book/absent.xhtml" : "book/art.svg"
      const reason = variant === "missing" ? "missing-resource" : "non-text"
      expect(normalization.coverage).toBe("partial")
      expect(normalization.omissions).toEqual([{ path, reason }])
      expect(normalization.resources).toContainEqual({
        path,
        reason,
        role: "main-chapter",
        status: "excluded",
      })
      // When
      if (variant === "old-svg") await book.reimport()
      const result = await exerciseNormalV4(book, new RulesAdapter())
      // Then
      if (result.kind !== "processed") throw new TypeError("Unexpected strict refusal")
      expect(result.analysis.status).toBe("successful")
      const read = await server(book).request(
        `${origin}/api/checked-summaries/${normalization.id}/${result.setup.id}`,
      )
      expect(read.status).toBe(409)
      const proof = variant === "old-svg" ? storage.sources.epubRecheck(normalization.id) : edition
      expect(proof?.epubSpineHash).toBe(
        epubSpineHash(edition.originalHash, [
          { path: "book/rules.xhtml", role: "main-chapter" },
          { path: "book/middle.xhtml", role: "main-chapter" },
          { path: "book/final.xhtml", role: "main-chapter" },
          { path: "book/appendix.xhtml", role: "supplementary" },
        ]),
      )
    } finally {
      await book.close()
    }
  },
  30000,
)

it.each(["image", "cover", "historical"] as const)(
  "processes available strict text for %s but only shows a fully matched book",
  async (variant) => {
    // Given
    const book = await importBook(variant)
    try {
      const { sources } = book.storage
      const original = sources.getEdition(book.edition.id)
      if (variant === "historical") {
        expect(original?.epubSpineHash).toBeUndefined()
        await book.reimport()
        await book.reimport()
        expect(sources.getEdition(book.edition.id)).toEqual(original)
        expect(sources.getNormalization(book.normalization.id)).toEqual(book.normalization)
      } else {
        expect(book.normalization.coverage).toBe("partial")
        expect(book.normalization.omissions).toContainEqual({
          path: variant === "image" ? "book/rules.xhtml" : "book/cover.xhtml",
          reason: "removed:img",
        })
      }
      // When
      const result = await exerciseNormalV4(book, new RulesAdapter())
      // Then
      if (result.kind !== "processed") throw new TypeError("Unexpected strict refusal")
      expect(result.analysis.status).toBe("successful")
      const read = await server(book).request(
        `${origin}/api/checked-summaries/${book.normalization.id}/${result.setup.id}`,
      )
      expect(read.status).toBe(variant === "historical" ? 200 : 409)
    } finally {
      await book.close()
    }
  },
  30000,
)

it("preserves existing legacy-grant work without granting checked reader access", async () => {
  // Given
  const book = await importBook("historical")
  try {
    bookFixtureAuthority(book)
    const app = server(book)
    const draft = await app.request(`${origin}/api/study-setup/${book.normalization.id}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ provider: "chatgpt-subscription", model: "study-model" }),
    })
    const { setupId } = z.object({ setupId: z.string() }).parse(await draft.json())
    const grant = book.storage.sources.appendGrant({
      ...completeGraphFixtures("openrouter").grant,
      id: `grant-${setupId}`,
      setupRevisionId: setupId,
      categories: ["book-text", "derived-study-material", "reader-context"],
      destination: bookFixtureCapacity.destination,
    })
    // When
    const { pipeline, worker } = wholeBookWorker(book, new RulesAdapter())
    let analysis = pipeline.prepare(setupId, grant.id)
    for (let i = 0; i < 64 && analysis.status !== "successful"; i++) {
      await worker.runNext()
      analysis = pipeline.prepare(setupId, grant.id)
    }
    // Then
    expect(analysis.status).toBe("successful")
    const url = `${origin}/api/checked-summaries/${book.normalization.id}/${setupId}`
    expect((await app.request(url)).status).toBe(409)
    await book.reimport()
    expect((await app.request(url)).status).toBe(200)
  } finally {
    await book.close()
  }
}, 30000)
