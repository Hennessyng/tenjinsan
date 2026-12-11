// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { LanguageProvider } from "../i18n/LanguageProvider.tsx"
import { LANGUAGE_STORAGE_KEY } from "../i18n/preference.ts"
import { SetupRoutes } from "./SetupRoutes.tsx"
import { syntheticCurrentAnalysis, syntheticPreparedLocalReview } from "./setup-ui-fixture.ts"

const review = {
  setup: {
    id: "setup-fixture",
    analysis: {
      ...syntheticCurrentAnalysis,
      model: "offered/model",
      normalizationRevisionId: "revision-fixture",
      scope: {
        kind: "whole-document",
        selected: [{ resourcePath: "document.txt", blockIds: ["block-fixture"] }],
      },
    },
  },
  normalization: {
    id: "revision-fixture",
    editionId: "edition-fixture",
    editionHash: "a".repeat(64),
    parserVersion: "2",
    normalizerVersion: "2",
    coverage: "complete",
    resources: [
      {
        path: "document.txt",
        role: "main-chapter",
        status: "included",
        blocks: [{ id: "block-fixture", text: "Synthetic source" }],
      },
    ],
  },
  ...syntheticPreparedLocalReview,
}
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})
it.each([
  { code: "subscription-connection-changed", locale: "en" },
  { code: "subscription-unverified", locale: "en" },
  { code: "unsupported-model", locale: "en" },
  { code: "input-limit", locale: "en" },
  { code: "outcome-unknown", locale: "en" },
  { code: "subscription-connection-changed", locale: "ja" },
] as const)(
  "retains the safe $code refusal and recovered unavailability ($locale)",
  async ({ code, locale }) => {
    // Given
    history.replaceState(null, "", "/sources/revision-fixture/setup/setup-fixture")
    localStorage.setItem(LANGUAGE_STORAGE_KEY, locale)
    let refused = false
    const request = vi.fn(async (_path: string, options?: RequestInit) => {
      if (options?.method === "POST") {
        refused = true
        return Response.json(
          { error: code, transmission: "not-sent", message: "SYNTHETIC_NATIVE_DETAIL_NOT_FOR_UI" },
          { status: 409 },
        )
      }
      return Response.json({ ...review, available: !refused })
    })
    vi.stubGlobal("fetch", request)
    render(
      <LanguageProvider>
        <SetupRoutes />
      </LanguageProvider>,
    )
    const send = await screen.findByRole("button", { name: locale === "ja" ? "送信" : "Send" })
    // When
    fireEvent.click(send)
    // Then
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain(code)
    expect(alert.textContent).not.toMatch(
      /draft is missing|この下書きは存在しない|SYNTHETIC_NATIVE_DETAIL_NOT_FOR_UI/,
    )
    await waitFor(() => expect(send).toHaveProperty("disabled", true))
    expect(request.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1)
    expect(screen.queryByRole("heading", { name: /Consent saved|同意を保存/ })).toBeNull()
  },
)

it.each([
  { error: "Setup unavailable" },
  { error: "SYNTHETIC_NATIVE_DETAIL_NOT_FOR_UI", transmission: "not-sent" },
  { error: "subscription-connection-changed", transmission: "unknown" },
])("keeps the conflict fallback for an untrusted refusal envelope: %j", async (body) => {
  // Given
  history.replaceState(null, "", "/sources/revision-fixture/setup/setup-fixture")
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_path: string, options?: RequestInit) =>
      options?.method === "POST" ? Response.json(body, { status: 409 }) : Response.json(review),
    ),
  )
  render(
    <LanguageProvider>
      <SetupRoutes />
    </LanguageProvider>,
  )
  // When
  fireEvent.click(await screen.findByRole("button", { name: "Send" }))
  // Then
  const alert = await screen.findByRole("alert")
  expect(alert.textContent).toContain("draft is missing")
  expect(alert.textContent).not.toContain("SYNTHETIC_NATIVE_DETAIL_NOT_FOR_UI")
})

it("does not expose a non-JSON service failure or automatically repeat Send", async () => {
  // Given
  history.replaceState(null, "", "/sources/revision-fixture/setup/setup-fixture")
  const request = vi.fn(async (_path: string, options?: RequestInit) =>
    options?.method === "POST"
      ? new Response("SYNTHETIC_NATIVE_DETAIL_NOT_FOR_UI", { status: 503 })
      : Response.json(review),
  )
  vi.stubGlobal("fetch", request)
  render(
    <LanguageProvider>
      <SetupRoutes />
    </LanguageProvider>,
  )
  // When
  fireEvent.click(await screen.findByRole("button", { name: "Send" }))
  // Then
  const alert = await screen.findByRole("alert")
  expect(alert.textContent).toContain("could not be confirmed")
  expect(alert.textContent).not.toContain("SYNTHETIC_NATIVE_DETAIL_NOT_FOR_UI")
  expect(request.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1)
})
