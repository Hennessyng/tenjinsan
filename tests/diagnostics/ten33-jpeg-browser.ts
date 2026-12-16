import { join } from "node:path"
import type { Page } from "@playwright/test"
import { expect } from "vitest"

export async function inspectJpeg(page: Page, root: string) {
  await page.getByRole("button", { name: "Inspect image 10", exact: true }).click()
  const figure = page.locator(".recovery-panel figure")
  const image = figure.locator("img")
  await image.waitFor()
  expect(
    await image.evaluate(async (el) => {
      if (!(el instanceof HTMLImageElement)) throw new Error("No image")
      await el.decode()
      return [el.naturalWidth, el.naturalHeight, el.src.startsWith("data:image/png;")]
    }),
  ).toEqual([24, 16, true])
  expect(await figure.innerText()).toContain("Chapter 1 · Image 10")
  await page.screenshot({ path: join(root, "jpeg.png") })
  await figure.getByRole("link").click()
  await page.getByRole("button", { name: "Retry caption" }).click()
  await page.locator("article mark").waitFor()
  expect(await page.locator("article mark").textContent()).toBe("Winter (mm)")
}
