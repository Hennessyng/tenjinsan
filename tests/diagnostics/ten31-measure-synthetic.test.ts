import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { epubEntries, zipFixture } from "../../packages/ingestion/tests/fixtures.ts"
import { measureBook, measurementLine } from "./ten31-local-measure.ts"

it("fails the count-only test instead of reporting a successful failed measurement", () => {
  expect(() => measurementLine({ failed: 1 })).toThrow("Measurement unavailable")
})

it("reports only aggregate numbers across partial text, repeated images and both packers", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synthetic-measure-"))
  try {
    const file = join(dir, "canary.epub")
    const content = "<h1>Canary</h1><p>森 River shore.</p>".repeat(12)
    const bytes = zipFixture([
      ...epubEntries.map(({ name, text }) => ({
        name,
        text: text
          .replace("</manifest>", '<item href="x.jpg" id="i" media-type="image/jpeg"/></manifest>')
          .replace(
            /<body>.*<\/body>/u,
            `<body>${content}<img src="x.jpg"/><img src="x.jpg"/></body>`,
          ),
      })),
      { name: "book/x.jpg", text: "not-jpeg" },
    ])
    await writeFile(file, bytes)
    const report = await measureBook(file)
    expect(report).toMatchObject({
      matches: 1,
      textLoss: 0,
      partial: 1,
      images: 2,
      unsupported: 2,
      jpegEntries: 1,
      imageBytes: 8,
      groups: 12,
      auditSections: 12,
      eligibleBytes: Buffer.byteLength("Canary森 River shore.") * 12,
      oldWindows: 12,
      oldAttempts: 88,
      cap: 64,
      indexedPassages: 24,
      pairLimit: 300000,
      coordinateLimit: 1000000,
      byteLimit: 8388608,
      featureLimit: 16,
      indexLimited: 0,
    })
    expect(report.crossWindows).toBeLessThan(12)
    expect(report.vectorBytes).toBeGreaterThan(0)
    expect(Object.values(report).every(Number.isSafeInteger)).toBe(true)
    expect(JSON.stringify(report)).not.toMatch(/canary|\.jpg|[a-f0-9]{64}/iu)
    const long = epubEntries.map(({ name, text }) => ({
      name,
      text: text.replace("Archive safety fixture.", "Word. ".repeat(4100)),
    }))
    await writeFile(file, zipFixture(long))
    expect(await measureBook(file)).toMatchObject({
      indexLimited: 1,
      passageExcess: 5,
      indexedPassages: 0,
      vectorBytes: 0,
    })
    const isolated = epubEntries.map(({ name, text }) => ({
      name,
      text: text.replace("Archive safety fixture.", "Solo. … …。 2026. 森。 Echo echo. the."),
    }))
    await writeFile(file, zipFixture(isolated))
    const isolatedCounts = await measureBook(file)
    expect(isolatedCounts).toMatchObject({
      passages: 7,
      emptyVectors: 6,
      emptyNoTerms: 2,
      emptySingleTerm: 4,
      emptyNumeric: 1,
      emptyJapanese: 1,
      emptyPunctuation: 1,
      exactSearchable: 7,
      emptyExactSearchable: 6,
      navigable: 7,
      emptyNavigable: 6,
    })
    expect(measurementLine(isolatedCounts)).not.toMatch(/solo|echo|森/iu)
    const wide = epubEntries.map(({ name, text }) => ({
      name,
      text: text.replace("Archive safety fixture.", `${"x".repeat(255)}🐋.`),
    }))
    await writeFile(file, zipFixture(wide))
    expect(await measureBook(file)).toMatchObject({
      passages: 2,
      exactSearchable: 1,
      prefixOnly: 1,
      emptyPrefixOnly: 1,
      emptyExactSearchable: 0,
      navigable: 2,
    })
    await writeFile(file, "canary")
    expect(await measureBook(file)).toEqual({ failed: 1 })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)
