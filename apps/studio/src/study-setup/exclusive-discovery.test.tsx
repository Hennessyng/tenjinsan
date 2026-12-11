// @vitest-environment happy-dom

import { LOCAL_CHATGPT_INFERENCE_POLICY } from "@reading-studio/contracts/subscriptions"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { LanguageProvider } from "../i18n/LanguageProvider.tsx"
import {
  SetupChoices as ChoicesSchema,
  SetupReview as ReviewSchema,
  SetupDecision,
} from "./client.ts"
import { SetupChoices } from "./SetupChoices.tsx"
import { SetupReview } from "./SetupReview.tsx"
import { SetupSavedStatus } from "./SetupSavedStatus.tsx"
import { syntheticDiscoveryNormalization as normalization } from "./setup-ui-fixture.ts"

const value = ChoicesSchema.parse({
  normalization,
  choices: [
    { provider: "anthropic", model: "legacy-api", label: "Historical API model" },
    { provider: "codex", model: "legacy-codex", label: "Legacy Codex model" },
    { provider: "grok-subscription", model: "legacy-grok", label: "Legacy Grok model" },
    { provider: "chatgpt-subscription", model: "listed-model", label: "Listed ChatGPT" },
  ],
})
function snapshot(local: boolean, access?: unknown) {
  return {
    deployment: local ? "local" : "hosted",
    connections: ["chatgpt-subscription", "claude-subscription", "grok-subscription"].map(
      (provider) => ({
        provider,
        route:
          provider === "chatgpt-subscription"
            ? "codex-app-server"
            : provider === "grok-subscription"
              ? "grok-build"
              : "claude-code-unmodified",
        status: "connected",
        connectionRevision: 1,
        canConnect: true,
        canDispatch: true,
        catalog: "checked",
        account: null,
        authUrl: "https://auth.openai.com/authorize?state=synthetic",
        models: [{ model: "listed-model", label: "Listed ChatGPT", ...(access ? { access } : {}) }],
        blockers: [],
      }),
    ),
  }
}
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

it("offers only managed local ChatGPT and no alternate connect route, even with stale permissive discovery", async () => {
  // Given
  const request = vi.fn(async () => Response.json(snapshot(true)))
  vi.stubGlobal("fetch", request)
  const submit = vi.fn()
  // When
  render(
    <LanguageProvider>
      <SetupChoices value={value} onSubmit={submit} busy={false} />
    </LanguageProvider>,
  )
  const panel = await screen.findByRole("region", { name: "Local subscription connections" })
  // Then
  await waitFor(() =>
    expect(
      within(screen.getByRole("combobox"))
        .getAllByRole("option")
        .filter((option) => option.getAttribute("value") !== ""),
    ).toHaveLength(1),
  )
  expect(screen.queryByRole("option", { name: "Historical API model" })).toBeNull()
  expect(screen.queryByRole("button", { name: "Connect Codex" })).toBeNull()
  expect(within(panel).queryByRole("button", { name: "Connect Grok" })).toBeNull()
  expect(within(panel).queryByRole("button", { name: "Connect Claude" })).toBeNull()
  expect(screen.getByText(/^Historical API model/)).toBeDefined()
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "chatgpt-subscription/listed-model" },
  })
  fireEvent.click(screen.getByRole("button", { name: /^Review transmission$/ }))
  expect(submit).toHaveBeenCalledWith({ provider: "chatgpt-subscription", model: "listed-model" })
  expect(request).toHaveBeenCalledTimes(1)
})

it("keeps hosted discovery and submission unavailable without presenting API alternatives", async () => {
  // Given
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(snapshot(false))),
  )
  const submit = vi.fn()
  // When
  render(
    <LanguageProvider>
      <SetupChoices value={value} onSubmit={submit} busy={false} />
    </LanguageProvider>,
  )
  await screen.findByRole("region", { name: "Local subscription connections" })
  // Then
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /^Review transmission$/ })).toHaveProperty(
      "disabled",
      true,
    ),
  )
  expect(
    within(screen.getByRole("combobox"))
      .queryAllByRole("option")
      .filter((option) => option.getAttribute("value") !== ""),
  ).toHaveLength(0)
  expect(screen.queryByRole("button", { name: "Connect ChatGPT" })).toBeNull()
  expect(screen.queryByRole("button", { name: "Connect Codex" })).toBeNull()
  expect(submit).not.toHaveBeenCalled()
})

