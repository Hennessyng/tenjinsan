import type { NormalizationRevision } from "@reading-studio/contracts"
import { expect } from "vitest"
import { readingProgress } from "../../packages/generation/src/reading-progress.ts"

export function checkRemaining(source: NormalizationRevision, format: string) {
  const ranges = source.resources.flatMap((resource) =>
    resource.status === "included"
      ? resource.blocks.map(({ id, text }) => ({
          resourcePath: resource.path,
          blockId: id,
          start: 0,
          end: text.length,
        }))
      : [],
  )
  const included = ranges.reduce((sum, range) => sum + range.end, 0)
  const totals = readingProgress(source, {
    parts: [{ status: "complete", ranges, attempts: [{ state: "response-received" }] }],
  })
  expect(totals).toMatchObject({
    recovered: included,
    included,
    planned: included,
    transmitted: included,
    processed: included,
    unsent: 0,
    uncertain: 0,
    extraction: "partial",
  })
  if (format === "epub" || format === "pdf")
    expect(source.resources.map((r) => r.status)).toEqual([
      "included",
      "excluded",
      "included",
      "included",
    ])
}
