import { existsSync } from "node:fs"
import { join } from "node:path"
import { chromium, type Page } from "@playwright/test"
import { expect } from "vitest"
import { z } from "zod"
import { recognizePreview } from "../../apps/server/src/local-ocr.ts"

export async function lettering() {
  const browser = await chromium.launch({
    chromiumSandbox: true,
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
  })
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: "block" })
    await page.setContent(
      '<div style="font:64px/120px Arial;text-align:center;width:620px;background:white;color:black">RIVER LEVEL 42</div>',
    )
    return await page.locator("div").screenshot()
  } finally {
    await browser.close()
  }
}

const english =
  existsSync("/opt/homebrew/bin/tesseract") &&
  existsSync("/opt/homebrew/share/tessdata/eng.traineddata") &&
  existsSync("/usr/bin/sandbox-exec")
export async function verifyRecognition(
  post: (value: unknown) => Response | Promise<Response>,
  expected: string,
) {
  const base = { expected, order: 11 }
  const preview = await post({ ...base, action: "preview" })
  expect(preview.status).toBe(200)
  const { digest, png } = z
    .object({ digest: z.string(), png: z.string() })
    .parse(await preview.json())
  if (english) {
    const deadline = recognizePreview(png, "eng", 1)
    expect(await recognizePreview(png, "eng")).toEqual({ status: "busy", accepted: false })
    expect(await deadline).toEqual({ status: "unavailable", accepted: false })
    expect(await recognizePreview("not pixels", "eng")).toEqual({
      status: "unavailable",
      accepted: false,
    })
  }
  const command = { ...base, action: "ocr", language: "eng", digest }
  expect
    .soft(await (await post({ ...command, expected: "stale" })).json())
    .toEqual({ error: "stale" })
  expect
    .soft(await (await post({ ...command, digest: "0".repeat(64) })).json())
    .toEqual({ error: "stale" })
  const run = () => post(command)
  const response = await run()
  expect(response.status).toBe(200)
  expect(response.headers.get("cache-control")).toContain("no-store")
  expect(await response.json()).toEqual(
    english
      ? { status: "uncertain", text: "RIVER LEVEL 42", accepted: false }
      : { status: "unavailable", accepted: false },
  )
  for (const change of [{ digest: "0".repeat(64) }, { order: 2 }, { expected: "stale" }])
    expect((await post({ ...command, ...change })).status).toBe(409)
  for (const change of [{ language: "eng+jpn" }, { png: "pixels" }, { path: "input" }])
    expect((await post({ ...command, ...change })).status).toBe(400)
  if (!existsSync("/opt/homebrew/share/tessdata/jpn.traineddata"))
    expect(await (await post({ ...command, language: "jpn" })).json()).toEqual({
      status: "unavailable",
      accepted: false,
    })
  return run
}

export async function checkOcrReview(page: Page, review: string, captures: string) {
  let calls = 0
  const leaks: string[] = []
  page.on("request", (request) => {
    const body = request.postData() ?? ""
    if (body.includes('"action":"ocr"')) calls++
    if (body.includes("RIVER LEVEL") || decodeURIComponent(request.url()).includes("RIVER LEVEL"))
      leaks.push(request.method())
  })
  for (const ja of [false, true]) {
    const prior = calls
    await page.goto(`${review}&lang=${ja ? "ja" : "en"}`)
    await page
      .getByRole("button", { name: ja ? "画像 11 を確認" : "Inspect image 11", exact: true })
      .click()
    const figure = page.locator(".recovery-panel figure")
    await figure.waitFor()
    expect(calls).toBe(prior)
    const read = figure.getByRole("button", {
      name: ja ? "英語をローカルで読み取る" : "Read English locally",
    })
    expect(await read.count()).toBe(1)
    await read.press("Enter")
    if (english) {
      await figure.getByText("RIVER LEVEL 42", { exact: true }).waitFor()
      expect(await figure.innerText()).toContain(ja ? "未確認" : "Unverified")
      expect(await page.locator(".recovery-panel textarea").last().inputValue()).toBe("")
      for (const width of [375, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        await figure
          .getByText("RIVER LEVEL 42", { exact: true })
          .evaluate((el) => el.scrollIntoView({ block: "center" }))
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        )
        await page.screenshot({ path: join(captures, `ocr-${ja ? "ja" : "en"}-${width}.png`) })
      }
      await figure.getByRole("button", { name: ja ? "読み取り結果を破棄" : "Discard text" }).click()
      expect(await figure.innerText()).not.toContain("RIVER LEVEL")
    }
    if (!existsSync("/opt/homebrew/share/tessdata/jpn.traineddata")) {
      await figure
        .getByRole("button", { name: ja ? "日本語をローカルで読み取る" : "Read Japanese locally" })
        .click()
      await figure
        .getByText(
          ja ? /日本語の読み取りは利用できません/u : /Japanese recognition is unavailable/u,
        )
        .waitFor()
      expect(calls).toBe(prior + 2)
    }
    await checkErrors(page, ja, captures)
    await page.reload()
    expect(await page.getByText("RIVER LEVEL 42").count()).toBe(0)
  }
  expect(leaks).toEqual([])
}

async function checkErrors(page: Page, ja: boolean, captures: string) {
  const figure = page.locator(".recovery-panel figure")
  const button = figure.getByRole("button", {
    name: ja ? "英語をローカルで読み取る" : "Read English locally",
  })
  for (const [status, error, en, jp] of [
    [400, "invalid-ocr", "Invalid recognition request", "読み取りリクエストが無効です"],
    [409, "stale", "The image or review has changed", "画像または確認内容が変更されました"],
    [
      409,
      "preview-unavailable",
      "The image preview is unavailable",
      "画像のプレビューを利用できません",
    ],
    [503, "preview-busy", "Another image is being processed", "別の画像を処理中です"],
  ] as const) {
    await page.route("**/recovery*", (route) => route.fulfill({ status, json: { error } }), {
      times: 1,
    })
    await button.click()
    await button.waitFor()
    await page.waitForFunction(() => !document.querySelector("figure button:disabled"))
    expect.soft(await figure.getByRole("status").innerText()).toContain(ja ? jp : en)
    await figure.screenshot({ path: join(captures, `ocr-${ja ? "ja" : "en"}-${error}.png`) })
  }
}
