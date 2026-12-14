import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { epubAssets } from "../../packages/ingestion/src/epub-assets.ts"
import { epubEntries, zipFixture } from "../../packages/ingestion/tests/fixtures.ts"
import { measureBook, measurementLine } from "./ten31-local-measure.ts"

function segment(marker: number, payload: Buffer) {
  const size = payload.length + 2
  return Buffer.concat([Buffer.from([255, marker, size >> 8, size & 255]), payload])
}

const start = Buffer.from([255, 216])
const end = Buffer.from([255, 217])
const quant = segment(219, Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 1)]))
const tables = segment(
  196,
  Buffer.concat([0, 16].map((id) => Buffer.concat([Buffer.from([id, 1]), Buffer.alloc(16)]))),
)
const metadata = segment(225, Buffer.from("synthetic-canary"))
const frame = (marker: number, high = 0) =>
  segment(marker, Buffer.from([8, 0, 1, high, 1, 1, 1, 17, 0]))
const scan = (low: number, high: number) => segment(218, Buffer.from([1, 1, 0, low, high, 0]))
const baseline = Buffer.concat([
  start,
  metadata,
  quant,
  frame(192),
  tables,
  scan(0, 63),
  Buffer.from([63]),
  end,
])
const progressive = Buffer.concat([
  start,
  quant,
  frame(194),
  tables,
  scan(0, 0),
  Buffer.from([127]),
  scan(1, 63),
  Buffer.from([127]),
  end,
])

function inventory(bytes: Buffer, repeats = 1) {
  const path = "book/i.jpg"
  const { assets, record } = epubAssets(new Map([[path, bytes]]), [{ path, media: "image/jpeg" }])
  for (let i = 0; i < repeats; i++) record("book/main.xhtml", "i.jpg")
  return assets
}

it("inventories baseline and progressive structure without exposing metadata or accepting pixels", () => {
  for (const bytes of [baseline, progressive]) {
    const assets = inventory(bytes)
    expect(assets).toMatchObject([{ state: "unreviewed", dimensions: { width: 1, height: 1 } }])
    expect(JSON.stringify(assets)).not.toContain("canary")
    for (let i = 0; i < bytes.length; i++)
      expect(inventory(bytes.subarray(0, i))[0]?.state).not.toBe("unreviewed")
  }
})

it("refuses malformed frames, missing tables, illegal scans, empty data and trailing bytes", () => {
  const entropy = Buffer.from([63])
  const head = [start, quant, frame(192), tables]
  for (const pieces of [
    [start, Buffer.from([255, 225, 0, 1]), ...head.slice(1), scan(0, 63), entropy, end],
    [start, frame(192), scan(0, 63), entropy, end],
    [...head, frame(192), scan(0, 63), entropy, end],
    [...head, scan(1, 63), entropy, end],
    [...head, scan(0, 63), end],
    [...head, scan(0, 63), entropy, Buffer.from([255, 208]), entropy, end],
    [start, quant, frame(194), tables, scan(1, 63), entropy, end],
    [baseline, end],
  ])
    expect(inventory(Buffer.concat(pieces))[0]?.state).toBe("unsupported")
  expect(inventory(Buffer.concat([start, frame(192, 16), end]))[0]?.state).toBe("over-limit")
  const padded = Buffer.concat([
    start,
    ...Array<Buffer>(15).fill(segment(224, Buffer.alloc(64000))),
    baseline.subarray(2),
  ])
  expect(inventory(padded, 9).at(-1)?.state).toBe("over-limit")
})

it("reads each local path once while preserving the expanded recovery ceiling", () => {
  const padded = Buffer.concat([
    start,
    ...Array<Buffer>(15).fill(segment(224, Buffer.alloc(64000))),
    baseline.subarray(2),
  ])
  const files = new Map([
    ["book/a.jpg", padded],
    ["book/b.jpg", padded],
  ])
  const read = vi.spyOn(files, "get")
  const inventory = epubAssets(
    files,
    [...files.keys()].map((path) => ({ path, media: "image/jpeg" })),
  )
  inventory.record("book/main.xhtml", "https://invalid.example/x")
  for (let i = 0; i < 9; i++) inventory.record("book/main.xhtml", "a.jpg")
  inventory.record("book/other.xhtml", "b.jpg")
  expect(read).toHaveBeenCalledTimes(2)
  expect(inventory.assets.filter((asset) => asset.state === "unreviewed")).toHaveLength(8)
  expect(inventory.assets.slice(-2)).toMatchObject([
    { state: "over-limit" },
    { state: "over-limit" },
  ])
  expect(inventory.accounting()).toMatchObject({
    inspected: 2,
    inspectionBytes: 2 * padded.length,
    recoveryBytes: 10 * padded.length,
    recoveryExcess: 10 * padded.length - 8_388_608,
    recoveryBlocked: 2,
    expandedOnlyUses: 2,
    inspectionBlockedUses: 0,
  })
  const unique = Array.from({ length: 9 }, (_, i) => `book/${i}.jpg`)
  const distinct = epubAssets(
    new Map(unique.map((path) => [path, padded])),
    unique.map((path) => ({ path, media: "image/jpeg" })),
  )
  for (let i = 0; i < unique.length; i++) distinct.record("book/main.xhtml", `${i}.jpg`)
  expect(distinct.accounting()).toMatchObject({
    inspected: 8,
    inspectionBlocked: 1,
    expandedOnlyUses: 0,
    inspectionBlockedUses: 1,
    inspectionBytes: padded.length * 8,
    recoveryBlocked: 1,
  })
})

it("separates one image omission per chapter from 40 uses of five distinct entries", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jpeg-fixture-"))
  try {
    const file = join(dir, "example.epub")
    const images = Array.from({ length: 5 }, (_, i) => ({
      name: `book/${i}.jpg`,
      bytes: baseline,
      text: "",
    }))
    const manifest = images
      .map((_, i) => `<item id="i${i}" href="${i}.jpg" media-type="image/jpeg"/>`)
      .join("")
    const uses = images
      .map((_, i) => `<img src="${i}.jpg"/>`)
      .join("")
      .repeat(8)
    await writeFile(
      file,
      zipFixture([
        ...epubEntries.map(({ name, text }) => ({
          name,
          text: text
            .replace("</manifest>", `${manifest}</manifest>`)
            .replace("</p>", `</p>${uses}`),
        })),
        ...images,
      ]),
    )
    const counts = await measureBook(file)
    expect(counts).toMatchObject({
      partial: 1,
      imageOmissions: 1,
      images: 40,
      resolvedImageUses: 40,
      unreviewed: 40,
      uniqueReferencedAssets: 5,
      inspected: 5,
      inspectionBytes: 5 * baseline.length,
      recoveryBytes: 40 * baseline.length,
      uniqueReferencedBytes: 5 * baseline.length,
      expandedReferencedBytes: 40 * baseline.length,
      decoded: 0,
      confirmed: 0,
    })
    expect(measurementLine(counts)).not.toMatch(/canary|\.jpg|[a-f0-9]{64}/iu)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
