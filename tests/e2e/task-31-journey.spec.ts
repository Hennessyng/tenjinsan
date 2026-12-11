import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
import { expect, test } from "@playwright/test"
import { SubscriptionSnapshot } from "@reading-studio/contracts"
import { publicationFixture } from "@reading-studio/server/publication-fixture"
import { sourceViewerFixture } from "@reading-studio/server/source-viewer-fixture"
import { anonymousLocal, fenceLocalFixture } from "./anonymous-local.ts"
import { anonymousManagedSetup } from "./anonymous-managed-setup.ts"
import { verifyOfflinePublication } from "./offline-publication.ts"
import { historicalWholeBookFork } from "./whole-book-fork-fixture.ts"

const exec = promisify(execFile)
const evidence = ".omo/evidence/reading-studio/task-31"

test("Given a historical synthetic approved lesson, when published locally and revised, then downloads remain independently readable", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000)
  const fixture = fenceLocalFixture(
    await publicationFixture({
      serverHost: "127.0.0.1",
      providerAvailable: false,
      bookMapCapacity: null,
    }),
  )
  const directory = join(evidence, "screenshots")
  await mkdir(directory, { recursive: true })
  const artifacts: { format: string; sha256: string; bytes: number }[] = []
  try {
    // Given: historical reviewed content, not new provider generation.
    await anonymousLocal(page, fixture, fixture.path)
    await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeEnabled()
    expect(
      (
        await page.request.post(`${fixture.origin}/api/publications/study-fixture`, {
          headers: { origin: fixture.origin },
          data: { action: "publish", expectedId: "stale-review" },
        })
      ).status(),
    ).toBe(409)
    expect(fixture.storage.counts().publications).toBe(0)
    await page.screenshot({ path: join(directory, "01-reviewed.png"), fullPage: true })

    // When: the owner approves and requests actual generated artifacts.
    await page.getByRole("button", { name: "Publish", exact: true }).click()
    await page.getByRole("button", { name: "Generate approved files" }).click()
    await expect(page.getByRole("link", { name: "Download PDF" })).toBeVisible()
    await page.screenshot({ path: join(directory, "02-published.png"), fullPage: true })
    for (const format of ["HTML", "PDF"]) {
      const pending = page.waitForEvent("download")
      await page.getByRole("link", { name: `Download ${format}` }).click()
      const download = await pending
      const target = join(evidence, `lesson.${format.toLowerCase()}`)
      await download.saveAs(target)
      const bytes = await readFile(target)
      expect(bytes.byteLength).toBeGreaterThan(100)
      expect(bytes.toString("latin1", 0, 16)).toContain(format === "PDF" ? "%PDF-" : "<!doctype")
      expect(bytes.toString()).not.toContain("Mira Canarystone")
      artifacts.push({
        format,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        bytes: bytes.length,
      })
    }

    // Then: a standalone file opens with network blocked and contains real teaching text.
    await verifyOfflinePublication(
      browser,
      join(process.cwd(), evidence, "lesson.html"),
      join(directory, "03-offline.png"),
    )
    const { stdout: pdfText } = await exec("pdftotext", [join(evidence, "lesson.pdf"), "-"])
    expect(pdfText).toContain("Ask a colleague")
    expect(pdfText.replace(/\s/g, "")).toContain("何を聞いたか相手に尋ねる。")
    expect(pdfText).not.toContain("Mira Canarystone")
    await writeFile(join(evidence, "lesson-pdf.txt"), pdfText)

    historicalWholeBookFork(fixture)
    await page.getByRole("link", { name: "Study revisions", exact: true }).click()
    await page.getByRole("button", { name: "Fork a second lens", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Forked study", exact: true })).toBeVisible()
    const forkId = new URL(page.url()).pathname.split("/").at(-1)
    expect(forkId).not.toBe(fixture.lesson.studyId)
    await page.screenshot({ path: join(directory, "04-forked.png"), fullPage: true })
    await page.getByRole("link", { name: "Edit answers", exact: true }).click()
    await page.getByLabel("Your own response").fill("A different angle on listening")
    await page.getByRole("button", { name: "Save custom response" }).click()
    expect(fixture.storage.counts().publications).toBe(1)
    expect(fixture.storage.counts().attempts).toBe(0)
    expect(fixture.storage.counts().grants).toBe(0)
    expect(fixture.storage.interviews.answers("interview-whole-fork")).toHaveLength(0)
    await writeFile(join(evidence, "artifacts.json"), JSON.stringify(artifacts, null, 2))
  } finally {
    await fixture.close()
  }
})

