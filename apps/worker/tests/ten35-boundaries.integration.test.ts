import type { VerifiedRouteCapacity } from "@reading-studio/providers"
import { afterEach, expect, it, vi } from "vitest"
import { runManagedProduction, useManagedBookReplies } from "./managed-startup-fixture.ts"
import { type ManagedWorkflow, managedWorkflowFixture } from "./managed-workflow-fixture.ts"
import { fixtureCapacity } from "./whole-book-fixture.ts"

const resources: ManagedWorkflow[] = []
afterEach(async () => {
  for (const flow of resources.splice(0)) await flow.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it("F2/F7 rejects browser evidence on the same draft whose server lacks capacity", async () => {
  const flow = await managedWorkflowFixture({ serverCapacity: false })
  resources.push(flow)
  expect(flow.sent.status).toBe(422)
  const origin = "http://127.0.0.1:8787"
  const url = `${origin}/api/study-setup/${flow.normalizationId}/${flow.setupId}`

  const send = (capacity?: VerifiedRouteCapacity) =>
    flow.app.request(url, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ decision: "send", capacity }),
    })

  expect((await send(flow.capacity)).status).toBe(409)
  expect((await send()).status).toBe(422)
  expect(flow.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
  expect(flow.session.refresh).not.toHaveBeenCalled()
  expect(flow.session.session).not.toHaveBeenCalled()
  expect(flow.network).not.toHaveBeenCalled()
})

const changes = [
  { name: "route", patch: { provider: "openrouter" } },
  { name: "destination", patch: { destination: fixtureCapacity.destination } },
  { name: "meter version", patch: { id: "synthetic-replacement-meter" } },
  { name: "missing provenance", patch: { evidence: "" } },
  { name: "unknown output bound", patch: { maxOutputTokens: 0 } },
] as const satisfies readonly {
  readonly name: string
  readonly patch: Partial<VerifiedRouteCapacity>
}[]

it.each(changes)("F7 refuses changed $name after reopening a queued Send", async ({ patch }) => {
  const flow = await managedWorkflowFixture()
  resources.push(flow)
  const grant = flow.storage.sources.getGrant(flow.grantId)
  expect(grant).toBeTruthy()
  await flow.reopen()
  const dispatch = useManagedBookReplies(flow)

  await runManagedProduction(flow, { processEntry: true, capacity: { ...flow.capacity, ...patch } })

  expect(flow.storage.execution.listSetupJobs(flow.setupId)).toMatchObject([
    { state: "failed", error: { code: "capacity-unknown", retryable: false } },
  ])
  expect(flow.storage.sources.getGrant(flow.grantId)).toEqual(grant)
  expect(flow.storage.counts().attempts).toBe(0)
  expect(dispatch).not.toHaveBeenCalled()
  expect(flow.network).not.toHaveBeenCalled()
})

it("F4 remeasures a queued fixture after reopen even when the meter ID is unchanged", async () => {
  const flow = await managedWorkflowFixture()
  resources.push(flow)
  await flow.reopen()
  const dispatch = useManagedBookReplies(flow)
  const countInputTokens = vi.fn(() => flow.capacity.contextTokens)

  await runManagedProduction(flow, { capacity: { ...flow.capacity, countInputTokens } })

  expect(countInputTokens).toHaveBeenCalled()
  expect(flow.storage.execution.listSetupJobs(flow.setupId)).toMatchObject([
    { state: "failed", error: { code: "capacity-limit", retryable: false } },
  ])
  expect(flow.storage.counts().attempts).toBe(0)
  expect(dispatch).not.toHaveBeenCalled()
  expect(flow.network).not.toHaveBeenCalled()
})

it("F4 preserves completed synthetic turns without requeuing them on restart", async () => {
  const flow = await managedWorkflowFixture()
  resources.push(flow)
  useManagedBookReplies(flow)
  await runManagedProduction(flow, { processEntry: true, capacity: flow.capacity })
  const before = flow.storage.counts()
  expect(before.attempts).toBe(7)

  await flow.reopen()

  expect(flow.storage.counts()).toEqual(before)
  expect(flow.storage.execution.listSetupJobs(flow.setupId).map((job) => job.state)).toEqual(
    Array(before.jobs).fill("completed"),
  )
  expect(await flow.requests()).toHaveLength(7)
  expect(flow.network).not.toHaveBeenCalled()
})
