import { pathToFileURL } from "node:url"
import { type Browser, expect } from "@playwright/test"

export async function verifyOfflinePublication(
  browser: Browser,
  target: string,
  screenshot: string,
) {
  const offline = await browser.newContext({ offline: true })
  try {
    const requests: string[] = []
    await offline.route(/https?:\/\//, (route) => {
      requests.push(route.request().url())
      return route.abort()
    })
    const document = await offline.newPage()
    await document.goto(pathToFileURL(target).href)
    await expect(document.locator("main")).toContainText("Ask a colleague")
    await expect(document.locator("main")).toContainText("何を聞いたか相手に尋ねる。")
    expect(requests).toEqual([])
    await document.screenshot({ path: screenshot, fullPage: true })
  } finally {
    await offline.close()
  }
}
