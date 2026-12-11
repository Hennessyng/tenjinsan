import { expect, test } from "@playwright/test"
import { z } from "zod"
import { anonymousLocal } from "./anonymous-local.ts"
import {
  attachBrowserManaged,
  browserManagedChoice,
  browserManagedOptions,
} from "./anonymous-managed-setup.ts"
import { briefFixture } from "./brief-fixture.ts"
import { historicalWholeBookFork } from "./whole-book-fork-fixture.ts"

const Revision = z.object({
  setup: z.object({ id: z.string(), studyId: z.string() }),
  analysis: z.object({ id: z.string() }).nullable(),
  grant: z.unknown().nullable(),
})

test.describe("study revisions", () => {
  let fixture: Awaited<ReturnType<typeof briefFixture>>
  test.beforeEach(async ({ page }) => {
    fixture = attachBrowserManaged(await briefFixture(browserManagedOptions))
    await anonymousLocal(page, fixture)
    await expect(page).toHaveURL(`${fixture.origin}/`)
  })
  test.afterEach(async () => fixture.close())

  test("forks through local-owner HTTP and edits independent answers in the browser", async ({
    page,
  }) => {
    // Given / When
    const history = historicalWholeBookFork(fixture)
    const result = await page.evaluate(async (expected) => {
      const response = await fetch("/api/revisions/study-fixture/fork", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedSetupRevisionId: expected }),
      })
      return { status: response.status, body: await response.json() }
    }, history.setup.id)
    // Then
    expect(result.status).toBe(201)
    const fork = Revision.parse(result.body)
    expect(fork.analysis?.id).toBe(history.analysis.id)
    expect(fixture.storage.workflow.getAnalysis("analysis-interview")).toEqual(history.original)
    expect(fork.grant).toBeNull()
    await page.goto(`${fixture.origin}/interviews/${fork.setup.studyId}`)
    await page.getByLabel("Your own response").fill("A different reading goal")
    await page.getByRole("button", { name: "Save custom response" }).click()
    await page.reload()
    const definition = fixture.storage.interviews.latest(fork.setup.studyId)
    expect(definition).not.toBeNull()
    expect(fixture.storage.interviews.answers(definition?.id)).toHaveLength(1)
    expect(fixture.storage.interviews.answers("interview-fixture")).toHaveLength(0)
    expect(fixture.storage.interviews.answers("interview-whole-fork")).toHaveLength(0)
  })

  test("requires a fresh transmission decision and excludes another provider's map", async ({
    page,
  }) => {
    // Given
    const setup = fixture.storage.sources.getLatestSetup("study-fixture")
    if (!setup) throw new TypeError("Missing setup fixture")
    // When
    const result = await page.evaluate(async (setup) => {
      const response = await fetch("/api/revisions/study-fixture/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          expectedSetupRevisionId: setup.id,
          analysis: { ...setup.analysis, provider: "anthropic", model: "claude-fixture" },
          generation: setup.generation,
        }),
      })
      return { status: response.status, body: await response.json() }
    }, setup)
    // Then
    expect(result.status).toBe(409)
    expect(fixture.storage.sources.getLatestSetup("study-fixture")?.id).toBe(setup.id)
    expect(fixture.storage.counts().grants).toBe(0)
    const drafted = await page.request.post(`${fixture.origin}/api/study-setup/revision-fixture`, {
      headers: { origin: fixture.origin },
      data: { ...browserManagedChoice },
    })
    expect(drafted.status()).toBe(201)
    const setupId = z.object({ setupId: z.string() }).parse(await drafted.json()).setupId
    expect(
      fixture.storage.revisions.current({
        studyId: "study-fixture",
        ownerId: fixture.storage.libraryOwnerId(),
      }),
    ).toMatchObject({ analysis: null, grant: null })
    const grant = await page.evaluate(async (id) => {
      const response = await fetch(`/api/study-setup/revision-fixture/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "send" }),
      })
      return response.status
    }, setupId)
    expect(grant).toBe(200)
    expect(fixture.storage.sources.getGrant(`grant-${setupId}`)?.setupRevisionId).toBe(setupId)
  })

  test("rejects stale fork requests without creating studies", async ({ page }) => {
    // Given / When
    const status = await page.evaluate(
      async () =>
        (
          await fetch("/api/revisions/study-fixture/fork", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ expectedSetupRevisionId: "stale-setup" }),
          })
        ).status,
    )
    // Then
    expect(status).toBe(409)
    expect(fixture.storage.counts().studies).toBe(1)
  })
})
