import { mkdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { uploadHarness } from "@reading-studio/server/upload-fixture"
import { z } from "zod"

const evidence = process.env["TEN20_EVIDENCE_DIR"]
const Catalog = z.record(z.string(), z.string())
const languages = ["en", "ja"] as const
const libraryRooms = [
  { id: "accession", n: 1 },
  { id: "lending", n: 2 },
  { id: "reference", n: 3 },
  { id: "reading", n: 4 },
  { id: "catalogue", n: 5 },
  { id: "bindery", n: 6 },
  { id: "review", n: 7 },
  { id: "ledger", n: 8 },
  { id: "display", n: 9 },
] as const
const deskWidth = (viewport: number): number => Math.min(936, 0.672 * viewport)

let harness: Awaited<ReturnType<typeof uploadHarness>>
const catalogs = {} as Record<(typeof languages)[number], z.infer<typeof Catalog>>
test.beforeAll(async () => {
  harness = await uploadHarness({ studioAssets: true, providerAvailable: true })
  if (evidence) await mkdir(evidence, { recursive: true })
  for (const language of languages) {
    const file = language === "en" ? "EN.json" : "JP.json"
    catalogs[language] = Catalog.parse(
      JSON.parse(await readFile(join(process.cwd(), "packages/contracts/src/i18n", file), "utf8")),
    )
  }
})
test.afterAll(async () => {
  await harness?.close()
})

async function settleDesk(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const desk = document.getElementById("desk")
    if (!desk) throw new TypeError("Missing desk")
    let previous = Number.NaN
    let stable = 0
    for (let frame = 0; frame < 240; frame += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const current = desk.getBoundingClientRect().x
      stable = current === previous ? stable + 1 : 0
      if (stable >= 4) return
      previous = current
    }
    throw new TypeError("Desk failed to settle")
  })
}

