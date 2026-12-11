import type { OutlineContent } from "@reading-studio/contracts"
import { generationStage } from "@reading-studio/generation/provider-stages"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  executeManagedOutline as execute,
  managedOutlineSafetyFixture,
} from "./managed-outline-safety-fixture.ts"
import { outlineContractFixture } from "./outline-contract-fixture.ts"

const fixtures: ReturnType<typeof outlineContractFixture>[] = []
const managed: Awaited<ReturnType<typeof managedOutlineSafetyFixture>>[] = []
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new TypeError("Network forbidden")
    }),
  )
})
afterEach(async () => {
  try {
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    for (const fixture of fixtures.splice(0)) fixture.close()
    for (const fixture of managed.splice(0)) await fixture.close()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
})
function given() {
  const fixture = outlineContractFixture()
  fixtures.push(fixture)
  return fixture
}
async function current() {
  const fixture = await managedOutlineSafetyFixture()
  managed.push(fixture)
  return fixture
}
const mutations = [
  {
    name: "qualification ID",
    change: (good: OutlineContent) => ({
      ...good,
      qualifications: good.qualifications.map((item) => ({ ...item, id: "changed" })),
    }),
  },
  {
    name: "qualification text",
    change: (good: OutlineContent) => ({
      ...good,
      qualifications: good.qualifications.map((item) => ({ ...item, text: "changed" })),
    }),
  },
  {
    name: "qualification citation",
    change: (good: OutlineContent) => ({
      ...good,
      qualifications: good.qualifications.map((item) => ({
        ...item,
        sources: item.sources.map((span) => ({ ...span, blockId: "foreign" })),
      })),
    }),
  },
  {
    name: "dropped qualifications",
    change: (good: OutlineContent) => ({ ...good, qualifications: [] }),
  },
  { name: "exclusions", change: (good: OutlineContent) => ({ ...good, excludedAreas: [] }) },
  {
    name: "question index",
    change: (good: OutlineContent) => ({
      ...good,
      sections: good.sections.map((section) => ({ ...section, questionIndex: 99 })),
    }),
  },
  {
    name: "section citation",
    change: (good: OutlineContent) => ({
      ...good,
      sections: good.sections.map((section) => ({
        ...section,
        sources: section.sources.map((span) => ({ ...span, blockId: "foreign" })),
      })),
    }),
  },
  {
    name: "visual citation",
    change: (good: OutlineContent) => ({
      ...good,
      sections: good.sections.map((section) => ({
        ...section,
        visualEvidence: section.sources.map((span) => ({ ...span, blockId: "foreign" })),
      })),
    }),
  },
] as const

it.each(mutations)(
  "rejects changed $name without rewriting output or approving lessons",
  ({ change }) => {
    const { stage, good, storage, brief } = given()
    const invalid = change(good)
    const before = JSON.stringify(invalid)
    expect(stage.schema.safeParse(invalid).success).toBe(false)
    expect(JSON.stringify(invalid)).toBe(before)
    expect(storage.outlines.current(brief.studyId)).toBeNull()
    expect(storage.counts()).toMatchObject({ jobs: 0, attempts: 0, lessons: 0 })
  },
)

it.each(["invalid JSON", "retained qualifications", "question index"] as const)(
  "sends bounded safe repair feedback for %s and counts both application attempts",
  async (kind) => {
    const fixture = await current()
    const { good, storage, job, brief, flow } = fixture
    const bad =
      kind === "invalid JSON"
        ? "{INVALID_PRIVATE_DIAGNOSTIC"
        : JSON.stringify(
            kind === "question index"
              ? {
                  ...good,
                  sections: good.sections.map((section) => ({ ...section, questionIndex: 99 })),
                }
              : {
                  ...good,
                  qualifications: good.qualifications.map((item) => ({
                    ...item,
                    id: "PRIVATE_DIAGNOSTIC",
                  })),
                },
          )
    const { result, requests } = await execute(fixture, [bad, JSON.stringify(good)])
    expect(result.state).toBe("completed")
    expect(requests).toHaveLength(2)
    expect(
      z
        .object({
          schemaRepair: z.object({
            format: z.literal("json-only"),
            issues: z
              .array(
                z.object({ code: z.string(), path: z.array(z.union([z.string(), z.number()])) }),
              )
              .min(1)
              .max(8),
          }),
        })
        .safeParse(JSON.parse(requests[1]?.prompt.split("\n")[0] ?? "{}")).success,
    ).toBe(true)
    expect(requests[1]?.prompt).not.toContain("PRIVATE_DIAGNOSTIC")
    expect(storage.execution.getRun(job.runId)).toMatchObject({
      reservedCalls: 2,
      budget: { maxCalls: 2, maxSchemaRepairs: 1 },
    })
    expect(storage.execution.listAttempts(job.runId)).toHaveLength(2)
    expect(storage.outlines.current(brief.studyId)).toBeNull()
    expect(await flow.requests()).toHaveLength(9)
    await flow.invoke({ fixtureAction: "supported" })
    expect(storage.outlines.current(brief.studyId)?.draft.content).toEqual(good)
    expect(
      storage.outlines.approved(storage.outlines.current(brief.studyId)?.draft.id ?? ""),
    ).toBeNull()
    expect(storage.counts().lessons).toBe(0)
    expect(await flow.requests()).toHaveLength(10)
  },
)

it("stops invalid output at the existing attempt allowance without approving or starting lessons", async () => {
  const fixture = await current()
  const { result, requests } = await execute(fixture, ["not-json", "not-json"])
  expect(result).toMatchObject({
    state: "failed",
    error: { code: "malformed-output", retryable: false },
  })
  expect(requests).toHaveLength(2)
  expect(fixture.storage.execution.getRun(fixture.job.runId)?.reservedCalls).toBe(2)
  expect(fixture.storage.outlines.current(fixture.brief.studyId)).toBeNull()
  expect(fixture.storage.counts().lessons).toBe(0)
  expect(await fixture.flow.requests()).toHaveLength(9)
})

it("accepts repeated valid question indices but requires the current brief approval", () => {
  const { storage, stage, good, job, brief } = given()
  expect(stage.schema.safeParse(good).success).toBe(true)
  storage.briefs.decide({ studyId: brief.studyId, revisionId: brief.id, action: "revise" })
  expect(() => generationStage(storage, job)).toThrow("Current approved brief required")
})

it("measures repair feedback before reserving an attempt that cannot fit the request limit", async () => {
  const fixture = await current()
  const { result, requests } = await execute(fixture, ["not-json"], async (request, nativeBytes) =>
    request.schemaRepair ? 32001 : nativeBytes,
  )
  expect(result).toMatchObject({
    state: "failed",
    error: { code: "capacity-limit", retryable: false },
  })
  expect(requests).toHaveLength(1)
  expect(fixture.storage.execution.listAttempts(fixture.job.runId)).toHaveLength(1)
  expect(fixture.storage.execution.getRun(fixture.job.runId)?.reservedCalls).toBe(1)
  expect(fixture.storage.outlines.current(fixture.brief.studyId)).toBeNull()
  expect(fixture.storage.counts().lessons).toBe(0)
  expect(await fixture.flow.requests()).toHaveLength(8)
})
