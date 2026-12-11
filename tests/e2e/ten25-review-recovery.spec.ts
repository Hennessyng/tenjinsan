import { mkdir, writeFile } from "node:fs/promises"
import { expect, type Page, test } from "@playwright/test"
import { ProviderError } from "@reading-studio/providers"
import { sourceViewerFixture } from "@reading-studio/server/source-viewer-fixture"
import { type SetupSendInput, studySetupSend } from "@reading-studio/server/study-setup-send"
import { z } from "zod"
import { anonymousLocal, proxyAnonymousApi, selectAnonymousStudy } from "./anonymous-local.ts"
import {
  attachBrowserManaged,
  browserManagedChoice,
  browserManagedOptions,
} from "./anonymous-managed-setup.ts"

async function recoveryFixture(onSetupSend: (input: SetupSendInput) => void) {
  return attachBrowserManaged(
    await sourceViewerFixture({ ...browserManagedOptions, providerAvailable: false, onSetupSend }),
  )
}
async function review(
  page: Page,
  fixture: Awaited<ReturnType<typeof recoveryFixture>>,
  locale: string,
) {
  await proxyAnonymousApi(page, fixture)
  await anonymousLocal(page, fixture, "http://127.0.0.1:4173/sources")
  await selectAnonymousStudy(page)
  const draft = await page.request.post(`${fixture.origin}/api/study-setup/revision-fixture`, {
    headers: { origin: fixture.origin },
    data: browserManagedChoice,
  })
  expect(draft.status()).toBe(201)
  const { setupId } = z.object({ setupId: z.string() }).parse(await draft.json())
  await page.goto(`http://127.0.0.1:4173/sources/revision-fixture/setup/${setupId}?lang=${locale}`)
  return setupId
}

for (const width of [375, 768, 1280]) {
  test(`saved refusal keeps a consent-only heading and no Resume across reload at ${width}px`, async ({
    page,
  }, info) => {
    let schedules = 0
    const fixture = await recoveryFixture(() => {
      schedules++
      throw new ProviderError("unsupported-model")
    })
    const locale = width === 768 ? "ja" : "en"
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.name))
    const evidence = info.outputPath("TEN-25-review")
    await mkdir(evidence, { recursive: true })
    try {
      // Given
      await page.setViewportSize({ width, height: 900 })
      const setupId = await review(page, fixture, locale)
      // When
      await page
        .getByRole("button", { name: locale === "ja" ? "送信" : "Send", exact: true })
        .click()
      // Then
      const heading = locale === "ja" ? "同意を保存しました" : "Consent saved"
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible()
      await expect(page.getByRole("alert")).toContainText("unsupported-model")
      const resume = page.getByRole("button", {
        name: locale === "ja" ? "予約を再開" : "Resume scheduling",
        exact: true,
      })
      await expect(resume).toHaveCount(0)
      await page.reload()
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible()
      await expect(page.getByRole("alert")).toContainText("unsupported-model")
      await expect(resume).toHaveCount(0)
      await page.getByRole("alert").scrollIntoViewIfNeeded()
      await page.screenshot({ path: `${evidence}/blocked-${locale}-${width}.png`, fullPage: true })
      expect(schedules).toBe(1)
      expect(fixture.storage.counts()).toMatchObject({ grants: 1, jobs: 0, attempts: 0 })
      expect(fixture.storage.sources.getGrant(`grant-${setupId}`)?.kind).toBe("active")
      expect(errors).toEqual([])
      await writeFile(
        `${evidence}/refusal-state.json`,
        JSON.stringify(
          {
            fixtureOnly: true,
            schedules,
            grant: fixture.storage.sources.getGrant(`grant-${setupId}`),
            counts: fixture.storage.counts(),
          },
          null,
          2,
        ),
      )
    } finally {
      await page.context().close()
      await fixture.close()
    }
  })

  test(`explicit Resume schedules with the existing consent while repeated Send only reads status at ${width}px`, async ({
    page,
  }, info) => {
    let schedules = 0
    let enqueue: ReturnType<typeof studySetupSend> = () => {
      throw new TypeError("Synthetic enqueue not initialized")
    }
    const fixture = await recoveryFixture((input) => {
      schedules++
      if (schedules === 1) throw new TypeError("Synthetic scheduling interruption")
      enqueue(input)
    })
    enqueue = studySetupSend(fixture.storage, true, {
      localSubscriptions: true,
      capacity: browserManagedOptions.bookMapCapacity,
    })
    const evidence = info.outputPath("TEN-25-review")
    await mkdir(evidence, { recursive: true })
    try {
      // Given
      await page.setViewportSize({ width, height: 900 })
      const setupId = await review(page, fixture, "en")
      await page.getByRole("button", { name: "Send", exact: true }).click()
      await expect(page.getByRole("heading", { name: "Consent saved", exact: true })).toBeVisible()
      const grant = fixture.storage.sources.getGrant(`grant-${setupId}`)
      expect(grant?.kind).toBe("active")
      await page
        .getByRole("button", { name: "Resume scheduling", exact: true })
        .scrollIntoViewIfNeeded()
      await page.screenshot({ path: `${evidence}/incomplete-${width}.png`, fullPage: true })
      // When
      await page.getByRole("button", { name: "Resume scheduling", exact: true }).click()
      // Then
      await expect(page.locator('[data-analysis-progress="queued"]')).toBeVisible()
      await expect(
        page.getByRole("heading", { name: "Transmission approved", exact: true }),
      ).toBeVisible()
      await expect(
        page.getByRole("button", { name: "Resume scheduling", exact: true }),
      ).toHaveCount(0)
      const replay = await page.request.post(
        `${fixture.origin}/api/study-setup/revision-fixture/${setupId}`,
        { headers: { origin: fixture.origin }, data: { decision: "send" } },
      )
      expect(replay.status()).toBe(200)
      expect(await replay.json()).toMatchObject({
        grantId: `grant-${setupId}`,
        analysisProgress: "queued",
        canResume: false,
      })
      await page.reload()
      await expect(page.locator('[data-analysis-progress="queued"]')).toBeVisible()
      await page.screenshot({ path: `${evidence}/resumed-${width}.png`, fullPage: true })
      expect(schedules).toBe(2)
      expect(fixture.storage.sources.getGrant(`grant-${setupId}`)).toEqual(grant)
      expect(fixture.storage.counts()).toMatchObject({ grants: 1, attempts: 0 })
      expect(fixture.storage.execution.listSetupJobs(setupId).length).toBeGreaterThan(0)
      await writeFile(
        `${evidence}/resume-state.json`,
        JSON.stringify(
          {
            fixtureOnly: true,
            schedules,
            grant,
            jobs: fixture.storage.execution.listSetupJobs(setupId),
            counts: fixture.storage.counts(),
          },
          null,
          2,
        ),
      )
    } finally {
      await page.context().close()
      await fixture.close()
    }
  })
}
