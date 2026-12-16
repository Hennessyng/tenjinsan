import { link, mkdtemp, readdir, rm, symlink, unlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { NormalizationRevision } from "@reading-studio/contracts"
import { epubEntries, zipFixture } from "@reading-studio/ingestion/test-support"
import { expect, it } from "vitest"
import { aggregate } from "./ten31-private.ts"
import { audit, select } from "./ten31-private-audit.ts"
import { classify, proseCovered, textFloor } from "./ten31-private-gates.ts"
import { budget, surrogate } from "./ten31-private-plan.ts"

it("keeps the optimistic bound at the cap until another byte forces a ninth map", () => {
  expect(textFloor(256000)).toMatchObject({ minimumWindows: 8, attemptFloor: 64, impossible: 0 })
  expect(textFloor(256001)).toMatchObject({ minimumWindows: 9, attemptFloor: 70, impossible: 1 })
  expect(() => textFloor(0)).toThrow()
})

it("proves a text-only lower bound without using image costs or observed packing", async () => {
  const root = await mkdtemp(join(tmpdir(), "private-control-"))
  try {
    const bytes = zipFixture(
      epubEntries.map(({ name, text }) => ({
        name,
        text: text.replace(/<body>.*<\/body>/u, `<body><p>${"森".repeat(10667)}</p></body>`),
      })),
    )
    await writeFile(join(root, "control.epub"), bytes)
    expect(await audit(root, true, "control.epub")).toMatchObject({
      textBytes: 32001,
      minimumWindows: 2,
      attemptFloor: 28,
      impossible: 0,
      ten39: 0,
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("does not treat a missing resource, unclassified removal or a failed plan as coverage", () => {
  const source = NormalizationRevision.parse({
    id: "n",
    editionId: "e",
    editionHash: "0".repeat(64),
    parserVersion: "test",
    normalizerVersion: "test",
    coverage: "partial",
    resources: [
      { path: "s", role: "main-chapter", status: "excluded", reason: "missing-resource" },
    ],
    omissions: [
      { path: "s", reason: "missing-resource" },
      { path: "s", reason: "removed:unknown" },
    ],
  })
  expect(classify(source, 0)).toMatchObject({ structuralLoss: 1, unclassified: 1 })
  expect(budget(68, 40, true)).toMatchObject({
    minimumTotal: 652,
    parents: 34,
    minimumFindingChecks: 69,
    earlyShortfall: 96,
  })
})

it("distinguishes image-only spine entries from blank resources without interpreting pixels", async () => {
  const root = await mkdtemp(join(tmpdir(), "private-control-"))
  try {
    const bytes = zipFixture([
      ...epubEntries.map(({ name, text }) => ({
        name,
        text: text
          .replace(
            "</manifest>",
            '<item id="b" href="b.xhtml" media-type="application/xhtml+xml"/><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest>',
          )
          .replace("</spine>", '<itemref idref="b"/><itemref idref="c"/></spine>'),
      })),
      ...["b", "c"].map((id) => ({
        name: `book/${id}.xhtml`,
        text: `<html xmlns="http://www.w3.org/1999/xhtml"><body>${id === "b" ? '<img src="missing.jpg"/>' : ""}</body></html>`,
      })),
    ])
    await writeFile(join(root, "control.epub"), bytes)
    expect(await audit(root, true, "control.epub")).toMatchObject({
      imageOnly: 1,
      blankOriginal: 1,
      emptyDeclarations: 2,
      upstreamNonempty: 1,
      extractionMisses: 0,
      ten32: 0,
      admission: 0,
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("counts a declared image-only resource without excusing a lost prose resource", async () => {
  const root = await mkdtemp(join(tmpdir(), "private-control-"))
  try {
    const input = zipFixture([
      ...epubEntries.map(({ name, text }) => ({
        name,
        text: text
          .replace(
            "</manifest>",
            '<item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest>',
          )
          .replace("</spine>", '<itemref idref="b"/></spine>'),
      })),
      {
        name: "book/b.xhtml",
        text: '<html xmlns="http://www.w3.org/1999/xhtml"><body><img src="absent.jpg"/></body></html>',
      },
    ])
    await writeFile(join(root, "control.epub"), input)
    const report = await audit(root, true, "control.epub")
    expect(report).toMatchObject({
      spine: 2,
      upstreamNonempty: 1,
      imageOnly: 1,
      ten32: 1,
      ten33: 0,
      ten39SelfProbe: 1,
      ten39: 0,
      ten40: 0,
      graphIntegrity: 0,
    })
    if ("failed" in report) throw new Error("Missing synthetic report")
    for (const delta of [
      { matches: 0 },
      { upstreamNonempty: 2 },
      { upstreamNonempty: 0, matches: 0, imageOnly: 2 },
      { emptyDeclarations: 0 },
      { undeclared: 1 },
      { extractionMisses: 1 },
      { normalizationLoss: 1 },
      { assetMismatches: 1 },
      { missing: 1 },
      { headingLoss: 1 },
      { orderOrRole: 1 },
    ]) {
      expect(proseCovered({ ...report, ...delta })).toBe(false)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("retains boundaries and escaped byte sizes but not prose", () => {
  const input = 'Secret 山🌧 "\\\n café'
  const safe = surrogate(input)
  expect(safe).not.toMatch(/Secret|山|🌧|café/u)
  expect(safe.length).toBe(input.length)
  expect(Buffer.byteLength(JSON.stringify(JSON.stringify(safe)))).toBe(
    Buffer.byteLength(JSON.stringify(JSON.stringify(input))),
  )
  expect(budget(1, 17, true)).toMatchObject({
    earlyBlocked: 1,
    earlyShortfall: 4,
    minimumTotal: 90,
    minimumShortfall: 26,
  })
})

it("rejects ambiguous or linked input and never returns source metadata", async () => {
  const root = await mkdtemp(join(tmpdir(), "private-control-"))
  try {
    const file = join(root, "canary.epub")
    await writeFile(file, "unreadable")
    expect(await select(root, false)).toBeNull()
    await symlink(file, join(root, "other.epub"))
    expect(await select(root, true)).toBeNull()
    expect(await select(root, true, "other.epub")).toBeNull()
    expect(await select(root, true, "../canary.epub")).toBeNull()
    const selected = await select(root, true, "canary.epub")
    expect(selected).not.toBeNull()
    await selected?.file.close()
    await unlink(join(root, "other.epub"))
    await link(file, join(root, "alias"))
    expect(await select(root, true)).toBeNull()
    await unlink(join(root, "alias"))
    expect(await audit(root, true)).toEqual({ failed: 1, stage: 2 })
    expect(aggregate(JSON.stringify({ failed: 1, stage: 2, canary: "secret" }))).toBe(
      '{"failed":1,"stage":2}',
    )
    expect(await readdir(root)).toEqual(["canary.epub"])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("charges every repeated occurrence and covers all ordered text without opening admission", async () => {
  const root = await mkdtemp(join(tmpdir(), "private-control-"))
  try {
    const bytes = zipFixture([
      ...epubEntries.map(({ name, text }) => ({
        name,
        text: text
          .replace("</manifest>", '<item id="p" href="x.jpg" media-type="image/jpeg"/></manifest>')
          .replace(
            /<body>.*<\/body>/u,
            `<body>${"<h1>Canary</h1><p>森 🌧</p>".repeat(18)}<img src="x.jpg"/><img src="x.jpg"/></body>`,
          ),
      })),
      { name: "book/x.jpg", text: "not-jpeg" },
    ])
    await writeFile(join(root, "canary.epub"), bytes)
    const result = await audit(root, true)
    expect(aggregate(JSON.stringify(result))).toBe(JSON.stringify(result))
    expect(aggregate(JSON.stringify({ ...result, canary: 1 }))).toBeNull()
    expect(aggregate(JSON.stringify({ ...result, authorizedAttempts: 1 }))).toBeNull()
    expect(aggregate(JSON.stringify({ ...result, cap: 2048 }))).toBeNull()
    expect(result).toMatchObject({
      spine: 1,
      matches: 1,
      partial: 1,
      blocks: 36,
      images: 2,
      uniqueReferencedAssets: 1,
      expandedReferencedBytes: 16,
      unsupported: 2,
      ordered: 1,
      windows: 9,
      parents: 5,
      imageAttempts: 8,
      minimumReadingAttempts: 68,
      minimumTotal: 88,
      minimumShortfall: 24,
      admission: 0,
      earlyBlocked: 1,
      jobs: 0,
      attempts: 0,
      cleaned: 1,
      imageDeclarations: 1,
      unclassified: 0,
      passages: 36,
      navigable: 36,
      persistedIndex: 1,
      invalidEdges: 0,
      candidates: 0,
      ten40: 0,
      ten41: 0,
      ten46: 0,
      comparisonOrdered: 1,
      comparisonWindows: 2,
      comparisonImageAttempts: 8,
      recursiveValid: 1,
      recursiveRestarts: 1,
      recursiveOmissions: 1,
      recursiveBlocks: 36,
      recursiveImages: 2,
      recursiveAuthority: 0,
      recursiveSupportChecks: 1,
      recursiveOmissionChecks: 1,
      recursiveBase: 40,
      recursiveStress: 78,
      rootFloorBytes: expect.any(Number),
      rootOversize: 0,
      comparisonRootFloorBytes: 0,
      comparisonStressAttempts: 62,
      comparisonMeasuredMessages: 6,
      comparisonUnmeasuredMessages: 25,
    })
    expect(JSON.stringify(result)).not.toMatch(/canary|\.jpg|森|[a-f0-9]{64}/iu)
    expect(Object.values(result).every(Number.isSafeInteger)).toBe(true)
    expect(Object.keys(result).filter((k) => /^ten\d+$/u.test(k))).toHaveLength(15)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("does not credit claims from missing images, quoted definitions or broken locators", async () => {
  const root = await mkdtemp(join(tmpdir(), "private-control-"))
  try {
    const bytes = zipFixture(
      epubEntries.map(({ name, text }) => ({
        name,
        text: text.replace(
          /<body>.*<\/body>/u,
          '<body><p>Delta means shelter.</p><p>“River means sea.”</p><p>Delta supports shelter.</p><img/><img src="absent.jpg"/></body>',
        ),
      })),
    )
    await writeFile(join(root, "synthetic.epub"), bytes)
    const result = await audit(root, true, "synthetic.epub")
    expect(result).toMatchObject({
      images: 2,
      unavailable: 2,
      imageDeclarations: 1,
      unresolvedUses: 2,
      candidates: 2,
      graphIntegrity: 1,
      ten39: 0,
      linkedEdges: 2,
      invalidEdges: 0,
      acceptedEdges: 0,
      earlyBlocked: 1,
      ten33: 0,
      ten35: 0,
      ten40: 0,
      admission: 0,
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