test("Given anonymous local access, when a corrupt EPUB is refused and cookies are cleared, then source boundaries remain", async ({
  page,
}) => {
  const fixture = fenceLocalFixture(
    await sourceViewerFixture({
      serverHost: "127.0.0.1",
      providerAvailable: false,
      bookMapCapacity: null,
    }),
  )
  try {
    await anonymousLocal(page, fixture)
    // When
    const corrupt = await page.request.post(`${fixture.origin}/api/imports/upload`, {
      headers: {
        origin: fixture.origin,
        "content-type": "application/epub+zip",
        "content-disposition": 'attachment; filename="broken.epub"',
      },
      data: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]),
    })
    // Then
    expect(corrupt.status()).toBe(422)
    await page.context().clearCookies()
    const source = await page.goto(`${fixture.origin}/sources/revision-fixture`)
    expect(source?.status()).toBe(200)
    await expect(
      page.getByText("Listen closely. A good question opens a door. Stay curious."),
    ).toBeVisible()
    const foreign = await page.goto(`${fixture.origin}/sources/foreign-revision`)
    expect(foreign?.status()).toBe(404)
    await expect(page.getByText("A good question opens a door.")).toHaveCount(0)
    const crossRevision = await page.goto(
      `${fixture.origin}/sources/revision-other?citation=${fixture.citation}`,
    )
    expect(crossRevision?.status()).toBe(404)
    await expect(
      page.getByText("Listen closely. A good question opens a door. Stay curious."),
    ).toHaveCount(0)
    expect(
      (
        await page.request.post(`${fixture.origin}/api/imports/upload`, {
          headers: { origin: "https://attacker.invalid", "content-type": "application/epub+zip" },
          data: Buffer.from([0x50, 0x4b]),
        })
      ).status(),
    ).toBe(403)
    await mkdir(`${evidence}/screenshots`, { recursive: true })
    await page.screenshot({ path: `${evidence}/screenshots/05-anonymous-source-boundary.png` })
  } finally {
    await fixture.close()
  }
})

test("Given a downloaded publication, when its server stops, then the HTML remains readable offline", async ({
  page,
  browser,
}) => {
  const fixture = fenceLocalFixture(
    await publicationFixture({
      serverHost: "127.0.0.1",
      providerAvailable: false,
      bookMapCapacity: null,
    }),
  )
  const target = join(process.cwd(), evidence, "server-stopped.html")
  try {
    // Given
    await anonymousLocal(page, fixture, fixture.path)
    await page.getByRole("button", { name: "Publish", exact: true }).click()
    await page.getByRole("button", { name: "Generate approved files" }).click()
    const pending = page.waitForEvent("download")
    await page.getByRole("link", { name: "Download HTML" }).click()
    await (await pending).saveAs(target)
  } finally {
    await fixture.close()
  }

  // When
  // Then
  await verifyOfflinePublication(browser, target, `${evidence}/screenshots/06-server-stopped.png`)
})

test("local ChatGPT review can be cancelled without fallback or publication", async ({ page }) => {
  const fixture = await anonymousManagedSetup()
  try {
    // Given / When
    await anonymousLocal(page, fixture, "/sources/revision-fixture/setup")
    await expect(page.getByLabel("Provider and model").getByRole("option")).toHaveCount(1)
    await page.getByRole("button", { name: "Review transmission", exact: true }).click()
    const setup = fixture.storage.sources.getLatestSetup("study-fixture")
    if (!setup) throw new TypeError("Missing reviewed ChatGPT setup")
    expect(setup.analysis.provider).toBe("chatgpt-subscription")
    await page.getByRole("button", { name: "Cancel", exact: true }).click()
    // Then
    await expect(page.getByRole("heading", { name: "Transmission cancelled" })).toBeVisible()
    expect(fixture.storage.sources.getGrant(`grant-${setup.id}`)).toMatchObject({ kind: "revoked" })
    expect(
      (
        await page.request.post(`${fixture.origin}/api/study-setup/revision-fixture`, {
          headers: { origin: fixture.origin },
          data: { provider: "openrouter", model: "gpt-4.1-mini" },
        })
      ).status(),
    ).toBe(400)
    expect(fixture.storage.sources.getLatestSetup("study-fixture")).toEqual(setup)
    expect(
      (
        await page.request.post(`${fixture.origin}/api/publications/study-fixture`, {
          headers: { origin: fixture.origin },
          data: { action: "publish", expectedId: "missing-evidence" },
        })
      ).status(),
    ).toBe(404)
    expect(fixture.storage.counts()).toMatchObject({
      grants: 1,
      attempts: 0,
      jobs: 0,
      publications: 0,
    })
  } finally {
    await fixture.close()
  }
})

test("hosted subscription configuration is refused before any account or inference operation", async ({
  page,
}) => {
  const fixture = fenceLocalFixture(
    await sourceViewerFixture({
      serverHost: "0.0.0.0",
      providerAvailable: false,
      bookMapCapacity: null,
    }),
  )
  try {
    // Given / When
    await anonymousLocal(page, fixture)
    const response = await page.request.get(`${fixture.origin}/api/subscription-connections`)
    const snapshot = SubscriptionSnapshot.parse(await response.json())
    expect(snapshot.deployment).toBe("hosted")
    for (const connection of snapshot.connections)
      expect(connection).toMatchObject({
        status: "local-only",
        canConnect: false,
        canDispatch: false,
        models: [],
      })
    const blocked = await page.request.post(
      `${fixture.origin}/api/subscription-connections/chatgpt-subscription/connect`,
      {
        headers: { origin: fixture.origin },
        data: {},
      },
    )
    // Then
    expect(blocked.status()).toBe(403)
    expect(await blocked.json()).toEqual({ error: "local-only", transmission: "not-sent" })
    expect(fixture.storage.counts()).toMatchObject({
      grants: 0,
      attempts: 0,
      jobs: 0,
      publications: 0,
    })
  } finally {
    await fixture.close()
  }
})
