import { NormalizationRevision } from "@reading-studio/contracts"
import { authorizeSource, inputCoverage, sourceInput } from "@reading-studio/providers"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import { afterEach, expect, it, vi } from "vitest"
import { managedProviderFixture, providerStage } from "./managed-provider-fixture.ts"
import { managedWorkflowFixture } from "./managed-workflow-fixture.ts"

const fixtures: Awaited<ReturnType<typeof managedProviderFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
function sourceDocument(text: string, partial: boolean) {
  return NormalizationRevision.parse({
    ...completeGraphFixtures().normalization,
    coverage: partial ? "partial" : "complete",
    omissions: partial ? [{ path: "pdf/page-2", reason: "no-selectable-text" }] : [],
    resources: [
      {
        path: "pdf/page-1",
        role: "main-chapter",
        status: "included",
        blocks: [{ id: "early", text, locator: { kind: "pdf", page: 1 } }],
      },
      {
        path: "pdf/page-3",
        role: "supplementary",
        status: "included",
        blocks: [{ id: "final", text: "Final", locator: { kind: "pdf", page: 3 } }],
      },
    ],
  })
}
async function fixture(text = "Early", partial = false) {
  const document = sourceDocument(text, partial)
  const flow = await managedProviderFixture({}, document)
  fixtures.push(flow)
  return { ...flow, job: flow.claim(), document }
}

it("sends every reviewed range with page locations and records transmission separately from processing", async () => {
  // Given
  const flow = await fixture("Early middle", true)
  await flow.respond({ answer: "synthetic" })
  // When
  const result = await flow.runner.execute(flow.job, providerStage)
  // Then
  expect(result.state).toBe("completed")
  const requests = await flow.requests()
  expect(requests).toHaveLength(1)
  const text = requests[0]?.input[0]?.text ?? ""
  expect(JSON.parse(text.slice(text.lastIndexOf("\n") + 1))).toMatchObject([
    {
      text: "Early middle",
      resourcePath: "pdf/page-1",
      start: 0,
      end: 12,
      locator: { kind: "pdf", page: 1 },
    },
    {
      text: "Final",
      resourcePath: "pdf/page-3",
      start: 0,
      end: 5,
      locator: { kind: "pdf", page: 3 },
    },
  ])
  const attempt = flow.storage.execution.listAttempts(flow.job.runId)[0]
  if (!attempt) throw new TypeError("Missing actual managed receipt")
  const receipt = flow.storage.execution.getAttemptReceipt(attempt.id)
  expect(receipt && JSON.parse(new TextDecoder().decode(receipt))).toMatchObject({
    inputCoverage: {
      extraction: "partial",
      transmission: "reviewed-scope",
      processing: "not-established",
      omissions: [{ path: "pdf/page-2", reason: "no-selectable-text" }],
      ranges: [
        { blockId: "early", start: 0, end: 12 },
        { blockId: "final", start: 0, end: 5 },
      ],
    },
  })
  expect(flow.network).not.toHaveBeenCalled()
})

it.each([
  { name: "escaped ASCII", text: "\\".repeat(40000) },
  { name: "UTF-8", text: "早🧭".repeat(7000) },
])(
  "accounts for $name reviewed input under the room policy without slicing source",
  async ({ name, text }) => {
    const document = sourceDocument(text, false)
    const flow = await managedWorkflowFixture({ document, allowSendRefusal: true })
    try {
      if (name === "UTF-8") {
        expect(text.length).toBeLessThan(32000)
        expect(Buffer.byteLength(text, "utf8")).toBeGreaterThan(32000)
      }
      const before = flow.storage.sources.getNormalization(document.id)
      if (name === "UTF-8") {
        expect(flow.sent.status).toBe(200)
        expect(flow.storage.sources.getGrant(flow.grantId)?.kind).toBe("active")
        const plan = flow.storage.sources.getSetup(flow.setupId)?.analysis.processing?.plan
        if (!plan || !before) throw new TypeError("Missing complete signed source plan")
        const ranges = plan.flatMap((part) => part.ranges)
        for (const resource of before.resources)
          if (resource.status === "included")
            for (const block of resource.blocks) {
              expect(
                ranges
                  .filter(
                    (range) => range.resourcePath === resource.path && range.blockId === block.id,
                  )
                  .map((range) => block.text.slice(range.start, range.end))
                  .join(""),
              ).toBe(block.text)
            }
        expect(flow.storage.counts().jobs).toBeGreaterThan(1)
      } else {
        expect(flow.sent.status).toBe(422)
        expect(await flow.sent.json()).toMatchObject({
          error: "scope-limit",
          coverage: { reason: "attempt-budget-limit", transmission: "not-sent" },
        })
        const review = await flow.app.request(
          `http://127.0.0.1:8787/api/study-setup/${flow.normalizationId}/${flow.setupId}`,
        )
        expect(await review.json()).toMatchObject({
          preparation: { state: "blocked", reason: "attempt-budget-limit" },
        })
        expect(flow.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
      }
      expect(await flow.requests()).toEqual([])
      expect(flow.storage.counts().attempts).toBe(0)
      expect(flow.storage.sources.getNormalization(document.id)).toEqual(before)
      expect(flow.network).not.toHaveBeenCalled()
    } finally {
      await flow.close()
    }
  },
)

it.each([
  { text: "Early middle", start: 2, end: 5, length: 12, slice: "rly" },
  { text: "早🧭後", start: 1, end: 3, length: 4, slice: "🧭" },
])(
  "accounts for every untransmitted UTF-16 range in $text",
  async ({ text, start, end, length, slice }) => {
    const flow = await fixture(text)
    const { blocks, normalization } = authorizeSource(flow.authority, flow.job)
    const sent = sourceInput(blocks, { blockId: "early", start, end })
    expect(sent[0]?.text).toBe(slice)
    expect(sent[0]?.text.isWellFormed()).toBe(true)
    const coverage = inputCoverage({ normalization, approved: blocks, sent, prompt: "synthetic" })
    expect(coverage).toMatchObject({
      transmission: "window-only",
      untransmittedRanges: [
        { resourcePath: "pdf/page-1", blockId: "early", start: 0, end: start },
        { resourcePath: "pdf/page-1", blockId: "early", start: end, end: length },
        { resourcePath: "pdf/page-3", blockId: "final", start: 0, end: 5 },
      ],
    })
    if (!coverage.untransmittedRanges)
      throw new TypeError("Missing required unsent range inventory")
    expect(
      [...coverage.ranges, ...coverage.untransmittedRanges].reduce(
        (sum, range) => sum + range.end - range.start,
        0,
      ),
    ).toBe(length + 5)
    expect(await flow.requests()).toEqual([])
    expect(flow.network).not.toHaveBeenCalled()
  },
)