it("does not reinterpret a different ChatGPT sign-in route as the managed App Server connection", async () => {
  // Given
  const stale = snapshot(true)
  stale.connections = stale.connections.map((connection) =>
    connection.provider === "chatgpt-subscription"
      ? { ...connection, route: "sign-in-with-chatgpt" }
      : connection,
  )
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(stale)),
  )
  // When
  render(
    <LanguageProvider>
      <SetupChoices value={value} onSubmit={vi.fn()} busy={false} />
    </LanguageProvider>,
  )
  await screen.findByRole("region", { name: "Local subscription connections" })
  // Then
  await waitFor(() =>
    expect(
      within(screen.getByRole("combobox"))
        .queryAllByRole("option")
        .filter((option) => option.getAttribute("value") !== ""),
    ).toHaveLength(0),
  )
  expect(screen.queryByRole("button", { name: "Connect ChatGPT" })).toBeNull()
  expect(screen.getByRole("button", { name: /^Review transmission$/ })).toHaveProperty(
    "disabled",
    true,
  )
})

it.each([
  undefined,
  { kind: "observed-inference", requestId: "synthetic-request" },
  { kind: "execution-unavailable", requestId: "synthetic-request", reason: "rate-limited" },
])("labels listed, observed and unavailable access separately (%j)", async (access) => {
  // Given
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(snapshot(true, access))),
  )
  // When
  const { container } = render(
    <LanguageProvider>
      <SetupChoices value={value} onSubmit={vi.fn()} busy={false} />
    </LanguageProvider>,
  )
  // Then
  await waitFor(() =>
    expect(
      container.querySelector(`[data-model-access="${access?.kind ?? "listed-unverified"}"]`),
    ).not.toBeNull(),
  )
  expect(screen.queryByText(/^Available for generation$/)).toBeNull()
})

it("keeps a saved legacy model visible but makes its review read-only despite stale available=true", () => {
  // Given
  const review = ReviewSchema.parse({
    normalization,
    available: true,
    setup: {
      id: "legacy",
      analysis: {
        provider: "grok-subscription",
        model: "historical-model",
        normalizationRevisionId: "normalization-1",
        scope: {
          kind: "whole-document",
          selected: [{ resourcePath: "book.txt", blockIds: ["block-1"] }],
        },
      },
    },
  })
  const decide = vi.fn()
  // When
  render(
    <LanguageProvider>
      <SetupReview value={review} onDecision={decide} busy={false} />
    </LanguageProvider>,
  )
  // Then
  expect(screen.getByText(/historical-model/)).toBeDefined()
  expect(screen.getByRole("button", { name: /^Send$/ })).toHaveProperty("disabled", true)
  expect(
    screen.getByRole("link", { name: "Re-review with local ChatGPT" }).getAttribute("href"),
  ).toBe("/sources/normalization-1/setup")
  expect(decide).not.toHaveBeenCalled()
})

it("never resumes saved legacy consent even when an older response says canResume=true", () => {
  // Given
  const saved = SetupDecision.parse({
    decision: "send",
    grantId: "legacy-grant",
    analysisProgress: "not-scheduled",
    canResume: true,
    progressUrl: "/jobs?setup=legacy",
    reviewRequired: true,
    reviewUrl: "/sources/normalization-1/setup",
  })
  if (saved.decision !== "send" || !saved.progressUrl) throw new TypeError("Missing saved fixture")
  const resume = vi.fn()
  // When
  render(
    <LanguageProvider>
      <SetupSavedStatus
        value={{ ...saved, progressUrl: saved.progressUrl }}
        onResume={resume}
        busy={false}
      />
    </LanguageProvider>,
  )
  // Then
  expect(screen.queryByRole("button", { name: "Resume saved consent" })).toBeNull()
  expect(
    screen.getByRole("link", { name: "Re-review with local ChatGPT" }).getAttribute("href"),
  ).toBe("/sources/normalization-1/setup")
  expect(resume).not.toHaveBeenCalled()
})

it("does not turn a current local catalog listing into Send eligibility without preparation evidence", () => {
  // Given
  const review = ReviewSchema.parse({
    normalization,
    available: true,
    deployment: "local",
    setup: {
      id: "current",
      analysis: {
        provider: "chatgpt-subscription",
        model: "listed-model",
        processing: { inferencePolicyVersion: LOCAL_CHATGPT_INFERENCE_POLICY },
        normalizationRevisionId: "normalization-1",
        scope: {
          kind: "whole-document",
          selected: [{ resourcePath: "book.txt", blockIds: ["block-1"] }],
        },
      },
    },
  })
  const decide = vi.fn()
  // When
  render(
    <LanguageProvider>
      <SetupReview value={review} onDecision={decide} busy={false} />
    </LanguageProvider>,
  )
  // Then
  expect(screen.getByRole("button", { name: /^Send$/ })).toHaveProperty("disabled", true)
  expect(decide).not.toHaveBeenCalled()
})