async function measureDesk(page: Page) {
  return page.evaluate(() => {
    const desk = document.getElementById("desk")
    if (!desk) throw new TypeError("Missing desk")
    const box = desk.getBoundingClientRect()
    return {
      viewport: window.innerWidth,
      x: box.x,
      right: box.right,
      width: box.width,
      documentOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
}

async function expectIntakeFits(page: Page, label: string): Promise<void> {
  const fit = await page.evaluate(() => {
    const rect = (selector: string) => {
      const element = document.querySelector(selector)
      if (!element) throw new TypeError(`Missing ${selector}`)
      const box = element.getBoundingClientRect()
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom }
    }
    const pane = document.querySelector<HTMLElement>("#desk .desk-main")
    const book = document.querySelector<HTMLElement>("#desk .import-book")
    const form = document.querySelector<HTMLElement>("#desk .intake-paper form")
    if (!pane || !book || !form) throw new TypeError("Missing intake frame")
    const paper = rect(".intake-paper")
    const note = rect(".intake-note")
    const overlaps = !(
      paper.right <= note.left + 0.5 ||
      note.right <= paper.left + 0.5 ||
      paper.bottom <= note.top + 0.5 ||
      note.bottom <= paper.top + 0.5
    )
    return {
      pane: rect("#desk .desk-main"),
      paper,
      overlaps,
      inside: Object.fromEntries(
        [
          ".intake-heading",
          ".intake-paper",
          ".intake-paper form",
          ".intake-paper label",
          "#epub-file",
          ".intake-paper button",
          ".intake-note",
        ].map((selector) => [selector, rect(selector)]),
      ),
      paneOverflow: pane.scrollWidth - pane.clientWidth,
      bookOverflow: book.scrollWidth - book.clientWidth,
      formOverflow: form.scrollWidth - form.clientWidth,
      documentOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
  expect(fit.paneOverflow, `${label}: desk-main horizontal overflow`).toBeLessThanOrEqual(1)
  expect(fit.bookOverflow, `${label}: intake horizontal overflow`).toBeLessThanOrEqual(1)
  expect(fit.formOverflow, `${label}: form horizontal overflow`).toBeLessThanOrEqual(1)
  expect(fit.documentOverflow, `${label}: document horizontal overflow`).toBeLessThanOrEqual(1)
  expect(fit.overlaps, `${label}: intake paper overlaps guidance note`).toBe(false)
  for (const [selector, box] of Object.entries(fit.inside)) {
    expect(box.left, `${label}: ${selector} left`).toBeGreaterThanOrEqual(fit.pane.left - 1)
    expect(box.right, `${label}: ${selector} right`).toBeLessThanOrEqual(fit.pane.right + 1)
  }
  for (const selector of [".intake-paper label", "#epub-file", ".intake-paper button"]) {
    const box = fit.inside[selector]
    if (!box) throw new TypeError(`Missing ${selector}`)
    expect(box.left, `${label}: ${selector} inside paper`).toBeGreaterThanOrEqual(
      fit.paper.left - 1,
    )
    expect(box.right, `${label}: ${selector} inside paper`).toBeLessThanOrEqual(fit.paper.right + 1)
  }
}

async function expectReachable(page: Page, selector: string, label: string): Promise<void> {
  const target = page.locator(selector).last()
  await target.scrollIntoViewIfNeeded()
  const hit = await target.evaluate((element) => {
    const pane = document.querySelector("#desk .desk-main")
    if (!pane) throw new TypeError("Missing pane")
    const box = element.getBoundingClientRect()
    const bounds = pane.getBoundingClientRect()
    const top = Math.max(box.top, bounds.top)
    const bottom = Math.min(box.bottom, bounds.bottom)
    const left = Math.max(box.left, bounds.left)
    const right = Math.min(box.right, bounds.right)
    const visible = bottom > top && right > left
    const owner = visible ? document.elementFromPoint((left + right) / 2, (top + bottom) / 2) : null
    return { visible, owns: owner !== null && element.contains(owner), pane: bounds.height }
  })
  expect(hit.visible, `${label}: ${selector} scrolls into view`).toBe(true)
  expect(hit.owns, `${label}: ${selector} is not occluded`).toBe(true)
}

async function expectFrameInViewport(page: Page, label: string): Promise<void> {
  const frame = await page.evaluate(() => {
    const foot = document.querySelector("#desk .desk-foot")
    const route = document.querySelector("#route")
    if (!foot || !route) throw new TypeError("Missing frame")
    return {
      height: window.innerHeight,
      width: window.innerWidth,
      footBottom: foot.getBoundingClientRect().bottom,
      routeTop: route.getBoundingClientRect().top,
    }
  })
  expect(frame.footBottom, `${label}: footer within viewport`).toBeLessThanOrEqual(frame.height + 1)
  if (frame.width < 960) {
    expect(frame.footBottom, `${label}: footer above room navigation`).toBeLessThanOrEqual(
      frame.routeTop + 1,
    )
  }
}

for (const room of libraryRooms) {
  test(`TEN-20 ${room.id} desk follows min(936px, 67.2vw) at fluid and capped desktop widths`, async ({
    page,
  }) => {
    // Given
    await page.setViewportSize({ width: 961, height: 800 })
    await page.goto(`${harness.origin}/?room=${room.id}&lang=en`)
    await expect(page.locator("#desk.is-open")).toBeVisible()
    for (const width of [960, 961, 1200, 1392, 1394, 1920]) {
      // When
      await page.setViewportSize({ width, height: 800 })
      await settleDesk(page)
      const desk = await measureDesk(page)
      // Then
      expect(desk.width, `${room.id} desk width at ${width}`).toBeCloseTo(deskWidth(width), 0)
      expect(desk.right, `${room.id} desk right edge at ${width}`).toBeLessThanOrEqual(width + 1)
      expect(desk.documentOverflow, `${room.id} document overflow at ${width}`).toBeLessThanOrEqual(
        1,
      )
    }
  })
}

test("TEN-20 desk keeps full-width mobile layout just below 960px and at 767/769", async ({
  page,
}) => {
  // Given
  await page.setViewportSize({ width: 959, height: 800 })
  await page.goto(`${harness.origin}/?room=accession&lang=en`)
  await expect(page.locator("#desk.is-open")).toBeVisible()
  for (const width of [375, 767, 769, 959]) {
    // When
    await page.setViewportSize({ width, height: 800 })
    await settleDesk(page)
    const desk = await measureDesk(page)
    // Then
    expect(desk.x, `desk left edge at ${width}`).toBeCloseTo(0, 0)
    expect(desk.width, `desk is full available width at ${width}`).toBeCloseTo(width, 0)
  }
})

for (const language of languages) {
  test(`TEN-20 ${language} intake fits the available sheet, scrolls to its bottom and keeps guidance reachable`, async ({
    page,
  }) => {
    // Given
    await page.goto(`${harness.origin}/imports?lang=${language}`)
    await expect(page.locator("#epub-file")).toBeVisible()
    await expect(page.locator("#reading h1")).toHaveCount(1)
    for (const height of [800, 500, 420]) {
      for (const width of [767, 769, 959, 961, 1280, 1394, 1920]) {
        // Below 960px at 420px high the frame scrolls as a whole; the dedicated short mobile
        // test covers it with the stricter clipped-reachability contract.
        if (width < 960 && height < 500) continue
        // When
        await page.setViewportSize({ width, height })
        await settleDesk(page)
        const label = `${language} ${width}x${height}`
        // Then
        await expectIntakeFits(page, label)
        await expectFrameInViewport(page, label)
        await expectReachable(page, "#desk .intake-note", label)
        await expectReachable(page, "#desk .intake-paper button", label)
        await expectReachable(page, "#desk .import-content > p a", label)
        await expectReachable(page, "#desk .desk-main .note", label)
        if (evidence && height === 800) {
          await page.screenshot({
            path: join(evidence, `intake-${language}-${width}x${height}.png`),
          })
        }
      }
    }
  })
}

/**
 * A control is reachable when, after scrolling it into view, its whole box survives every
 * clipping ancestor (and the optional frame), lies in the viewport, and it owns its own centre.
 */
async function expectAllReachable(
  page: Page,
  selector: string,
  label: string,
  frame: string | null,
): Promise<void> {
  const total = await page.locator(selector).count()
  expect(total, `${label}: ${selector} exists`).toBeGreaterThan(0)
  for (let index = 0; index < total; index += 1) {
    const target = page.locator(selector).nth(index)
    await target.scrollIntoViewIfNeeded()
    const hit = await target.evaluate((element, container) => {
      const box = element.getBoundingClientRect()
      let top = Math.max(box.top, 0)
      let bottom = Math.min(box.bottom, window.innerHeight)
      let left = Math.max(box.left, 0)
      let right = Math.min(box.right, window.innerWidth)
      const clips: Element[] = []
      const frameElement = container === null ? null : document.querySelector(container)
      if (frameElement) clips.push(frameElement)
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent)
        if (style.overflowX !== "visible" || style.overflowY !== "visible") clips.push(parent)
      }
      for (const clip of clips) {
        const bounds = clip.getBoundingClientRect()
        top = Math.max(top, bounds.top)
        bottom = Math.min(bottom, bounds.bottom)
        left = Math.max(left, bounds.left)
        right = Math.min(right, bounds.right)
      }
      const whole =
        bottom > top &&
        right > left &&
        top <= box.top + 1 &&
        bottom >= box.bottom - 1 &&
        left <= box.left + 1 &&
        right >= box.right - 1
      const owner = whole ? document.elementFromPoint((left + right) / 2, (top + bottom) / 2) : null
      return { whole, owns: owner !== null && element.contains(owner) }
    }, frame)
    expect(hit.whole, `${label}: ${selector}[${index}] fits whole inside its scroll port`).toBe(
      true,
    )
    expect(hit.owns, `${label}: ${selector}[${index}] is not occluded`).toBe(true)
  }
}

async function scrollDeskToEnd(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const selector of ["#desk-body", "#desk .desk-main"]) {
      const element = document.querySelector<HTMLElement>(selector)
      if (element) element.scrollTop = element.scrollHeight
    }
  })
}

