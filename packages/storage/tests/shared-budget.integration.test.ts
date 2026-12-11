import { contentDigest } from "@reading-studio/contracts"
import { afterEach, expect, it } from "vitest"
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

it("accounts and retires both prior targets, including a zero-spend same-source target", () => {
  // Given
  const { fixture, adoption, prepareNext, history } = given()
  const proposed = prepareNext()
  const zero = {
    authorizationId: proposed.authorizationId,
    studyId: proposed.studyId,
    setupRevisionId: proposed.setupRevisionId,
    model: proposed.model,
    sourceHash: proposed.sourceHash,
  }
  fixture.reopen(zero)
  const setup = fixture.storage.sources.getSetup(zero.setupRevisionId)
  if (!setup) throw new TypeError("Zero-spend setup missing")
  const input = {
    ...adoption,
    members: [
      ...adoption.members,
      {
        authorizationId: zero.authorizationId,
        expectedSpent: 0,
        setupHash: contentDigest(JSON.stringify(setup)),
      },
    ],
  }
  const before = history()
  // When
  const status = fixture.storage.liveStudyBudget.adopt(input)
  // Then
  expect(status).toMatchObject({ used: 3, remaining: 17 })
  expect(fixture.storage.liveStudyGuard.includes(zero.setupRevisionId)).toBe(false)
  expect(fixture.storage.liveStudyGuard.includes(fixture.target.setupRevisionId)).toBe(false)
  expect(history()).toBe(before)
  expect(() =>
    fixture.storage.liveStudyBudget.approve({
      ownerId: "owner-1",
      target: { ...zero, budgetId: adoption.id, attemptLimit: 17 },
    }),
  ).toThrow("history-not-fresh")
})

it("adopts three spent reservations and retires authority without rewriting history", () => {
  // Given
  const { fixture, adoption, history } = given()
  const before = history()
  // When
  const status = fixture.storage.liveStudyBudget.adopt(adoption)
  // Then
  expect(status).toMatchObject({ used: 3, remaining: 17, limit: 20 })
  expect(history()).toBe(before)
  expect(fixture.storage.liveStudyGuard.includes(fixture.target.setupRevisionId)).toBe(false)
  expect(() => fixture.storage.liveStudyGuard.limit(fixture.target.setupRevisionId)).toThrow(
    "retired",
  )
  expect(fixture.storage.liveStudyBudget.adopt(adoption)).toEqual(status)
  expect(history()).toBe(before)
})

it("requires explicit approved remaining17 binding, never a fresh standalone20", () => {
  // Given
  const { fixture, adoption, prepareNext } = given()
  fixture.storage.liveStudyBudget.adopt(adoption)
  const target = prepareNext()
  // When / Then
  expect(() =>
    fixture.reopen({ ...target, budgetId: undefined, attemptLimit: undefined }),
  ).toThrow()
  expect(() => fixture.reopen(target)).toThrow()
  expect(() => fixture.storage.liveStudyBudget.approve({ ownerId: "foreign", target })).toThrow()
  expect(() =>
    fixture.storage.liveStudyBudget.approve({
      ownerId: "owner-1",
      target: { ...target, model: "unapproved-model" },
    }),
  ).toThrow()
  expect(() =>
    fixture.storage.liveStudyBudget.approve({
      ownerId: "owner-1",
      target: { ...target, sourceHash: "b".repeat(64) },
    }),
  ).toThrow()
  expect(() =>
    fixture.storage.liveStudyBudget.approve({
      ownerId: "owner-1",
      target: { ...target, attemptLimit: 20 },
    }),
  ).toThrow()
  fixture.storage.liveStudyBudget.approve({ ownerId: "owner-1", target })
  const storage = fixture.reopen(target)
  expect(storage.liveStudyGuard.limit(target.setupRevisionId)).toBe(17)
  expect(storage.liveStudyBudget.status(adoption.id)).toMatchObject({ used: 3, remaining: 17 })
  const unscoped = fixture.reopen()
  expect(() => unscoped.liveStudyGuard.assertActive(target.setupRevisionId)).toThrow(
    "explicit-target-required",
  )
})

it("leaves an unrelated historical setup's default64 allowance unchanged", () => {
  // Given
  const { fixture, adoption } = given()
  fixture.storage.liveStudyBudget.adopt(adoption)
  // When
  const unscoped = fixture.reopen()
  // Then
  expect(unscoped.liveStudyGuard.limit("setup-old")).toBe(64)
  expect(unscoped.liveStudyGuard.includes("setup-old")).toBe(true)
})

it.each(["wrong-owner", "stale-spend", "wrong-hash", "missing-member"])(
  "rejects %s adoption atomically",
  (kind) => {
    // Given
    const { fixture, adoption, history } = given()
    const before = history()
    const request = {
      ...adoption,
      ...(kind === "wrong-owner" ? { ownerId: "foreign" } : {}),
      members:
        kind === "missing-member"
          ? []
          : adoption.members.map((member) => ({
              ...member,
              ...(kind === "stale-spend" ? { expectedSpent: 2 } : {}),
              ...(kind === "wrong-hash" ? { setupHash: "b".repeat(64) } : {}),
            })),
    }
    // When / Then
    expect(() => fixture.storage.liveStudyBudget.adopt(request)).toThrow()
    expect(history()).toBe(before)
  },
)
