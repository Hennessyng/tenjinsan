import { createApp } from "@reading-studio/server/app"
import { openStorage } from "@reading-studio/storage"
import { expect, it } from "vitest"
import { z } from "zod"
import { sourceUsage } from "../../apps/server/src/local-comparison.ts"
import { primaryStatus, readingProgress } from "../../packages/generation/src/reading-progress.ts"
import { importBook, inventory, RulesAdapter } from "./ten28-book.ts"
import { exerciseNormalV4 } from "./ten29/normal-v4-fixture.ts"

it("subtracts held calls once and treats uncertain and shared reservations as subsets", () => {
  const usage = sourceUsage({
    spent: 7,
    held: 3,
    pending: 2,
    unknown: 1,
    usageUnknown: 4,
    awaitingOwner: 1,
    activeConsents: 1,
    sourceVersion: 2,
    shared: { kind: "live", reserved_total: 5, total_limit: 20 },
  })
  expect(usage).toMatchObject({ headroom: 10, sharedReserved: 5, ceiling: 20 })
})

it.each(["interrupt", "correct", "wrong"] as const)(
  "counts primary ranges once across verification and %s synthesis",
  async (scenario) => {
    const fixture = await importBook()
    const adapter = new RulesAdapter(scenario)
    try {
      const run = await exerciseNormalV4(fixture, adapter)
      if (run.kind !== "processed" || !run.analysis.wholeBook) throw new TypeError("Missing run")
      const book = run.analysis.wholeBook
      const recorded = book.parts.map((part) => {
        const job = fixture.storage.execution.getJob(part.id)
        if (!job) throw new TypeError("Missing primary job")
        return { ...part, attempts: fixture.storage.execution.listAttempts(job.runId) }
      })
      const progress = readingProgress(fixture.normalization, { parts: recorded })
      const total = inventory.join("").length
      const uncertain = scenario === "interrupt" ? inventory[3].length : 0
      expect(progress).toMatchObject({ included: total, processed: total - uncertain, uncertain })
      if (scenario === "interrupt") {
        const cases = [
          { state: "failed", attempts: [{ state: "dispatching" }, { state: "outcome_unknown" }] },
          { state: "cancelled", attempts: [{ state: "response-received" }] },
          { state: "failed", attempts: [{ state: "prepared" }] },
          { state: "paused", attempts: [{ state: "outcome_unknown" }] },
        ] as const
        const mixed = book.parts.map((part, i) => {
          const job = cases[i]
          if (!job) throw new TypeError("Unexpected extra part")
          return {
            ...part,
            status: primaryStatus(job, false, job.attempts),
            attempts: job.attempts,
          }
        })
        expect(readingProgress(fixture.normalization, { parts: mixed })).toMatchObject({
          transmitted: total - inventory[2].length,
          processed: 0,
          failed: total - uncertain,
          uncertain,
        })
      }
      expect(run.analysis.status).toBe(scenario === "correct" ? "successful" : "partial")
      expect(adapter.stages.includes("book-synthesis")).toBe(scenario !== "interrupt")
      const parts = [...recorded, ...recorded]
      expect(readingProgress(fixture.normalization, { ...book, parts })).toBeNull()
      const reopened = openStorage({
        databasePath: fixture.databasePath,
        privateDataRoot: fixture.privateDataRoot,
      })
      try {
        const app = createApp({
          serverHost: "127.0.0.1",
          reviewStorage: reopened,
          sources: reopened.sources,
          libraryOwnerId: "owner-1",
          security: {
            trustedOrigins: ["http://localhost"],
            trustProxy: false,
            apiBodyBytes: 8192,
            loginBodyBytes: 4096,
            loginRateLimit: { attempts: 5, windowMs: 60000 },
            uploadBodyBytes: 8192,
          },
        })
        const path = `/api/reading-progress/${fixture.normalization.id}/${run.setup.id}`
        const before = reopened.counts()
        const setupUrl = `/api/study-setup/${fixture.normalization.id}`
        const overview = await app.request(setupUrl)
        const spent = before.attempts
        expect(spent).toBeGreaterThan(0)
        expect(await overview.json()).toMatchObject({
          comparison: {
            usage: {
              spent,
              held: 0,
              unknown: scenario === "interrupt" ? 1 : 0,
              headroom: 64 - spent,
            },
          },
        })
        const response = await app.request(path)
        expect(response.status).toBe(200)
        const saved: unknown = await response.json()
        const plan = z
          .object({
            preparation: z.object({
              measured: z.object({
                identity: z.string(),
                bytes: z.array(z.number().positive()).length(4),
              }),
            }),
          })
          .parse(run.review).preparation.measured
        expect(saved).toMatchObject({
          measured: plan,
          totals: { ...progress, transmitted: total },
          omissions: 0,
          verified: scenario === "correct",
          parts: book.parts.map((part, index) => ({
            status: part.status,
            dispatched: true,
            ranges: [{ block: 1, start: 0, end: inventory[index]?.length }],
            notes: part.status === "complete" ? expect.arrayContaining([expect.any(String)]) : [],
          })),
        })
        const captured = z.object({ threadId: z.string().min(1) }).passthrough()
        const serialized = run.native.slice(0, 4).map((turn) => {
          const { threadId, ...input } = captured.parse(turn)
          const bytes = Buffer.byteLength(JSON.stringify(input))
          const sessionBytes = Buffer.byteLength(JSON.stringify({ threadId })) - 1
          expect(Buffer.byteLength(JSON.stringify(turn))).toBe(bytes + sessionBytes)
          return bytes
        })
        expect(plan.bytes).toEqual(serialized)
        expect(run.review).toMatchObject({
          comparison: {
            dispatch: false,
            envelopes: {
              map: { count: 4, max: Math.max(...plan.bytes) },
              omission: { count: 4, max: expect.any(Number) },
              findings: { count: 4, max: expect.any(Number) },
            },
          },
        })
        expect(await (await app.request(path)).json()).toEqual(saved)
        expect(reopened.counts()).toEqual(before)
        reopened.sources.appendSetup({
          record: { ...run.setup, id: "replacement" },
          parentRevisionId: run.setup.id,
        })
        expect((await app.request(path)).status).toBe(409)
      } finally {
        reopened.close()
      }
    } finally {
      await fixture.close()
    }
  },
  30000,
)
