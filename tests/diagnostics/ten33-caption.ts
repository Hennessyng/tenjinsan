import { join } from "node:path"
import { crc32, deflateSync, inflateSync } from "node:zlib"
import type { Page } from "@playwright/test"
import { expect } from "vitest"

export async function checkOccurrences(
  preview: (order: number) => Response | Promise<Response>,
  result: { digest: string },
) {
  expect(result).toMatchObject({ occurrence: 1, caption: { text: "Spring rain (mm)" } })
  expect(await (await preview(5)).json()).toMatchObject({
    occurrence: 5,
    digest: result.digest,
    caption: { text: "秋の雨量 (mm)", continuation: [{ text: "Station 東 🌧" }] },
  })
  for (const order of [6, 7, 8, 9])
    expect(await (await preview(order)).json()).toMatchObject({
      occurrence: order,
      caption: null,
    })
  for (const order of [2, 3, 4, 12]) expect((await preview(order)).status).toBe(409)
  const jpeg = await preview(10)
  expect(jpeg.status).toBe(200)
  expect(await jpeg.json()).toMatchObject({
    width: 24,
    height: 16,
    accepted: false,
    caption: { text: "Winter (mm)" },
  })
}

export function checkBars(data: string) {
  const png = Buffer.from(data, "base64")
  const pixels = inflateSync(png.subarray(41, -16), { maxOutputLength: 3201 })
  expect([pixels[23], pixels[97 * 20 + 23]]).toEqual([255, 0])
}

export function chart(width: number, length = 33 * (width + 1)) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(33, 4)
  header[8] = 8
  const pixels = Buffer.alloc(length, 255)
  for (let y = 0; y < 33; y++) {
    const row = y * (width + 1)
    pixels[row] = 0
    pixels.fill(0, row + 1, row + 1 + (y < 16 ? 22 : 55))
  }
  function chunk(name: string, data: Buffer) {
    const body = Buffer.concat([Buffer.from(name), data])
    const result = Buffer.alloc(body.length + 8)
    result.writeUInt32BE(data.length)
    body.copy(result, 4)
    result.writeUInt32BE(crc32(body), body.length + 4)
    return result
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

export async function checkCaptionReturn(
  page: Page,
  caption: { text: string; blockId: string },
  { lang, captures }: { lang: string; captures: string },
) {
  const mark = page.locator("article mark")
  const panel = page.locator(".recovery-panel")
  const figure = panel.locator("figure")
  await mark.waitFor()
  expect(await mark.textContent()).toBe(caption.text)
  expect(await page.evaluate(() => document.activeElement?.id)).toBe(caption.blockId)
  await page.screenshot({ path: join(captures, `${lang}-source.png`) })
  const back = page.getByRole("link", {
    name: lang === "ja" ? "画像 1 に戻る" : "Return to image 1",
  })
  await back.press("Enter")
  await figure.waitFor()
  expect(await figure.textContent()).toContain(caption.text)
  await panel
    .getByRole("button", { name: lang === "ja" ? "画像 5 を確認" : "Inspect image 5" })
    .click()
  await figure.getByText("秋の雨量 (mm)", { exact: true }).waitFor()
  await figure.getByRole("link").press("Enter")
  await mark.first().waitFor()
  expect(await mark.allTextContents()).toEqual(["秋の雨量 (mm)", "Station 東 🌧"])
  for (const [index, id] of [[1, "b"], [2, "c"] as const] as const) {
    await page.locator(".reader nav a").nth(index).press("Enter")
    await page.locator("article").getByText(`Detour ${id}`, { exact: false }).waitFor()
    expect(await mark.count()).toBe(0)
  }
  await page
    .getByRole("link", { name: lang === "ja" ? "図説明に戻る" : "Return to caption" })
    .press("Enter")
  await mark.first().waitFor()
  expect(await mark.allTextContents()).toEqual(["秋の雨量 (mm)", "Station 東 🌧"])
  await page.screenshot({ path: join(captures, `${lang}-chain.png`) })
  await page
    .getByRole("link", { name: lang === "ja" ? "画像 5 に戻る" : "Return to image 5" })
    .click()
  await figure.getByText("秋の雨量 (mm)", { exact: true }).waitFor()
  await page.screenshot({ path: join(captures, `${lang}-return.png`) })
}
