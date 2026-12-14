import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { prepareSourceDocument } from "@reading-studio/ingestion/source-document"
import { expect, it } from "vitest"
import { epubEntries, zipFixture } from "../../packages/ingestion/tests/fixtures.ts"
import { openLocalInput } from "./ten28-local-input.ts"
import { inspectOriginal, inventoryReport } from "./ten28-local-inventory.ts"
import { planningReport } from "./ten28-local-planning.ts"
import {
  auditSections,
  incompleteControl,
  localComparison,
  requireReview,
} from "./ten28-local-summary.ts"

it("detects a lost paragraph, supplement, heading and undisclosed image independently", async () => {
  // Given
  const directory = await mkdtemp(join(tmpdir(), "ten28-synthetic-"))
  try {
    const path = join(directory, "fixture.epub")
    const bytes = zipFixture([
      ...epubEntries.map((entry) => ({
        ...entry,
        text: entry.text
          .replace(
            "</manifest>",
            '<item id="art" href="art.xhtml" media-type="application/xhtml+xml"/></manifest>',
          )
          .replace("</spine>", '<itemref idref="nav" linear="no"/><itemref idref="art"/></spine>')
          .replace("</p>", '</p><section><p>Second paragraph</p></section><img alt="image"/>'),
      })),
      {
        name: "book/art.xhtml",
        text: '<html xmlns="http://www.w3.org/1999/xhtml"><body><img/></body></html>',
      },
    ])
    await writeFile(path, bytes)
    await using file = await openLocalInput(path, "book")
    const original = await inspectOriginal(file)
    const { normalization } = await prepareSourceDocument(file, { title: "Synthetic" })
    const [first] = normalization.resources
    if (first?.status !== "included") throw new TypeError("Missing synthetic chapter")
    // When
    const damaged = inventoryReport(original, {
      ...normalization,
      resources: [
        { ...first, blocks: first.blocks.slice(0, -1).map(({ heading, ...block }) => block) },
      ],
      omissions: [],
    })
    // Then
    expect(damaged.textLoss).toEqual([1])
    expect(damaged.headingLoss).toEqual([1])
    expect(damaged.missing).toEqual([2, 3])
    expect(damaged.undeclared).toEqual([1])
    expect(inventoryReport(original, normalization)).toMatchObject({
      spine: 3,
      supplementary: 1,
      matches: 2,
      declared: 3,
      reasons: { "removed:img": 2, "empty-text": 1 },
      noText: [3],
      headingLoss: [],
      textLoss: [],
      missing: [],
      undeclared: [],
    })
    const sections = auditSections(original)
    expect(sections.map((section) => section.spine)).toEqual([1, 1, 2])
    expect(incompleteControl(sections)).toMatchObject({ omitted: [2, 3], status: "incomplete" })
    expect(await planningReport(normalization)).toMatchObject({
      admission: "capacity-unknown",
      groups: 1,
      minimumWindows: 1,
      minimumPlannedAttempts: 22,
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

const selected = process.env.TEN28_EPUB
it.skipIf(!selected)(
  "audits one explicitly selected local EPUB offline",
  async () => {
    // Given
    if (!selected) throw new TypeError("Invalid selection")
    try {
      await using file = await openLocalInput(selected, "book")
      const before = await file.stat()
      if (!before.isFile()) throw new TypeError("Regular input required")
      // When
      const original = await inspectOriginal(file)
      const { normalization } = await prepareSourceDocument(file, { title: "Local audit" })
      const after = await file.stat()
      if (after.ctimeMs !== before.ctimeMs || after.size !== before.size)
        throw new TypeError("Input changed")
      const report = inventoryReport(original, normalization)
      // Then
      console.info(JSON.stringify(report))
      expect(report.textLoss).toEqual([])
      expect(report.headingLoss).toEqual([])
      expect(report.missing).toEqual([])
      expect(report.undeclared).toEqual([])
      expect(report.orderOrRole).toEqual([])
      expect(report.outsideLoss).toEqual([])
      const sections = auditSections(original)
      const control = incompleteControl(sections)
      expect(control.status).toBe("incomplete")
      expect(control.omitted.length).toBe(sections.length - 1)
      const actual = await localComparison(sections)
      console.info(
        JSON.stringify({
          textSections: sections.length,
          firstOnlyControl: { status: control.status, omitted: control.omitted.length },
          realSummary: actual,
        }),
      )
      console.info(JSON.stringify(await planningReport(normalization)))
      requireReview(actual)
    } catch {
      throw new TypeError("Local inventory failed; private diagnostics suppressed")
    }
  },
  60000,
)
