import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { WorkerRuntime } from "../src/runtime.ts"
import { runManagedProduction } from "./managed-startup-fixture.ts"
import { questionHandoffFixture } from "./question-handoff-fixture.ts"

const fixtures: Awaited<ReturnType<typeof questionHandoffFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it("does not automatically schedule a consented setup with a persisted provider refusal", async () => {
  const fixture = await questionHandoffFixture()
  fixtures.push(fixture)
  fixture.storage.setupScheduling.record({
    grantId: fixture.grant.id,
    failure: "unsupported-model",
  })
  await runManagedProduction(fixture.flow, {
    capacity: fixture.flow.capacity,
    signal: AbortSignal.abort(),
  })
  expect(fixture.storage.execution.listSetupJobs(fixture.setup.id)).toEqual([])
  expect(fixture.storage.counts().attempts).toBe(0)
  expect(await fixture.flow.requests()).toHaveLength(0)
})

it.each(["superseded", "incompatible-bank"] as const)(
  "continues other queued work when the completed analysis handoff becomes %s",
  async (change) => {
    const fixture = await questionHandoffFixture()
    fixtures.push(fixture)
    const { flow, storage, setup, grant, pipeline } = fixture
    pipeline.prepare(setup.id, grant.id)
    const runNext = WorkerRuntime.prototype.runNext
    let changed = false
    vi.spyOn(WorkerRuntime.prototype, "runNext").mockImplementation(async function (
      this: WorkerRuntime,
    ) {
      const result = await runNext.call(this)
      if (
        !changed &&
        result.kind === "provider" &&
        result.job.stage === "analysis" &&
        result.job.state === "completed"
      ) {
        const analysis = pipeline.prepare(setup.id, grant.id)
        if (analysis.status !== "successful") return result
        changed = true
        storage.sources.createStudy({
          id: "other-study",
          ownerId: grant.ownerId,
          editionId: setup.editionId,
        })
        const other = storage.sources.appendSetup({
          record: { ...setup, id: "other-setup", studyId: "other-study" },
          parentRevisionId: null,
        })
        const otherGrant = storage.sources.appendGrant({
          ...grant,
          id: "other-grant",
          setupRevisionId: other.id,
        })
        pipeline.prepare(other.id, otherGrant.id)
        if (change === "superseded")
          storage.sources.appendSetup({
            record: { ...setup, id: "superseding-setup" },
            parentRevisionId: setup.id,
          })
        else
          storage.interviews.create({
            id: "retained-bank",
            studyId: setup.studyId,
            analysisRevisionId: analysis.id,
            contextRevisionId: "older-context",
            groups: [{ id: "focus", label: { en: "Focus", ja: "焦点" } }],
            shortlist: [fixture.fixture.question.id],
            steps: [
              {
                groupId: "focus",
                purpose: "preference",
                question: { ...fixture.fixture.question, analysisRevisionId: analysis.id },
              },
            ],
          })
      }
      return result
    })
    const logs = vi.spyOn(console, "info").mockImplementation(() => {})
    await expect(runManagedProduction(flow, { capacity: flow.capacity })).resolves.toBeDefined()
    expect(changed).toBe(true)
    expect(storage.interviews.latest("other-study")?.steps).toHaveLength(1)
    expect(
      storage.execution.listSetupJobs(setup.id).filter((job) => job.stage === "questions"),
    ).toEqual([])
    expect(
      logs.mock.calls.some(
        ([message]) =>
          typeof message === "string" &&
          z
            .object({
              event: z.literal("question-handoff-blocked"),
              code: z.literal(change === "superseded" ? "unauthorized" : "bank-incompatible"),
            })
            .safeParse(JSON.parse(message)).success,
      ),
    ).toBe(true)
    if (change === "incompatible-bank")
      expect(storage.interviews.latest(setup.studyId)?.id).toBe("retained-bank")
    expect(await flow.requests()).toHaveLength(12)
    expect(flow.network).not.toHaveBeenCalled()
  },
  12000,
)