for (const language of languages) {
  test(`TEN-20 ${language} short mobile frame keeps every control, note, footer and room navigation reachable at 420px high`, async ({
    page,
  }) => {
    // Given
    await page.goto(`${harness.origin}/imports?lang=${language}`)
    await expect(page.locator("#epub-file")).toBeVisible()
    for (const width of [375, 767, 769, 959]) {
      // When
      await page.setViewportSize({ width, height: 420 })
      await settleDesk(page)
      const label = `${language} ${width}x420`
      // Then
      const frame = await page.evaluate(() => {
        const box = (selector: string) => {
          const element = document.querySelector(selector)
          if (!element) throw new TypeError(`Missing ${selector}`)
          const rect = element.getBoundingClientRect()
          return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
        }
        const overflow = (selector: string) => {
          const element = document.querySelector(selector)
          if (!element) throw new TypeError(`Missing ${selector}`)
          return element.scrollWidth - element.clientWidth
        }
        return {
          height: window.innerHeight,
          desk: box("#desk"),
          route: box("#route"),
          bodyOverflow: overflow("#desk-body"),
          paneOverflow: overflow("#desk .desk-main"),
          documentOverflow:
            document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      })
      expect(frame.desk.left, `${label}: desk left`).toBeCloseTo(0, 0)
      expect(frame.desk.right, `${label}: desk keeps full available width`).toBeCloseTo(width, 0)
      expect(frame.desk.bottom, `${label}: desk ends above room navigation`).toBeLessThanOrEqual(
        frame.route.top + 1,
      )
      expect(frame.route.bottom, `${label}: room navigation inside viewport`).toBeLessThanOrEqual(
        frame.height + 1,
      )
      expect(frame.bodyOverflow, `${label}: desk body horizontal overflow`).toBeLessThanOrEqual(1)
      expect(frame.paneOverflow, `${label}: desk-main horizontal overflow`).toBeLessThanOrEqual(1)
      expect(frame.documentOverflow, `${label}: document overflow`).toBeLessThanOrEqual(1)
      await expectIntakeFits(page, label)
      for (const selector of [
        "#desk .room-plate",
        "#desk-title",
        "#desk .study-selection select",
        "#desk .study-selection button",
        "#desk .intake-heading h2",
        "#desk .intake-heading p",
        "#desk .intake-paper h3",
        "#desk .intake-paper > p",
        "#desk .intake-paper label",
        "#epub-file",
        "#desk .intake-paper button",
        "#desk .intake-note h3",
        "#desk .intake-note p",
        "#desk .import-content > p a",
        "#desk .desk-main .note h3",
        "#desk .desk-main .note p",
        "#desk .desk-foot .status",
        "#desk .desk-foot .pager button",
      ]) {
        await expectAllReachable(page, selector, label, "#desk")
      }
      await expectAllReachable(page, "#route button", label, null)
      if (evidence) {
        await scrollDeskToEnd(page)
        await page.screenshot({
          path: join(evidence, `short-mobile-${language}-${width}x420-end.png`),
        })
      }
    }
  })
}

test("TEN-20 changing room at a short mobile height returns the whole desk to its top", async ({
  page,
}) => {
  // Given
  await page.setViewportSize({ width: 375, height: 420 })
  await page.goto(`${harness.origin}/imports?lang=en`)
  await expect(page.locator("#epub-file")).toBeVisible()
  await scrollDeskToEnd(page)
  // When
  await page.locator("#desk .desk-foot .pager button", { hasText: "Next room" }).focus()
  await page.keyboard.press("Enter")
  // Then
  await expect(page.locator("#desk-title")).toHaveText("Decide what leaves the library")
  await expect(page.locator("#desk-title")).toBeFocused()
  const offsets = await page.evaluate(() =>
    ["#desk-body", "#desk .desk-main"].map(
      (selector) => document.querySelector<HTMLElement>(selector)?.scrollTop ?? 0,
    ),
  )
  expect(offsets).toEqual([0, 0])
})

test("TEN-20 a chosen file keeps its unsaved-edit protection: Escape stays, Return to hall asks first", async ({
  page,
}) => {
  // Given
  const copy = catalogs.en
  await page.setViewportSize({ width: 961, height: 700 })
  await page.goto(`${harness.origin}/imports?lang=en`)
  await page.locator("#epub-file").setInputFiles({
    name: "unsaved.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Synthetic"),
  })
  await page.locator("#epub-file").focus()
  // When
  await page.keyboard.press("Escape")
  // Then
  await expect(page.locator("#library")).toHaveAttribute("data-mode", "desk")
  await expect(page).toHaveURL(/\/imports(\?|$)/)
  expect(
    await page.locator("#epub-file").evaluate((input) => (input as HTMLInputElement).files?.length),
  ).toBe(1)
  // When
  await page.getByRole("button", { name: "Return to hall", exact: true }).click()
  // Then
  const dialog = page.getByRole("dialog", { name: copy["departure.title"] ?? "" })
  await expect(dialog).toBeVisible()
  await page.getByRole("button", { name: copy["departure.stay"] ?? "", exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator("#library")).toHaveAttribute("data-mode", "desk")
  await page.getByRole("button", { name: "Return to hall", exact: true }).click()
  await page.getByRole("button", { name: copy["departure.leave"] ?? "", exact: true }).click()
  await expect(page.locator("#library")).toHaveAttribute("data-mode", "hall")
})

test("TEN-20 intake keeps the empty form disabled and labelled", async ({ page }) => {
  // Given
  await page.goto(`${harness.origin}/imports?lang=en`)
  // When / Then
  await expect(page.getByLabel(/Choose EPUB/)).toBeVisible()
  await expect(page.locator("#desk .intake-paper button")).toBeDisabled()
})

for (const width of [375, 961, 1280]) {
  test(`TEN-20 long filename import stays inside intake and keeps feedback at ${width}`, async ({
    page,
  }) => {
    // Given
    const name = `${"synthetic-extremely-long-document-name-".repeat(5)}end.txt`
    await page.setViewportSize({ width, height: 700 })
    await page.goto(`${harness.origin}/imports?lang=en`)
    await settleDesk(page)
    await page.locator("#epub-file").setInputFiles({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from("Synthetic first line\n\nSynthetic second line"),
    })
    await expect(page.locator("#desk .intake-paper button")).toBeEnabled()
    await expectIntakeFits(page, `long name ${width}`)
    // When
    const uploaded = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/imports/upload") && response.request().method() === "POST",
    )
    await page.locator("#desk .intake-paper button").click()
    expect((await uploaded).status()).toBe(202)
    // Then
    await expect(page.getByRole("link", { name: "Read this book", exact: true })).toBeVisible()
    await expectIntakeFits(page, `long name receipt ${width}`)
    await expectReachable(page, "#desk .import-content > p a", `long name receipt ${width}`)
    if (evidence) await page.screenshot({ path: join(evidence, `long-name-receipt-${width}.png`) })
  })
}

