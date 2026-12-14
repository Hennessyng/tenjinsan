import { expect } from "vitest"
import { z } from "zod"
import { sizeJourney } from "../../packages/generation/src/journey-sizing.ts"
import { readPackedOffline } from "../../packages/generation/src/packed-reading.ts"
import { wirePayload } from "./ten29/processing-evidence.ts"

const citation = z.object({
  resourcePath: z.string(),
  blockId: z.string(),
  start: z.number(),
  end: z.number(),
})
const head = z.object({
  kind: z.string(),
  task: z.string().optional(),
  maps: z.array(z.object({ groupId: z.string(), partId: z.string() })).optional(),
  interpretations: z.array(z.object({ id: z.string() })).optional(),
})

export async function exerciseHierarchy(
  input: Parameters<typeof readPackedOffline>[0],
  scenario: "interrupted" | "complete" | "resume" | "lost",
  path: string,
) {
  const stages: string[] = []
  const leaves: string[] = []
  const citations: z.infer<typeof citation>[] = []
  const respond: Parameters<typeof readPackedOffline>[1] = async (request) => {
    const [raw, ...rest] = wirePayload(request.prompt)
    const { kind, maps, task, interpretations } = head.parse(raw)
    stages.push(task ?? kind)
    if (scenario === "lost" && stages.length === 12) throw new Error("lost terminal")
    if (kind === "chapter-map") {
      if (stages.length === 6 && scenario === "interrupted") return null
      const claims = rest.map((item) => {
        const span = citation.parse(item)
        const text = z.object({ text: z.string() }).parse(item).text
        const scalar = [...text][0]
        if (!scalar) throw new TypeError("Missing text")
        const anchor = { ...span, end: span.start + scalar.length }
        return { text: `Passage ${stages.length}`, citations: [anchor] }
      })
      const first = claims[0]?.citations[0]
      if (!first) throw new TypeError("Missing claim")
      citations.push(first)
      return {
        complete: true,
        claimStatus: "claims",
        purpose: null,
        summary: claims[0],
        claims,
        concepts: [],
        definitions: [],
        examples: [],
        qualifications: [],
        uncertainties: [],
      }
    }
    if (maps) {
      const start = kind === "packed-parent" ? leaves.length : 0
      if (kind === "packed-parent") leaves.push(...maps.map((m) => m.partId))
      return {
        complete: true,
        representedGroupIds: maps.map((m) => m.groupId),
        thesis: [],
        progression: [{ text: `Sequence ${start}`, citations: [citations[start]] }],
        connections: [],
        conflicts: [],
        changesOfPosition: [],
        uncertainties: [],
      }
    }
    return {
      decisions: interpretations?.map(({ id }) => ({
        id,
        verdict: "supported",
        explanation: "Test",
      })),
      mapCoverage:
        task === "map-omission" ? { verdict: "none", explanation: "Test", sources: [] } : null,
    }
  }
  const start = { path, mode: "create", limit: 7 } as const
  const resume = { path, mode: "resume", limit: 64 } as const
  if (scenario === "lost") {
    await expect(readPackedOffline(input, respond, { ...start, limit: 64 })).rejects.toThrow(
      "lost terminal",
    )
    expect(await readPackedOffline(input, respond, resume)).toMatchObject({ reason: "uncertain" })
    expect(stages).toHaveLength(12)
    return
  }
  if (scenario === "resume") {
    expect(await readPackedOffline(input, respond, start)).toMatchObject({ outcome: "paused" })
    expect(stages).toHaveLength(7)
    const changed = await readPackedOffline({ ...input, used: 1 }, respond, resume)
    expect(changed).toMatchObject({ reason: "stale" })
    expect(stages).toHaveLength(7)
  }
  const result = await readPackedOffline(input, respond, scenario === "resume" ? resume : undefined)
  expect(stages.slice(0, 6)).toEqual(Array(6).fill("chapter-map"))
  if (scenario === "interrupted") {
    expect(stages).toHaveLength(6)
    expect(result).toMatchObject({ outcome: "interrupted", completed: 5 })
    return
  }
  expect(stages.slice(6, 10)).toEqual([
    "packed-parent",
    "packed-parent",
    "packed-parent",
    "book-synthesis",
  ])
  if (result.outcome !== "checked-offline") throw new TypeError("Incomplete packed checks")
  expect(leaves).toEqual(result.manifest.maps.map((m) => m.partId))
  expect(result.receipts).toHaveLength(13)
  expect(result.reserved).toBe(58)
  const sizing = sizeJourney({
    packed: 23,
    reading: result.reading,
    images: 0,
    recovery: null,
    validation: null,
    followUps: 1,
    sections: 2,
    sharedCap: 64,
    prior: { probe: 1, recovery: 0, checks: 0, uncertain: 0, other: 0 },
  })
  expect(sizing).toMatchObject({ reserved: 66, shortfall: 3, oversized: [] })
  if (scenario === "resume") {
    expect(await readPackedOffline(input, respond, resume)).toEqual(result)
    expect(stages).toHaveLength(23)
  }
}
