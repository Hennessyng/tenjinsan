import { execFile } from "node:child_process"
import { mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { chromium } from "@playwright/test"
import { evidenceFixture } from "@reading-studio/server/evidence-fixture"
import { openStorage } from "@reading-studio/storage"
import { expect, it } from "vitest"

const opening = "Attention supports careful listening."
const correction = "Ask a colleague what they heard."
const caveat = { en: "Support, not a guarantee.", ja: "助けにはなるが、保証ではない。" }

it("rehearses one authored lesson with no generation or independent scoring", async () => {
  const root = await mkdtemp(join(tmpdir(), "ten46-"))
  console.info("Synthetic rehearsal", root)
  const fixture = await evidenceFixture({
    rehearsalOpening: opening,
    historicalWholeBook: true,
    studioAssets: true,
    providerAvailable: false,
    serverHost: "127.0.0.1",
  })
  const { storage, origin, lesson } = fixture
  const browser = await chromium.launch({
    chromiumSandbox: true,
    args: [
      "--disable-background-networking",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    ],
  })
  try {
    const page = await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce" })
    const errors: string[] = []
    page.setDefaultTimeout(8000)
    page.on("pageerror", (e) => errors.push(e.name))
    await page.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      errors.push("unexpected request")
      return route.abort()
    })
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    const capture = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await page.screenshot({ path: join(root, `${name}.png`), fullPage: true })
    }
    await page.goto(`${origin}/sources`)
    await page.getByLabel("Selected study", { exact: true }).selectOption(lesson.studyId)
    await Promise.all([
      page.waitForResponse(
        (r) => r.url().endsWith("/api/library-selection") && r.request().method() === "POST",
      ),
      button("Select study").click(),
    ])
    const [review] = await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api${fixture.path}`)),
      page.goto(`${origin}${fixture.path}`),
    ])
    expect(review.status()).toBe(200)
    const privacy = button("Confirm privacy review of all projected content")
    expect(await privacy.isDisabled()).toBe(true)
    expect(await page.locator(".book-discovery").count()).toBe(1)
    const panel = page.locator(".book-discovery")
    await panel.locator("summary").press("Enter")
    await panel.getByRole("searchbox").fill("listening")
    await panel.getByRole("searchbox").press("Enter")
    await panel.getByText(opening, { exact: true }).waitFor()
    await button("Candidate links").press("Enter")
    await panel.getByText(/Attention → supports → careful listening/).waitFor()
    for (const width of [375, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await panel
        .locator("li")
        .first()
        .locator("strong")
        .evaluate((el) => el.scrollIntoView({ block: "center" }))
      await capture(`graph-${width}`)
    }
    await panel.locator("li a").first().press("Enter")
    await page.locator("#opening").waitFor()
    expect(await page.locator("#opening").textContent()).toContain(opening)
    await page.goto(`${origin}${fixture.path}`)
    await page.getByText("Inspect every projected value", { exact: false }).click()
    await page
      .locator("summary")
      .filter({ hasText: /^\/sections\/0\/content\/en$/u })
      .click()
    await page.getByLabel("Correct /sections/0/content/en", { exact: true }).fill(correction)
    await button("Save correction").click()
    await button("Acknowledge Support uncertainty").click()
    await privacy.click()
    await panel.locator("summary").press("Enter")
    await button("Candidate links").press("Enter")
    await panel.locator("li").first().waitFor()
    const add = button("Propose diagram for review")
    expect(await add.count()).toBe(1)
    const prior = storage.reviews.current(lesson.id)
    expect(prior?.privacyReviewed).toBe(true)
    expect(await panel.getByLabel("English source label").count()).toBe(1)
    await panel.getByLabel("English source label").fill("Focused attention")
    await panel.getByLabel("English target label").fill("Careful listening")
    await panel.getByLabel("Japanese source label").fill("注意")
    await panel.getByLabel("Japanese target label").fill("傾聴")
    await panel.getByLabel("Qualification in English").fill(caveat.en)
    await panel.getByLabel("Qualification in Japanese").fill(caveat.ja)
    await capture("proposal")
    const [proposal] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes(`/api${fixture.path}`) && r.request().method() === "POST",
      ),
      add.click(),
    ])
    expect(proposal.status()).toBe(200)
    const proposed = storage.reviews.current(lesson.id)
    expect(proposed?.privacyReviewed).toBe(false)
    expect(proposed?.semantic.every((s) => s.status === "unresolved")).toBe(true)
    expect(proposed?.projectionHash).not.toBe(prior?.projectionHash)
    expect(storage.publicationOutputs.list(lesson.studyId)).toHaveLength(0)
    const retry = await page.request.post(proposal.url(), {
      headers: { origin, "content-type": "application/json" },
      data: proposal.request().postData() ?? "",
    })
    expect(retry.status()).toBe(409)
    const forged = await page.request.post(proposal.url(), {
      headers: { origin },
      data: {
        action: "propose-graph",
        expectedId: proposed?.id,
        passage: "0".repeat(64),
        fromEn: "Attention",
        toEn: "Careful listening",
        fromJa: "注意",
        toJa: "傾聴",
        ...caveat,
      },
    })
    expect(forged.status()).toBe(409)
    expect(storage.reviews.current(lesson.id)?.id).toBe(proposed?.id)
    for (const category of ["Support", "Qualifications", "Translation", "Visual assumptions"])
      await button(`Acknowledge ${category} uncertainty`).click()
    await privacy.click()
    await page
      .getByText(/Ready for later publication approval/)
      .first()
      .waitFor()
    const draft = storage.reviews.current(lesson.id)
    if (!draft) throw new TypeError("Missing review")
    expect(storage.publicationOutputs.list(lesson.studyId)).toHaveLength(0)
    await page.locator('a[href*="/read?"]').first().click()
    const edge = page.locator('[data-evidence-edge="supports"]')
    await edge.waitFor()
    expect(await edge.textContent()).toContain(caveat.ja)
    expect(await edge.textContent()).toContain("Focused attention")
    await edge.locator("a").last().press("Enter")
    const note = page.locator('a[id^="note-graph-"]')
    expect(await note.locator("..").textContent()).toContain(opening)
    await note.press("Enter")
    await capture("reader")
    await page.goto(`${origin}/publications/${lesson.studyId}`)
    await button("Publish").click()
    await button("Generate approved files").click()
    await page.getByRole("link", { name: "Download PDF" }).waitFor({ timeout: 60000 })
    await capture("downloads")
    const snapshot = storage.publicationOutputs.list(lesson.studyId)[0]
    if (!snapshot) throw new TypeError("Missing local snapshot")
    expect(snapshot.publication.lessonRevisionId).toBe(lesson.id)
    expect(snapshot.publication.projectionHash).toBe(draft.projectionHash)
    const reopened = openStorage({
      databasePath: fixture.databasePath,
      privateDataRoot: fixture.privateDataRoot,
    })
    try {
      const outputs = reopened.publicationOutputs.outputs(snapshot.publication.id)
      for (const format of ["html", "pdf"]) {
        const pending = page.waitForEvent("download")
        await page.getByRole("link", { name: `Download ${format.toUpperCase()}` }).click()
        const path = await (await pending).path()
        if (!path) throw new TypeError("No downloaded bytes")
        const bytes = await readFile(path)
        const output = outputs.find((o) => o.format === format)
        if (!output) throw new TypeError("No matching released artifact")
        expect(
          bytes.equals(reopened.publicationOutputs.download(output.id) ?? Buffer.alloc(0)),
        ).toBe(true)
        const file = join(root, `download.${format}`)
        await writeFile(file, bytes)
        const text =
          format === "html"
            ? bytes.toString()
            : (await promisify(execFile)("pdftotext", [file, "-"])).stdout
        for (const expected of [opening, correction, caveat.en, caveat.ja])
          expect(text.replace(/\s/gu, "").includes(expected.replace(/\s/gu, ""))).toBe(true)
        expect(text.includes("Mira Canarystone")).toBe(false)
      }
      expect(reopened.counts()).toMatchObject({ attempts: 0, grants: 0 })
    } finally {
      reopened.close()
    }
    const offline = await browser.newPage({ offline: true, javaScriptEnabled: false })
    await offline.goto(pathToFileURL(join(root, "download.html")).href)
    expect(await offline.locator("[data-evidence-edge]").count()).toBe(1)
    await offline.screenshot({ path: join(root, "offline.png"), fullPage: true })
    await promisify(execFile)("pdftoppm", [
      "-png",
      "-scale-to",
      "1100",
      join(root, "download.pdf"),
      join(root, "page"),
    ])
    expect(errors).toEqual([])
  } catch (error) {
    const page = browser.contexts()[0]?.pages()[0]
    await page?.screenshot({ path: join(root, "failure.png") })
    throw error
  } finally {
    await browser.close()
    await fixture.close()
  }
}, 120000)
