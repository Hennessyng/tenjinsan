import { describe, expect, it } from "vitest"
import { z } from "zod"
import { managedServerChoice } from "./testing/managed-server-session.ts"
import { Created, historicalPartial, open } from "./testing/whole-book-setup-fixture.ts"

describe("historical setups", () => {
  it.each([false, true])(
    "keeps a stored partial setup (granted: %s) unchanged and reconfigures into a new whole-book setup with no grant",
    async (granted) => {
      // Given
      const { fixture, create } = await open()
      historicalPartial(fixture, { granted })
      const setupBefore = structuredClone(fixture.storage.sources.getSetup("setup-historical"))
      const grantBefore = structuredClone(
        fixture.storage.sources.getGrant("grant-setup-historical"),
      )
      // When
      const response = await create("revision-fixture", managedServerChoice)
      // Then
      expect(response.status).toBe(201)
      const id = Created.parse(await response.json()).setupId
      expect(id).not.toBe("setup-historical")
      expect(fixture.storage.sources.getSetup(id)?.analysis.scope.kind).toBe("whole-document")
      expect(fixture.storage.sources.getGrant(`grant-${id}`)).toBeNull()
      expect(fixture.storage.sources.getSetup("setup-historical")).toEqual(setupBefore)
      expect(fixture.storage.sources.getGrant("grant-setup-historical")).toEqual(grantBefore)
      expect(fixture.storage.counts()).toMatchObject({
        grants: granted ? 1 : 0,
        jobs: 0,
        attempts: 0,
      })
    },
  )

  it("keeps existing interviews and answers intact without regenerating or adding analysis", async () => {
    // Given
    const { fixture, create } = await open({ interview: true })
    historicalPartial(fixture)
    fixture.storage.interviews.save({
      studyId: "study-fixture",
      interviewId: "interview-fixture",
      answer: {
        questionId: "angle",
        questionRevisionId: "angle-v1",
        kind: "custom",
        text: "Private context",
      },
    })
    const before = {
      interview: structuredClone(fixture.storage.interviews.latest("study-fixture")),
      answers: structuredClone(fixture.storage.interviews.answers("interview-fixture")),
      counts: fixture.storage.counts(),
    }
    // When
    const response = await create("revision-fixture", managedServerChoice)
    // Then
    expect(response.status).toBe(201)
    expect(fixture.storage.interviews.latest("study-fixture")).toEqual(before.interview)
    expect(fixture.storage.interviews.answers("interview-fixture")).toEqual(before.answers)
    expect(fixture.storage.counts()).toMatchObject({
      analyses: before.counts.analyses,
      answers: before.counts.answers,
      jobs: 0,
      attempts: 0,
      grants: 0,
    })
  })
})

describe("revision routes", () => {
  it("forks a historical partial study into a fresh whole-book setup without changing the original", async () => {
    const { fixture, headers } = await open()
    historicalPartial(fixture, { granted: true })
    const before = fixture.storage.sources.getSetup("setup-historical")
    const response = await fetch(`${fixture.origin}/api/revisions/study-fixture/fork`, {
      method: "POST",
      headers,
      body: JSON.stringify({ expectedSetupRevisionId: "setup-historical" }),
    })
    expect(response.status).toBe(201)
    const fork = z.object({
      setup: z.object({
        id: z.string(),
        analysis: z.object({ scope: z.object({ kind: z.literal("whole-document") }) }),
      }),
      grant: z.null(),
    })
    const result = fork.parse(await response.json())
    expect(result.setup.id).not.toBe("setup-historical")
    expect(fixture.storage.sources.getSetup("setup-historical")).toEqual(before)
    expect(fixture.storage.counts()).toMatchObject({ grants: 1, jobs: 0, attempts: 0 })
  })

  it("refuses a client-authored subset analysis on the raw revision route", async () => {
    // Given
    const { fixture, headers } = await open()
    historicalPartial(fixture)
    const setup = fixture.storage.sources.getSetup("setup-historical")
    if (!setup) throw new TypeError("Missing setup")
    // When
    const response = await fetch(`${fixture.origin}/api/revisions/study-fixture/setup`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        expectedSetupRevisionId: setup.id,
        analysis: { ...setup.analysis, ...managedServerChoice },
        generation: setup.generation,
      }),
    })
    // Then
    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(response.status).toBeLessThan(500)
    expect(fixture.storage.counts().setups).toBe(1)
  })

  it("requires review before replacing a historical partial scope with a new managed whole-book setup", async () => {
    // Given
    const { fixture, headers, create } = await open()
    historicalPartial(fixture)
    const before = structuredClone(fixture.storage.sources.getSetup("setup-historical"))
    // When
    const response = await fetch(`${fixture.origin}/api/revision-page/study-fixture`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "provider",
        provider: "anthropic",
        expectedSetupRevisionId: "setup-historical",
      }),
    })
    // Then
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      error: "route-re-review-required",
      transmission: "not-sent",
      reviewUrl: "/sources/revision-fixture/setup?studyId=study-fixture&editionId=edition-fixture",
    })
    expect(fixture.storage.sources.getLatestSetup("study-fixture")).toEqual(before)
    const created = await create("revision-fixture", managedServerChoice)
    expect(created.status).toBe(201)
    const latest = fixture.storage.sources.getLatestSetup("study-fixture")
    expect(latest?.id).not.toBe("setup-historical")
    expect(latest?.analysis.scope).toMatchObject({ kind: "whole-document", exclusions: [] })
    expect(fixture.storage.sources.getSetup("setup-historical")).toEqual(before)
    expect(fixture.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
  })
})
