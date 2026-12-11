// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { roomAt } from "../library/room-map.ts"
import { mountSummary, summaryOutput, summaryView } from "./summary-ui-fixture.tsx"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it.each([
  ["/sources/revision-summary/summary/setup-summary", "accession"],
  ["/sources/setup-normalization", "accession"],
  ["/sources/revision-summary/setup/setup-summary", "lending"],
])("keeps the %s route in its correct existing library room", (path, room) => {
  // Given / When / Then
  expect(roomAt(new URL(path, "http://localhost"))?.id).toBe(room)
})

it.each(["en", "ja"] as const)(
  "reopens a saved summary in %s without account access or a new review",
  async (locale) => {
    // Given / When
    const request = mountSummary({
      path: `/sources/revision-summary/summary/setup-summary?lang=${locale}`,
    })
    // Then
    expect(await screen.findByText(summaryOutput.summary)).toBeTruthy()
    expect(screen.getByText(summaryOutput.qualifications[0] ?? "")).toBeTruthy()
    expect(screen.getByText("Synthetic appendix could not be extracted")).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Synthetic field notes" })).toBeTruthy()
    expect(
      screen.getByRole("heading", { name: locale === "en" ? "Key ideas" : "主な考え" }),
    ).toBeTruthy()
    expect(
      screen
        .getByRole("link", { name: locale === "en" ? "Read summary" : "要約を読む" })
        .getAttribute("href"),
    ).toBe("#summary-content")
    expect(request.mock.calls.every(([, options]) => options?.method !== "POST")).toBe(true)
    expect(request.mock.calls.some(([path]) => path.includes("subscription"))).toBe(false)
    expect(document.activeElement?.id).toBe("summary-heading")
  },
)

it("offers summary access beside the source without an interview prerequisite", async () => {
  // Given
  mountSummary({ path: "/sources?lang=en" })
  // When
  const link = await screen.findByRole("link", { name: "Book summaries" })
  fireEvent.click(link)
  // Then
  expect(await screen.findByRole("link", { name: /Read saved summary/ })).toBeTruthy()
  expect(window.location.pathname).toBe("/sources/revision-summary/summary")
  expect(screen.queryByText(/Complete the interview/)).toBeNull()
})

it.each(["queued", "running", "unknown", "failed", "cancelled"] as const)(
  "reads saved %s status and only refreshes on explicit request",
  async (state) => {
    // Given
    const request = mountSummary({ state })
    const refresh = await screen.findByRole("button", { name: "Refresh saved status" })
    // When
    fireEvent.click(refresh)
    // Then
    await waitFor(() =>
      expect(
        request.mock.calls.filter(
          ([path]) => path === "/api/summaries/revision-summary/setup-summary",
        ),
      ).toHaveLength(2),
    )
    expect(request.mock.calls.every(([, options]) => options?.method !== "POST")).toBe(true)
    expect(screen.queryByText(summaryOutput.summary)).toBeNull()
    if (state === "queued") {
      expect(screen.getByText(/No provider usage receipt yet/)).toBeTruthy()
      expect(screen.queryByText(/Provider-reported tokens: 0/)).toBeNull()
    } else expect(screen.getByText(/Unknown usage is not zero/)).toBeTruthy()
    if (state === "unknown") expect(screen.getByText(/Do not retry automatically/)).toBeTruthy()
    if (state === "failed") expect(screen.getByText(/invalid summary/)).toBeTruthy()
  },
)

it("describes an in-flight status refresh as a read, never a new Send decision", async () => {
  // Given
  const request = mountSummary({ state: "running" })
  const refresh = await screen.findByRole("button", { name: "Refresh saved status" })
  let complete: ((response: Response) => void) | undefined
  request.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        complete = resolve
      }),
  )
  // When
  fireEvent.click(refresh)
  // Then
  expect(screen.getByText("Reading saved status only — no send or new review.")).toBeTruthy()
  expect(screen.queryByText(/Saving your Send decision/)).toBeNull()
  complete?.(Response.json(summaryView("running")))
  await waitFor(() => expect(refresh.hasAttribute("disabled")).toBe(false))
})

it("keeps the saved reader mounted when native in-page navigation changes only the fragment", async () => {
  // Given
  const request = mountSummary()
  await screen.findByText(summaryOutput.summary)
  const target = document.getElementById("summary-content")
  target?.focus()
  // When
  await act(async () => {
    history.pushState(history.state, "", "#summary-content")
    window.dispatchEvent(new PopStateEvent("popstate"))
  })
  // Then
  expect(document.getElementById("summary-content")).toBe(target)
  expect(document.activeElement).toBe(target)
  expect(
    request.mock.calls.filter(([path]) => path === "/api/summaries/revision-summary/setup-summary"),
  ).toHaveLength(1)
})
