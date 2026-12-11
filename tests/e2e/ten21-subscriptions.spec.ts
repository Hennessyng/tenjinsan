import { mkdir } from "node:fs/promises"
import { expect, test } from "@playwright/test"
import { anonymousLocal, proxyAnonymousApi, selectAnonymousStudy } from "./anonymous-local.ts"
import { browserConnectionFixture } from "./browser-connection-fixture.ts"

for (const deployment of ["local", "hosted"] as const) {
  for (const width of [375, 768, 1280]) {
    test(`TEN-21 ${deployment} ChatGPT-only subscription UI at ${width}px`, async ({
      page,
    }, info) => {
      const fixture = await browserConnectionFixture(deployment)
      const evidence = info.outputPath("TEN-21")
      await mkdir(evidence, { recursive: true })
      const errors: string[] = []
      page.on("pageerror", (error) => errors.push(error.message))
      try {
        await proxyAnonymousApi(page, fixture)
        await anonymousLocal(page, fixture, "http://127.0.0.1:4173/sources")
        await selectAnonymousStudy(page)
        await page.setViewportSize({ width, height: 900 })
        await page.goto("http://127.0.0.1:4173/sources/revision-fixture/setup")
        const panel = page.getByRole("region", {
          name: "Local subscription connections",
          exact: true,
        })
        const chat = panel.getByRole("region", { name: "ChatGPT", exact: true })
        for (const provider of ["Claude", "Grok"]) {
          const entry = panel.getByRole("region", { name: provider, exact: true })
          await expect(entry.getByRole("status")).toHaveText("Historical route — read-only")
          await expect(entry.getByRole("button")).toHaveCount(0)
          await entry.scrollIntoViewIfNeeded()
          await page.screenshot({
            path: `${evidence}/${deployment}-${width}-${provider}.png`,
            fullPage: true,
          })
          const denied = await page.request.post(
            `${fixture.origin}/api/subscription-connections/${provider.toLowerCase()}-subscription/connect`,
            { headers: { origin: fixture.origin }, data: {} },
          )
          expect(denied.status()).toBe(deployment === "local" ? 409 : 403)
          expect(await denied.json()).toEqual({
            error: deployment === "local" ? "route-re-review-required" : "local-only",
            transmission: "not-sent",
          })
        }
        await expect(page.getByRole("button", { name: "Connect Codex", exact: true })).toHaveCount(
          0,
        )
        const models = page.getByRole("combobox", { name: "Provider and model", exact: true })
        await expect(models).not.toContainText("Anthropic")
        const refresh = panel.getByRole("button", { name: "Refresh subscription prerequisites" })
        await refresh.focus()
        await expect(refresh).toBeFocused()
        await page.keyboard.press("Enter")
        await expect(refresh).toBeEnabled()
        if (deployment === "local") {
          await expect(
            chat.getByRole("button", { name: "Connect ChatGPT", exact: true }),
          ).toBeEnabled()
          await chat.getByRole("button", { name: "Connect ChatGPT", exact: true }).click()
          await expect(chat.getByRole("status")).toHaveText("Signed in — review before sending")
          await expect(
            chat.getByRole("list", { name: "Models reported by your local tool" }),
          ).toContainText("Synthetic managed ChatGPT")
          await expect(models).toContainText("ChatGPT subscription / Synthetic managed ChatGPT")
          await models.selectOption("chatgpt-subscription/study-model")
          await page.reload()
          await expect(chat.getByRole("status")).toHaveText("Signed in — review before sending")
          await chat.scrollIntoViewIfNeeded()
          await page.screenshot({
            path: `${evidence}/local-${width}-ChatGPT-connected.png`,
            fullPage: true,
          })
          await chat
            .getByRole("button", { name: "Refresh account and models", exact: true })
            .click()
          await expect(
            chat.getByRole("button", { name: "Refresh account and models", exact: true }),
          ).toBeEnabled()
          await chat
            .getByRole("button", { name: "Disconnect local ChatGPT slot", exact: true })
            .click()
          await expect(chat.getByRole("status")).toHaveText(
            "Locally disconnected — route still unverified",
          )
          expect(fixture.calls).toEqual({
            connect: 1,
            refresh: 1,
            disconnect: 1,
            inference: 0,
            legacy: 0,
          })
        } else {
          await expect(chat.getByRole("status")).toHaveText("Unavailable — local-only")
          await expect(
            panel.getByRole("button", { name: /Connect |Disconnect local|Refresh account/ }),
          ).toHaveCount(0)
          await expect(
            chat.getByText(
              "Hosted inference is unavailable. Use the separately reviewed local ChatGPT route; no API replacement is offered.",
              { exact: true },
            ),
          ).toBeVisible()
          await expect(models.getByRole("option")).toHaveCount(1)
          await expect(
            page.getByRole("button", { name: "Review transmission", exact: true }),
          ).toBeDisabled()
          const blocked = await page.request.post(
            `${fixture.origin}/api/subscription-connections/chatgpt-subscription/connect`,
            { headers: { origin: fixture.origin }, data: {} },
          )
          expect(blocked.status()).toBe(403)
          expect(await blocked.json()).toEqual({ error: "local-only", transmission: "not-sent" })
          expect(fixture.calls).toEqual({
            connect: 0,
            refresh: 0,
            disconnect: 0,
            inference: 0,
            legacy: 0,
          })
        }
        await panel.scrollIntoViewIfNeeded()
        await page.screenshot({ path: `${evidence}/${deployment}-${width}-en.png`, fullPage: true })
        expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
          true,
        )
        await page.goto("http://127.0.0.1:4173/sources/revision-fixture/setup?lang=ja")
        await expect(
          page.getByRole("heading", { name: "ローカル契約接続", exact: true }),
        ).toBeVisible()
        await page
          .getByRole("heading", { name: "ローカル契約接続", exact: true })
          .scrollIntoViewIfNeeded()
        await page.screenshot({ path: `${evidence}/${deployment}-${width}-ja.png`, fullPage: true })
        expect(errors).toEqual([])
        expect(fixture.storage.counts()).toMatchObject({ grants: 0, attempts: 0, jobs: 0 })
      } finally {
        await fixture.close()
      }
    })
  }
}

test("failed diagnostics keep subscription and review actions unavailable", async ({
  page,
}, info) => {
  const fixture = await browserConnectionFixture("local")
  const evidence = info.outputPath("TEN-21")
  await mkdir(evidence, { recursive: true })
  try {
    await proxyAnonymousApi(page, fixture)
    await anonymousLocal(page, fixture, "http://127.0.0.1:4173/sources")
    await selectAnonymousStudy(page)
    await page.route("**/api/subscription-connections", (route) =>
      route.fulfill({ status: 503, body: "{}" }),
    )
    await page.goto("http://127.0.0.1:4173/sources/revision-fixture/setup")
    await expect(page.locator('[data-subscription-error="discovery-failed"]')).toBeVisible()
    await expect(page.getByRole("button", { name: "Connect ChatGPT", exact: true })).toHaveCount(0)
    await expect(
      page.getByRole("button", { name: "Review transmission", exact: true }),
    ).toBeDisabled()
    for (const width of [375, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await page.locator('[data-subscription-error="discovery-failed"]').scrollIntoViewIfNeeded()
      await page.screenshot({ path: `${evidence}/diagnostics-failed-${width}.png`, fullPage: true })
    }
    expect(fixture.storage.counts()).toMatchObject({ grants: 0, attempts: 0, jobs: 0 })
  } finally {
    await fixture.close()
  }
})
