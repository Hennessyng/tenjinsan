import { writeFile } from "node:fs/promises"
import { type APIResponse, expect, type Page, test } from "@playwright/test"
import {
  analysisCacheKey,
  NormalizationRevisionId,
  SourcePreparationFailure,
} from "@reading-studio/contracts"
import { openStorage, type Storage } from "@reading-studio/storage"
import { z } from "zod"
import { LocalLauncher, makeLocalFixture, removeLocalFixture } from "../deployment/local-fixture.ts"
import {
  refusalEnvironment,
  refusalProposals,
  refusalWire,
} from "../deployment/production-refusal-fixture.ts"
import { anonymousLocal, fenceLocalFixture } from "./anonymous-local.ts"
import { syntheticEpub } from "./synthetic-epub.ts"

type LocalRefusal = {
  readonly origin: string
  readonly revision: NormalizationRevisionId
  readonly storage: Storage
  readonly proposals: ReturnType<typeof refusalProposals>
  readonly post: (path: string, body: unknown) => Promise<APIResponse>
}

export async function saveLocalRefusal(name: string, value: unknown) {
  const path = test.info().outputPath(name)
  await writeFile(path, JSON.stringify(value, null, 2))
  await test.info().attach(name, { path, contentType: "application/json" })
}

export async function assertNoLocalExecution(app: LocalRefusal, grants = 0) {
  expect(app.storage.counts()).toMatchObject({
    grants,
    attempts: 0,
    jobs: 0,
    lessons: 0,
    publications: 0,
  })
  expect(app.storage.interviews.latest(app.proposals.study.id)).toBeNull()
  const jobs = await fetch(new URL("/api/study-jobs", app.origin))
  expect(jobs.status).toBe(200)
  expect(z.object({ jobs: z.array(z.unknown()) }).parse(await jobs.json()).jobs).toEqual([])
}

export async function assertUnknownLocalCapacity(app: LocalRefusal) {
  const candidate = app.proposals.capacityCandidate()
  await assertNoLocalExecution(app)
  const reply = await app.post(`/api/study-setup/${app.revision}/${candidate.id}`, {
    decision: "send",
  })
  expect(reply.status()).toBe(422)
  expect(reply.headers()["x-preparation-refusal"]).toBe("capacity-unknown")
  const failure = SourcePreparationFailure.parse(await reply.json())
  expect(failure).toMatchObject({
    error: "scope-limit",
    coverage: { reason: "capacity-unknown", transmission: "not-sent" },
  })
  const expected = app.proposals.normalization.resources.flatMap((resource) =>
    resource.status === "included"
      ? resource.blocks
          .filter((block) => block.text.length > 0)
          .map((block) => ({
            resourcePath: resource.path,
            blockId: block.id,
            start: 0,
            end: block.text.length,
          }))
      : [],
  )
  expect(expected.length).toBeGreaterThan(0)
  expect(
    failure.coverage.unsentRanges.map(({ resourcePath, blockId, start, end }) => ({
      resourcePath,
      blockId,
      start,
      end,
    })),
  ).toEqual(expected)
  expect(app.storage.sources.getGrant(`grant-${candidate.id}`)).toBeNull()
  expect(
    app.storage.workflow.findSuccessfulAnalysis(analysisCacheKey(candidate.analysis)),
  ).toBeNull()
  expect(app.storage.sources.getSetup(candidate.id)).toEqual(candidate)
  await assertNoLocalExecution(app)
  await saveLocalRefusal("capacity-refusal.json", {
    outcome: "blocked",
    http: reply.status(),
    failure,
    counts: app.storage.counts(),
  })
  return { candidate, failure }
}

export async function withLocalRefusal(page: Page, run: (app: LocalRefusal) => Promise<void>) {
  page.setDefaultTimeout(8_000)
  const fixture = await makeLocalFixture(false)
  const wire = await refusalWire()
  const fenced = await refusalEnvironment(fixture, wire.baseURL)
  const launcher = new LocalLauncher({
    ...fenced.environment,
    OPENAI_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    OPENROUTER_API_KEY: "",
    XAI_API_KEY: "",
  })
  const closeLauncher = async () => {
    launcher.forceStop()
    await launcher.waitForExit()
  }
  let local: { readonly origin: string; close: () => Promise<void> } | undefined
  let storage: Storage | undefined
  try {
    const ready = await launcher.ready()
    local = fenceLocalFixture({ origin: ready.apiUrl, close: closeLauncher })
    expect(ready.children.worker).toBeGreaterThan(0)
    await anonymousLocal(page, local)
    await expect(page.locator("main#library")).toBeVisible()
    const entrance = await page.request.get(ready.apiUrl, { maxRedirects: 0 })
    expect(entrance.status()).toBe(200)
    expect(entrance.headers()["set-cookie"]).toBeUndefined()
    const upload = await page.request.post(`${ready.apiUrl}/api/imports/upload`, {
      headers: { origin: ready.apiUrl, "content-type": "application/epub+zip" },
      data: await syntheticEpub(),
    })
    expect(upload.status()).toBe(202)
    const revision = z
      .object({ normalizationRevisionId: NormalizationRevisionId })
      .parse(await upload.json()).normalizationRevisionId
    expect((await page.goto(`${ready.apiUrl}/sources/${revision}`))?.status()).toBe(200)
    await expect(page.getByRole("heading", { name: "Imported EPUB", exact: true })).toBeVisible()
    await expect(page.getByText(/TASK31_SYNTHETIC_SOURCE_v1\./)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath("local-source.png"), fullPage: true })
    storage = openStorage({
      databasePath: z.string().parse(fenced.environment["DATABASE_PATH"]),
      privateDataRoot: z.string().parse(fenced.environment["PRIVATE_DATA_ROOT"]),
    })
    const proposals = refusalProposals(storage, revision)
    await page.getByLabel("Selected study", { exact: true }).selectOption(proposals.study.id)
    await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/library-selection" &&
          response.request().method() === "POST",
      ),
      page.getByRole("button", { name: "Select study", exact: true }).click(),
    ])
    await expect(page.getByLabel("Selected study", { exact: true })).toHaveValue(proposals.study.id)
    const post = (path: string, data: unknown) => {
      const url = new URL(path, ready.apiUrl)
      if (url.origin !== ready.apiUrl) throw new TypeError("Only the owned local API is allowed")
      return page.request.post(url.href, {
        headers: { origin: ready.apiUrl },
        data,
        maxRedirects: 0,
      })
    }
    await run({ origin: ready.apiUrl, revision, storage, proposals, post })
    await launcher.stop(ready.launcherPid)
    expect(launcher.output).toContain('"event":"local-stopped"')
  } finally {
    try {
      await page.close()
    } finally {
      try {
        if (local) await local.close()
        else await closeLauncher()
      } finally {
        try {
          const log = test.info().outputPath("local-launcher.log")
          await writeFile(log, launcher.output)
          await test.info().attach("local-launcher", { path: log, contentType: "text/plain" })
          const activity = await fenced.activity()
          await saveLocalRefusal("network-proof.json", {
            providerWireRequests: wire.requests,
            forbiddenOperations: activity,
          })
          expect(wire.requests).toEqual([])
          expect(activity).toEqual([])
        } finally {
          storage?.close()
          await wire.close()
          await removeLocalFixture(fixture)
        }
      }
    }
  }
}