test("TEN-20 keyboard reaches the picker then the action and Escape returns to the hall", async ({
  page,
}) => {
  // Given
  await page.setViewportSize({ width: 961, height: 700 })
  await page.goto(`${harness.origin}/imports?lang=en`)
  await expect(page.locator("#desk-title")).toBeFocused()
  // When
  let reached = false
  for (let step = 0; step < 40 && !reached; step += 1) {
    await page.keyboard.press("Tab")
    reached = await page.evaluate(() => document.activeElement?.id === "epub-file")
  }
  // Then
  expect(reached).toBe(true)
  await expectReachable(page, "#epub-file", "keyboard picker")
  await page.keyboard.press("Escape")
  await expect(page.locator("#library")).toHaveAttribute("data-mode", "hall")
})

test("TEN-20 keyboard moves from the chosen file to the enabled import action", async ({
  page,
}) => {
  // Given
  await page.setViewportSize({ width: 961, height: 700 })
  await page.goto(`${harness.origin}/imports?lang=en`)
  await page.locator("#epub-file").setInputFiles({
    name: "keyboard.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Synthetic"),
  })
  await page.locator("#epub-file").focus()
  // When
  await page.keyboard.press("Tab")
  // Then
  await expect(page.locator("#desk .intake-paper button")).toBeFocused()
  await expectReachable(page, "#desk .intake-paper button", "keyboard action")
})

