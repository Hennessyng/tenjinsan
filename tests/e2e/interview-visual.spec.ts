import { mkdir, writeFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"
import { interviewFixture } from "@reading-studio/server/interview-fixture"
import { anonymousLocal, fenceLocalFixture } from "./anonymous-local.ts"

test("interview visual matrix covers every question, review and language", async ({
  page,
  browser,
}) => {
  // Given
  const fixture = fenceLocalFixture(
    await interviewFixture({
      serverHost: "127.0.0.1",
      providerAvailable: false,
      bookMapCapacity: null,
    }),
  )
  const evidence = test.info().outputPath("interview-matrix")
  await mkdir(evidence, { recursive: true })
  const captures: {
    readonly file: string
    readonly width: number
    readonly language: string
    readonly step: string
    readonly overflow: boolean
  }[] = []
  try {
    await anonymousLocal(page, fixture)
    // When / Then
    for (const width of [375, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      for (const language of ["en", "ja"] as const) {
        for (const step of ["angle", "context", "decision", "extra", "~review"]) {
          await page.goto(
            `${fixture.origin}/interviews/study-fixture?step=${step}&lang=${language}`,
          )
          await expect(page.locator(".interview")).toHaveAttribute("lang", language)
          if (step === "~review") {
            await expect(page.locator(".interview ol .response")).toHaveCount(3)
          } else {
            const question = fixture.definition.steps.find(
              (item) => item.question.id === step,
            )?.question
            if (!question) throw new TypeError("Missing synthetic matrix question")
            await expect(
              page.getByRole("heading", { name: question.prompt[language], exact: true }),
            ).toBeVisible()
          }
          await page
            .locator("details")
            .first()
            .evaluate((element) => {
              element.setAttribute("open", "")
            })
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          )
          expect(overflow).toBe(false)
          const file = `matrix-${width}-${language}-${step.replace("~", "")}.png`
          await page.screenshot({ path: `${evidence}/${file}`, fullPage: true })
          captures.push({ file, width, language, step, overflow })
        }
      }
    }
    await page.goto(`${fixture.origin}/interviews`)
    await expect(page.getByRole("link", { name: /Where would you like/ })).toBeVisible()
    await page.screenshot({ path: `${evidence}/index.png`, fullPage: true })
    await page.goto(`${fixture.origin}/interviews/missing-study`)
    await expect(page.getByRole("heading", { name: /Interview unavailable/ })).toBeVisible()
    await page.screenshot({ path: `${evidence}/unavailable.png`, fullPage: true })
    const anonymous = await browser.newContext()
    try {
      const reader = await anonymous.newPage()
      await anonymousLocal(reader, fixture, "/interviews/study-fixture")
      await expect(
        reader.getByRole("heading", { name: "Where would you like to begin?", exact: true }),
      ).toBeVisible()
      expect((await anonymous.request.get(`${fixture.origin}/interviews`)).status()).toBe(200)
      expect(
        (await anonymous.request.get(`${fixture.origin}/interviews/study-fixture`)).status(),
      ).toBe(200)
      const foreign = await anonymous.request.get(`${fixture.origin}/interviews/missing-study`)
      expect(foreign.status()).toBe(404)
      expect(await foreign.text()).not.toContain("Where would you like to begin?")
    } finally {
      await anonymous.close()
    }
    expect(captures).toHaveLength(30)
    expect(fixture.storage.counts()).toMatchObject({ grants: 0, attempts: 0, publications: 0 })
    await writeFile(
      `${evidence}/visual-matrix.json`,
      JSON.stringify(
        {
          captures,
          motion: "none",
          renderedBy:
            "Playwright Chromium; anonymous local Hono server and SQLite; synthetic historical bank",
          visualApproval: false,
        },
        null,
        2,
      ),
    )
  } finally {
    await fixture.close()
  }
})
