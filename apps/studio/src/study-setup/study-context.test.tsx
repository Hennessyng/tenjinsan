// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { LanguageProvider } from "../i18n/LanguageProvider.tsx"
import { LibraryShell } from "../library/LibraryShell.tsx"
import { SetupRoutes } from "./SetupRoutes.tsx"
import { syntheticCatalog } from "./setup-ui-fixture.ts"

const study = {
  id: "zz-selected-study",
  editionId: "edition-fixture",
  title: "Synthetic",
  normalizationId: "revision-fixture",
  normalizations: ["revision-fixture"],
  setupId: null,
}
const normalization = {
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
      blocks: [{ id: "block", text: "Synthetic" }],
    },
  ],
}
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
function mount() {
  render(
    <div id="root">
      <LanguageProvider>
        <LibraryShell>{() => <SetupRoutes />}</LibraryShell>
      </LanguageProvider>
    </div>,
  )
}
it("carries the explicitly selected study and edition through UI draft creation", async () => {
  // Given
  history.replaceState(null, "", "/sources/revision-fixture/setup")
  let posted: { readonly path: string; readonly body: unknown } | undefined
  const request = vi.fn(async (path: string, options?: RequestInit) => {
    if (options?.method === "POST") {
      posted = { path, body: JSON.parse(String(options.body)) }
      return new Response(null, { status: 409 })
    }
    if (path === "/api/library-context")
      return Response.json({
        studies: [study, { ...study, id: "study-fixture" }],
        selectedStudyId: study.id,
      })
    if (path === "/api/subscription-connections") return Response.json(syntheticCatalog())
    return Response.json({
      normalization,
      choices: [{ provider: "chatgpt-subscription", model: "synthetic", label: "Synthetic model" }],
    })
  })
  vi.stubGlobal("fetch", request)
  mount()
  // When
  const button = await screen.findByRole("button", { name: "Review transmission" })
  await waitFor(() => expect(button).toHaveProperty("disabled", false))
  fireEvent.click(button)
  // Then
  await waitFor(() => expect(posted).toBeDefined())
  expect(new URL(posted?.path ?? "", "http://localhost").searchParams.get("studyId")).toBe(study.id)
  expect(new URL(posted?.path ?? "", "http://localhost").searchParams.get("editionId")).toBe(
    study.editionId,
  )
})

it.each([
  { selected: null, query: "" },
  { selected: study, query: "?studyId=old-study&editionId=edition-fixture" },
  { selected: { ...study, editionId: "foreign-edition" }, query: "" },
])(
  "does not create a draft for missing, stale or mismatched explicit selection: %j",
  async ({ selected, query }) => {
    // Given
    history.replaceState(null, "", `/sources/revision-fixture/setup${query}`)
    const request = vi.fn(async (path: string, options?: RequestInit) => {
      if (options?.method === "POST") return new Response(null, { status: 409 })
      if (path === "/api/library-context")
        return Response.json({
          studies: selected ? [selected] : [study],
          selectedStudyId: selected?.id ?? null,
        })
      if (path === "/api/subscription-connections") return Response.json(syntheticCatalog())
      return Response.json({
        normalization,
        choices: [
          { provider: "chatgpt-subscription", model: "synthetic", label: "Synthetic model" },
        ],
      })
    })
    vi.stubGlobal("fetch", request)
    mount()
    const button = await screen.findByRole("button", { name: "Review transmission" })
    await waitFor(() => expect(button).toHaveProperty("disabled", false))
    // When
    fireEvent.click(button)
    // Then
    await screen.findAllByRole("alert")
    expect(request.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(0)
  },
)
