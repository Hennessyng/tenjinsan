import { crc32 } from "node:zlib"
import { expect, it } from "vitest"
import { docxEntries } from "../../packages/ingestion/tests/document-fixtures.ts"
import { epubEntries, zipFixture } from "../../packages/ingestion/tests/fixtures.ts"
import { extract } from "./ten29/corpus-support.ts"
import { persistedSource } from "./ten29/persisted-source.ts"

const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
)

function epub(bytes: Buffer) {
  return zipFixture([
    ...epubEntries.map(({ name, text }) => ({
      name,
      text: text
        .replace("</manifest>", '<item href="i.png" id="i" media-type="image/png"/></manifest>')
        .replace(
          "</body>",
          name === "book/chapter.xhtml" ? '<img src="i.png"/></body>' : "</body>",
        ),
    })),
    { name: "book/i.png", bytes, text: "" },
  ])
}

function docx() {
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  const drawing = "http://schemas.openxmlformats.org/drawingml/2006/main"
  const image = `<w:drawing><a:blip xmlns:a="${drawing}" xmlns:r="${rel}" r:embed="picture"/></w:drawing>`
  return zipFixture([
    ...docxEntries.map(({ name, text }) => ({
      name,
      text: text
        .replace("</Types>", '<Default Extension="png" ContentType="image/png"/></Types>')
        .replace(
          "Middle list</w:t>",
          `Middle list</w:t>${image}${image.replace("picture", "missing")}`,
        ),
    })),
    {
      name: "word/_rels/document.xml.rels",
      text: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="picture" Type="${rel}/image" Target="media/i.png"/></Relationships>`,
    },
    { name: "word/media/i.png", bytes: pixel, text: "" },
  ])
}

it("retains same-book DOCX drawing occurrences and missing relationships as losses", async () => {
  const { normalization } = await extract(docx(), "docx")
  expect(normalization).toMatchObject({
    coverage: "partial",
    assets: [
      { order: 1, resource: "word/document.xml", path: "word/media/i.png", state: "unreviewed" },
      { order: 2, resource: "word/document.xml", state: "unavailable" },
    ],
  })
})

it("binds a separate fixture check to an in-bounds region and invalidates it on correction", async () => {
  const bytes = epub(pixel)
  const book = await persistedSource(bytes, await extract(bytes, "epub"), { draftOnly: true })
  try {
    const source = book.normalization
    const selection = {
      revision: source.id,
      original: source.editionHash,
      asset: source.assets?.[0],
      region: { x: 0, y: 0, width: 1, height: 1 },
      recipient: "synthetic-only",
      decision: "affirmed",
    }
    const history = book.storage.knowledge
    const id = book.setup.id
    const review = (input: unknown) => history.review("owner-1", id, input)
    const interpret = { ...selection, stage: "interpret", category: "image" }
    expect(review({ ...interpret, region: { ...selection.region, x: 1 } })).toBeNull()
    const parent = review(interpret)
    expect(parent).toBeTruthy()
    const check = {
      ...selection,
      stage: "check",
      category: "candidate-with-image",
      parent,
      candidate: { kind: "visual-description", writer: "fixture", text: "Synthetic pixel" },
    }
    expect(review({ ...check, parent: "0".repeat(64) })).toBeNull()
    const checked = review(check)
    expect(checked).toBeTruthy()
    expect(review(check)).toBeNull()
    expect(history.correct("owner-1", id, { parent: checked, text: "Unclear" })).toBeTruthy()
    expect(review(interpret)).toBeNull()
    expect(review(check)).toBeNull()
    expect(history.read("owner-1", id)?.every((r) => !r.accepted && !r.dispatch)).toBe(true)
    expect(book.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
  } finally {
    await book.close()
  }
})

function ancillary(name: string, hex: string) {
  const body = Buffer.concat([Buffer.from(name), Buffer.from(hex, "hex")])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(body.length - 4)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

it("accepts bounded PNG color and density metadata only once before image data", async () => {
  const gamma = ancillary("gAMA", "0000b18f")
  const rgb = ancillary("sRGB", "03")
  const density = ancillary("pHYs", "00000ec400000ec401")
  const inspect = async (extra: Buffer, at = 33) => {
    const bytes = Buffer.concat([pixel.subarray(0, at), extra, pixel.subarray(at)])
    return (await extract(epub(bytes), "epub")).normalization.assets?.[0]?.state
  }
  expect(await inspect(Buffer.concat([gamma, rgb, density]))).toBe("unreviewed")
  for (const chunk of [gamma, rgb, density]) {
    expect(await inspect(Buffer.concat([chunk, chunk]))).toBe("unsupported")
    expect(await inspect(chunk, pixel.length - 12)).toBe("unsupported")
  }
  for (const chunk of [
    ancillary("sRGB", "04"),
    ancillary("sRGB", "0000"),
    ancillary("gAMA", "00000000"),
    ancillary("gAMA", "80000000"),
    ancillary("gAMA", "01"),
    ancillary("pHYs", "000000010000000102"),
    ancillary("pHYs", "00000001"),
    ...["tEXt", "iTXt", "zTXt", "iCCP"].map((name) => ancillary(name, "410042")),
  ])
    expect(await inspect(chunk)).toBe("unsupported")
})

it("retains dimensions only for a bounded PNG structure, never a safety certificate", async () => {
  const large = Buffer.from(pixel)
  large.writeUInt32BE(65535, 16)
  large.writeUInt32BE(crc32(large.subarray(12, 29)), 29)
  const corrupt = Buffer.from(pixel)
  corrupt[43] = 0
  for (const bytes of [pixel.subarray(0, 8), corrupt, Buffer.concat([pixel, pixel])]) {
    const { normalization } = await extract(epub(bytes), "epub")
    expect(normalization.assets).toMatchObject([{ state: "unsupported" }])
  }
  const oversized = await extract(epub(large), "epub")
  expect(oversized.normalization.assets).toMatchObject([{ state: "over-limit" }])
  const valid = await extract(epub(pixel), "epub")
  expect(valid.normalization.assets).toMatchObject([
    { state: "unreviewed", dimensions: { width: 1, height: 1 } },
  ])
})