test("TEN-20 reduced motion removes the desk slide while the widened desk stays bounded", async ({
  page,
}) => {
  // Given
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.setViewportSize({ width: 1280, height: 800 })
  // When
  await page.goto(`${harness.origin}/imports?lang=en`)
  // Then
  await expect(page.locator("#desk.is-open")).toBeVisible()
  expect(
    await page.locator("#desk").evaluate((desk) => getComputedStyle(desk).transitionDuration),
  ).toBe("0s")
  expect((await measureDesk(page)).width).toBeCloseTo(deskWidth(1280), 0)
  await expectIntakeFits(page, "reduced motion 1280")
})

async function settleCamera(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const camera = document.querySelector<HTMLElement>(".camera")
    if (!camera) throw new TypeError("Missing camera")
    let previous = ""
    let stable = 0
    for (let frame = 0; frame < 360; frame += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const current = camera.style.transform
      stable = current === previous ? stable + 1 : 0
      if (stable >= 3) return
      previous = current
    }
    throw new TypeError("Camera failed to settle")
  })
}

for (const language of languages) {
  test(`TEN-20 ${language} hall pins drop only the Inspect subtitle`, async ({ page }) => {
    // Given
    const catalog = catalogs[language]
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(`${harness.origin}/?lang=${language}`)
    await expect(page.locator(".station .pin")).toHaveCount(libraryRooms.length)
    await settleCamera(page)
    // When
    const pins = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".station .pin")].map((pin) => ({
        label: pin.getAttribute("aria-label"),
        number: pin.querySelector(".pin-n")?.textContent,
        name: pin.querySelector(".pin-t b")?.textContent,
        subtitles: pin.querySelectorAll(".pin-t em").length,
        text: pin.textContent,
      })),
    )
    // Then
    const inspect = language === "en" ? "Inspect" : "見る"
    for (const room of libraryRooms) {
      const name = catalog[`room.${room.id}.name`]
      const action = catalog[`room.${room.id}.action`]
      const pin = pins.find((item) => item.label === `${room.n}. ${name}. ${action}.`)
      expect(pin, `pin ${room.id} keeps its explicit accessible name`).toBeDefined()
      expect(pin?.number).toBe(String(room.n))
      expect(pin?.name).toBe(name)
      expect(pin?.subtitles, `pin ${room.id} has no subtitle`).toBe(0)
      expect(pin?.text, `pin ${room.id} text`).toBe(`${room.n}${name}`)
      expect(pin?.text).not.toContain(inspect)
    }
  })
}

test("TEN-20 a hall pin still opens its room from the keyboard", async ({ page }) => {
  // Given
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`${harness.origin}/?lang=en`)
  await expect(page.locator(".station .pin")).toHaveCount(libraryRooms.length)
  await settleCamera(page)
  // When
  await page.getByRole("button", { name: /^1\. Import & read\./ }).focus()
  await page.keyboard.press("Enter")
  // Then
  await expect(page.locator("#desk-title")).toHaveText("Bring a book in and read")
  await expect(page).toHaveURL(/\/imports(\?|$)/)
})
