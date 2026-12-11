import { afterEach, expect, it, vi } from "vitest"
import { runManagedProduction, useManagedBookReplies } from "./managed-startup-fixture.ts"
import { managedWorkflowFixture } from "./managed-workflow-fixture.ts"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it.each([
  { provided: true, workerCapacity: true, workerModel: "study-model" },
  { provided: false, workerCapacity: false, workerModel: "study-model" },
  { provided: true, workerCapacity: false, workerModel: "study-model" },
  { provided: true, workerCapacity: true, workerModel: "foreign-model" },
])(
  "normal composition uses exact capacity (server: $provided, worker: $workerCapacity/$workerModel)",
  async ({ provided, workerCapacity, workerModel }) => {
    // Given
    const flow = await managedWorkflowFixture({ serverCapacity: provided })
    const { storage, app } = flow
    const url = `http://127.0.0.1:8787/api/study-setup/${flow.normalizationId}/${flow.setupId}`
    try {
      // When / Then
      expect(flow.sent.status).toBe(provided ? 200 : 422)
      if (!provided) {
        expect(await flow.sent.json()).toMatchObject({
          error: "scope-limit",
          coverage: { reason: "capacity-unknown", transmission: "not-sent" },
        })
        expect(await (await app.request(url)).json()).toMatchObject({
          preparation: {
            unsentRanges: [expect.objectContaining({ start: 0, end: expect.any(Number) })],
          },
        })
        expect(storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
        expect(flow.session.refresh).not.toHaveBeenCalled()
        expect(flow.session.session).not.toHaveBeenCalled()
        expect(await flow.requests()).toHaveLength(0)
        return
      }
      expect(storage.sources.getSetup(flow.setupId)?.analysis.processing).toMatchObject({
        capacityId: flow.capacity.id,
        preprocessingVersion: "batched-room-5",
        plan: expect.any(Array),
      })
      useManagedBookReplies(flow)
      const session = await runManagedProduction(flow, {
        processEntry: true,
        ...(workerCapacity ? { capacity: { ...flow.capacity, model: workerModel } } : {}),
      })
      if (!workerCapacity || workerModel !== flow.capacity.model) {
        expect(storage.execution.listSetupJobs(flow.setupId)[0]).toMatchObject({
          state: "failed",
          error: { code: "capacity-unknown", retryable: false },
        })
        expect(storage.execution.listSetupJobs(flow.setupId)[0]).not.toHaveProperty("lease")
        expect(storage.counts().attempts).toBe(0)
        expect(session.refresh).not.toHaveBeenCalled()
        expect(session.session).not.toHaveBeenCalled()
        expect(await flow.requests()).toHaveLength(0)
        expect(storage.interviews.latest(flow.studyId)).toBeNull()
        const status = await app.request("http://127.0.0.1:8787/api/study-jobs")
        expect(status.status).toBe(200)
        expect(await status.json()).toMatchObject({
          jobs: expect.arrayContaining([
            expect.objectContaining({
              state: "failed",
              failureCode: "capacity-unknown",
              attempts: 0,
            }),
          ]),
        })
        return
      }
      expect(storage.interviews.latest(flow.studyId)?.steps).toHaveLength(1)
      expect(await flow.requests()).toHaveLength(7)
      expect(
        storage.execution.listSetupJobs(flow.setupId).every((job) => job.state === "completed"),
      ).toBe(true)
      expect(session.refresh).toHaveBeenCalled()
      expect(session.connect).not.toHaveBeenCalled()
    } finally {
      await flow.close()
      expect(flow.network).not.toHaveBeenCalled()
    }
  },
)
