// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { mountSummary } from "./summary-ui-fixture.tsx"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("requires fresh acknowledgements of exact source/destination and application limits before Send", async () => {
  // Given
  const request = mountSummary({ state: "review" })
  const send = await screen.findByRole("button", { name: "Send for summary" })
  expect(send.hasAttribute("disabled")).toBe(true)
  expect(screen.getByText("reader@example.test")).toBeTruthy()
  expect(screen.getByText("synthetic-account")).toBeTruthy()
  expect(screen.getByText("workspace-synthetic")).toBeTruthy()
  expect(screen.getByText("study-model")).toBeTruthy()
  expect(
    screen.getByText(/Provider tokens, internal requests and cost are not controlled/),
  ).toBeTruthy()
  expect(screen.getByText("Careful reading keeps the exceptions beside the claim.")).toBeTruthy()
  // When
  fireEvent.click(screen.getByRole("checkbox", { name: /Accept application limits/ }))
  fireEvent.click(screen.getByRole("checkbox", { name: /reviewed the extraction omissions/ }))
  fireEvent.click(send)
  // Then
  expect(await screen.findByText("Queued — not yet sent")).toBeTruthy()
  const sent = request.mock.calls.filter(
    ([path, options]) => path.endsWith("/setup-summary") && options?.method === "POST",
  )
  expect(sent).toHaveLength(1)
  expect(JSON.parse(String(sent[0]?.[1]?.body))).toEqual({
    reviewBinding: "b".repeat(64),
    acknowledgeLimits: true,
    acknowledgeOmissions: true,
  })
})

it("creates a review only after explicit model choice, not when the book-summary entry opens", async () => {
  // Given
  const request = mountSummary({ path: "/sources/revision-summary/summary?lang=en" })
  const start = await screen.findByRole("button", { name: "New summary review" })
  expect(request.mock.calls.every(([, options]) => options?.method !== "POST")).toBe(true)
  // When
  fireEvent.click(start)
  fireEvent.change(await screen.findByRole("combobox", { name: "Summary model" }), {
    target: { value: "study-model" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Review summary request" }))
  // Then
  expect(await screen.findByRole("button", { name: "Send for summary" })).toBeTruthy()
  expect(request.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1)
  expect(screen.getByRole("checkbox", { name: /Accept application limits/ })).toHaveProperty(
    "checked",
    false,
  )
})

it.each(["queued", "running", "unknown"] as const)(
  "requires an honest stop acknowledgement for %s work and reads the saved cancellation",
  async (state) => {
    // Given
    const request = mountSummary({ state })
    const cancel = await screen.findByRole("button", {
      name: state === "unknown" ? "Stop uncertain summary" : "Cancel summary",
    })
    expect(cancel.hasAttribute("disabled")).toBe(true)
    // When
    fireEvent.click(screen.getByRole("checkbox", { name: /Stopping cannot recall/ }))
    fireEvent.click(cancel)
    // Then
    expect(await screen.findByText(/Cancelled — no summary was accepted/)).toBeTruthy()
    const mutations = request.mock.calls.filter(([, options]) => options?.method === "POST")
    expect(mutations).toHaveLength(1)
    expect(mutations[0]?.[0]).toBe(
      `/api/study-jobs/summary-setup-summary/${state === "unknown" ? "resolve" : "cancel"}`,
    )
  },
)

it("keeps changed-destination refusal actionable without retrying or treating it as success", async () => {
  // Given
  const request = mountSummary({ state: "review", sendFailure: true })
  const send = await screen.findByRole("button", { name: "Send for summary" })
  fireEvent.click(screen.getByRole("checkbox", { name: /Accept application limits/ }))
  fireEvent.click(screen.getByRole("checkbox", { name: /reviewed the extraction omissions/ }))
  // When
  fireEvent.click(send)
  // Then
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    expect.stringMatching(/destination changed/),
  )
  await waitFor(() =>
    expect(request.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1),
  )
  expect(screen.queryByText("Queued — not yet sent")).toBeNull()
})
