import { randomUUID } from "node:crypto"
import Database from "better-sqlite3"
import { afterEach, expect, it } from "vitest"
import { guardNow } from "./live-study-fixture.ts"
import { sharedBudgetFixture } from "./shared-budget-fixture.ts"

const resources: ReturnType<typeof sharedBudgetFixture>[] = []
afterEach(() => {
  for (const item of resources.splice(0)) item.fixture.close()
})
function given() {
  const item = sharedBudgetFixture()
  resources.push(item)
  return item
}
it("rejects explicit old-worker reopen, raw claims, enqueue and new consent after retirement", () => {
  // Given
  const { fixture, adoption, history } = given()
  fixture.storage.liveStudyBudget.adopt(adoption)
  const before = history()
  const db = new Database(fixture.options.databasePath)
  // When / Then
  try {
    expect(() => fixture.reopen(fixture.target)).toThrow("retired")
    expect(() =>
      fixture.storage.execution.claimNextJob({
        token: "old-worker",
        now: guardNow,
        expiresAt: "2026-01-01T02:00:00Z",
      }),
    ).toThrow("retired")
    expect(() => db.prepare("UPDATE jobs SET state='running' WHERE id='live-0'").run()).toThrow(
      /retired/,
    )
    expect(() =>
      db.prepare("UPDATE external_attempts SET state='dispatching' WHERE run_id='live-0'").run(),
    ).toThrow(/retired/)
    expect(() => db.prepare("DELETE FROM external_attempts WHERE run_id='live-0'").run()).toThrow(
      /refunded/,
    )
    expect(() => db.prepare("DELETE FROM jobs WHERE id='live-0'").run()).toThrow(/retained/)
    const grant = fixture.storage.sources.getGrant("grant-live")
    if (!grant) throw new TypeError("Fixture grant missing")
    expect(() => fixture.storage.sources.appendGrant({ ...grant, id: "another-grant" })).toThrow()
    expect(history()).toBe(before)
    const unscoped = fixture.reopen()
    expect(unscoped.liveStudyGuard.includes(fixture.target.setupRevisionId)).toBe(false)
    expect(
      unscoped.execution.claimNextJob({
        token: "unscoped",
        now: guardNow,
        expiresAt: "2026-01-01T02:00:00Z",
      }),
    ).toBeNull()
  } finally {
    db.close()
  }
})

it.each(["prepared", "dispatching", "unknown"])(
  "refuses retirement with %s work without changing history",
  (state) => {
    // Given
    const { fixture, adoption, history } = given()
    const db = new Database(fixture.options.databasePath)
    const row = db.prepare("SELECT record_json FROM external_attempts LIMIT 1").get()
    if (
      !row ||
      typeof row !== "object" ||
      !("record_json" in row) ||
      typeof row.record_json !== "string"
    )
      throw new TypeError("Fixture attempt missing")
    const record = JSON.parse(row.record_json)
    const changed =
      state === "unknown"
        ? {
            id: record.id,
            runId: record.runId,
            inputRevisionId: record.inputRevisionId,
            reservation: record.reservation,
            state: "outcome_unknown",
            preparedAt: guardNow,
            dispatchedAt: guardNow,
            usage: { kind: "unknown" },
            resolution: "awaiting-owner",
          }
        : {
            id: record.id,
            runId: record.runId,
            inputRevisionId: record.inputRevisionId,
            reservation: record.reservation,
            state,
            preparedAt: guardNow,
            ...(state === "dispatching" ? { dispatchedAt: guardNow } : {}),
          }
    db.prepare("UPDATE external_attempts SET state=?,record_json=? WHERE id=?").run(
      changed.state,
      JSON.stringify(changed),
      record.id,
    )
    const before = history()
    // When / Then
    expect(() => fixture.storage.liveStudyBudget.adopt(adoption)).toThrow()
    expect(history()).toBe(before)
    expect(db.prepare("SELECT COUNT(*) AS count FROM live_study_budgets").get()).toEqual({
      count: 0,
    })
    db.close()
  },
)

it("fails closed on shared counter mismatch and cannot reset, delete or retire another owner", () => {
  // Given
  const { fixture, adoption } = given()
  fixture.storage.liveStudyBudget.adopt(adoption)
  const db = new Database(fixture.options.databasePath)
  // When / Then
  try {
    expect(() =>
      db.prepare("UPDATE live_study_budgets SET reserved_total=0 WHERE id=?").run(adoption.id),
    ).toThrow()
    expect(() => db.prepare("DELETE FROM live_study_retirements").run()).toThrow()
    expect(() => fixture.storage.liveStudyBudget.adopt({ ...adoption, id: randomUUID() })).toThrow()
    expect(() =>
      fixture.storage.liveStudyBudget.adopt({ ...adoption, ownerId: "foreign" }),
    ).toThrow()
    db.prepare("UPDATE live_study_budgets SET reserved_total=reserved_total+1 WHERE id=?").run(
      adoption.id,
    )
    expect(() => fixture.storage.liveStudyBudget.status(adoption.id)).toThrow("counter-unknown")
  } finally {
    db.close()
  }
})
