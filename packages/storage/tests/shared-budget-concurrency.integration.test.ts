import { type ChildProcess, fork } from "node:child_process"
import { once } from "node:events"
import Database from "better-sqlite3"
import { afterEach, expect, it } from "vitest"
import { sharedBudgetFixture } from "./shared-budget-fixture.ts"

const resources: ReturnType<typeof sharedBudgetFixture>[] = []
const processes: ChildProcess[] = []
afterEach(async () => {
  for (const child of processes.splice(0)) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit", { signal: AbortSignal.timeout(5000) })
      child.kill("SIGTERM")
      await exited
    }
  }
  for (const item of resources.splice(0)) item.fixture.close()
})
function given() {
  const item = sharedBudgetFixture()
  resources.push(item)
  item.fixture.storage.liveStudyBudget.adopt(item.adoption)
  const target = item.prepareNext()
  item.fixture.storage.liveStudyBudget.approve({ ownerId: "owner-1", target })
  item.fixture.reopen(target)
  return { ...item, target }
}

it("retains cancelled reservations across restart", () => {
  // Given
  const { fixture, adoption, queueNext, target } = given()
  const [cancelled] = queueNext(1)
  if (!cancelled) throw new TypeError("Fixture lease missing")
  expect(fixture.reserve(cancelled).kind).toBe("prepared")
  // When
  fixture.storage.execution.requestCancellation({ jobId: cancelled.jobId })
  fixture.storage.execution.cancelClaimedJob(cancelled)
  fixture.reopen(target)
  // Then
  expect(fixture.storage.liveStudyBudget.status(adoption.id)).toMatchObject({
    used: 4,
    remaining: 16,
  })
})

it("retains unknown spend and fails closed rather than allocating more", () => {
  // Given
  const { fixture, adoption, queueNext } = given()
  const [uncertain] = queueNext(1)
  if (!uncertain) throw new TypeError("Fixture lease missing")
  const reserved = fixture.reserve(uncertain)
  if (reserved.kind !== "prepared")
    throw new TypeError("Unknown-outcome fixture reservation missing")
  fixture.storage.execution.markAttemptDispatching({
    ...uncertain,
    attemptId: reserved.attempt.id,
    dispatchedAt: uncertain.now,
  })
  // When
  fixture.storage.execution.pauseUnknownProviderJob(uncertain)
  // Then
  expect(() => fixture.storage.liveStudyBudget.status(adoption.id)).toThrow("outcome-unknown")
  const db = new Database(fixture.options.databasePath, { readonly: true })
  try {
    expect(
      db.prepare("SELECT reserved_total FROM live_study_budgets WHERE id=?").get(adoption.id),
    ).toEqual({ reserved_total: 4 })
  } finally {
    db.close()
  }
})
it("allows exactly17 additional reservations across independent processes and restart", async () => {
  // Given
  const { fixture, adoption, target, queueNext } = given()
  const leases = queueNext(18)
  for (const lease of leases.slice(0, 15)) expect(fixture.reserve(lease).kind).toBe("prepared")
  const workers = leases.slice(15).map(() =>
    fork(new URL("./shared-budget-reservation.process.ts", import.meta.url), [], {
      execArgv: ["--experimental-transform-types"],
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    }),
  )
  processes.push(...workers)
  const ready = workers.map((worker) => once(worker, "message"))
  workers.forEach((worker, index) => {
    worker.send({
      options: fixture.options,
      target,
      lease: leases[index + 15],
      attemptId: `shared-concurrent-${index}`,
    })
  })
  await Promise.all(ready)
  // When
  const result = await Promise.all(
    workers.map(async (worker) => {
      const exit = once(worker, "exit")
      const message = once(worker, "message")
      worker.send("reserve")
      const [reply] = await message
      await exit
      return reply
    }),
  )
  // Then
  expect(new Set(workers.map((worker) => worker.pid)).size).toBe(3)
  expect(workers.every((worker) => worker.pid !== process.pid)).toBe(true)
  expect(result.filter((value) => value === "prepared")).toHaveLength(2)
  expect(result.filter((value) => value === "budget-exhausted")).toHaveLength(1)
  const reopened = fixture.reopen(target)
  expect(reopened.liveStudyBudget.status(adoption.id)).toMatchObject({ used: 20, remaining: 0 })
  expect(reopened.liveStudyGuard.used()).toBe(17)
  expect(
    reopened.execution
      .listSetupJobs(target.setupRevisionId)
      .flatMap((job) => reopened.execution.listAttempts(job.runId)),
  ).toHaveLength(17)
})

it("rolls the shared increment back when a later guard write fails", () => {
  // Given
  const { fixture, adoption, queueNext } = given()
  const [lease] = queueNext(1)
  if (!lease) throw new TypeError("Fixture claim missing")
  const db = new Database(fixture.options.databasePath)
  db.exec(
    "CREATE TRIGGER injected_guard_failure BEFORE UPDATE ON live_study_guards BEGIN SELECT RAISE(ABORT,'injected failure'); END",
  )
  // When / Then
  try {
    expect(() => fixture.reserve(lease)).toThrow()
    expect(fixture.storage.liveStudyBudget.status(adoption.id)).toMatchObject({
      used: 3,
      remaining: 17,
    })
    expect(fixture.storage.execution.listAttempts("next-0")).toHaveLength(0)
    expect(fixture.storage.execution.getRun("next-0")?.reservedCalls).toBe(0)
  } finally {
    db.close()
  }
})
