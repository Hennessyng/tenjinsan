import { epubTextHash } from "@reading-studio/contracts"
import { createProductionApplication } from "@reading-studio/server/production-app"
import { expect, it } from "vitest"
import { z } from "zod"
import {
  bookFixtureAuthority,
  bookFixtureCapacity,
  bookFixtureTurns,
} from "../../apps/worker/tests/book-map-route-fixture.ts"
import { epubEntries, zipFixture } from "../../packages/ingestion/tests/fixtures.ts"
import { importBook } from "./ten28-book.ts"
import { extract } from "./ten29/corpus-support.ts"

it("preserves parsed text across a surrogate-safe long paragraph split", async () => {
  // Given
  const text = `${"x".repeat(99999)}𠮷末尾`
  const bytes = zipFixture(
    epubEntries.map((entry) =>
      entry.name === "book/chapter.xhtml"
        ? { ...entry, text: entry.text.replace("</body>", `<p>${text}</p></body>`) }
        : entry,
    ),
  )
  // When
  const { edition, normalization } = await extract(bytes, "epub")
  const included = normalization.resources.filter((r) => r.status === "included")
  // Then
  expect(included.flatMap((r) => r.blocks.map((b) => b.text))).toContain("𠮷末尾")
  expect(edition.epubTextHash).toBe(epubTextHash(edition.originalHash, included))
})

it.each(["middle", "appendix", "paragraph", "historical"] as const)(
  "refuses direct strict Send and checked reads after silent loss of %s",
  async (drop) => {
    // Given
    const book = await importBook(drop)
    try {
      expect(book.normalization.coverage).toBe("complete")
      expect(book.normalization.resources).toHaveLength(
        drop === "middle" || drop === "appendix" ? 3 : 4,
      )
      if (drop === "paragraph") {
        const middle = book.normalization.resources[1]
        expect(middle?.status === "included" && middle.blocks.map((b) => b.text)).toEqual([
          "Middle: coastal sites are exempt.",
          "Keep this note.",
        ])
      }
      bookFixtureAuthority(book)
      const origin = "http://127.0.0.1:8787"
      const app = createProductionApplication({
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
      const post = (path: string, body: unknown) =>
        app.request(`${origin}/api/study-setup/${path}`, {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify(body),
        })
      const draft = await post(book.normalization.id, {
        provider: "chatgpt-subscription",
        model: "study-model",
      })
      const { setupId } = z.object({ setupId: z.string() }).parse(await draft.json())
      const path = `${book.normalization.id}/${setupId}`
      // When
      const sent = await post(path, { decision: "send" })
      // Then
      expect(sent.status).toBe(409)
      expect(await sent.json()).toMatchObject({ error: "epub-inventory", transmission: "not-sent" })
      expect(book.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
      expect(bookFixtureTurns(book)).toEqual([])
      const read = await app.request(`${origin}/api/checked-summaries/${path}`)
      expect(read.status).toBe(409)
      expect(await read.json()).toEqual({ error: "checked-summary-unavailable" })
    } finally {
      await book.close()
    }
  },
)
