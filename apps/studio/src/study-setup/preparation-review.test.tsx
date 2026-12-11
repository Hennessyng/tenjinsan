// @vitest-environment happy-dom

import { SourcePreparationFailure } from "@reading-studio/contracts/source"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { LanguageProvider } from "../i18n/LanguageProvider.tsx"
import { SetupReview as ReviewSchema } from "./client.ts"
import { PreparationRefusal } from "./PreparationRefusal.tsx"
import { SetupReview } from "./SetupReview.tsx"

afterEach(() => {
  cleanup()
  localStorage.clear()
})
it("keeps an available provider from enabling Send when route capacity is unverified", () => {
  // Given
  const value = ReviewSchema.parse({
    setup: {
      id: "setup-1",
      analysis: {
        provider: "anthropic",
        model: "synthetic",
        normalizationRevisionId: "normalization-1",
        scope: {
          kind: "whole-document",
          selected: [{ resourcePath: "source.txt", blockIds: ["block-1"] }],
        },
      },
    },
    normalization: {
      id: "normalization-1",
      editionId: "edition-1",
      editionHash: "a".repeat(64),
      parserVersion: "1",
      normalizerVersion: "1",
      coverage: "complete",
      resources: [
        {
          path: "source.txt",
          role: "main-chapter",
          status: "included",
          blocks: [{ id: "block-1", text: "Synthetic" }],
        },
      ],
    },
    available: true,
    preparation: {
      state: "blocked",
      reason: "capacity-unknown",
      groupCount: 1,
      partCount: 1,
      unsentRanges: [{ resourcePath: "source.txt", blockId: "block-1", start: 0, end: 9 }],
      allowance: {
        cap: 20,
        used: 4,
        remaining: 16,
        plannedAttempts: 16,
        reservedLaterAttempts: 8,
        uncertainCounts: true,
      },
    },
  })
  // When
  render(
    <LanguageProvider>
      <SetupReview value={value} onDecision={vi.fn()} busy={false} />
    </LanguageProvider>,
  )
  // Then
  expect(screen.getByRole("button", { name: /^Send$/ }).hasAttribute("disabled")).toBe(true)
  expect(screen.queryByText("capacity-unknown", { selector: "code" })).toBeNull()
  expect(screen.getByText(/exact model\/route token capacity/)).toBeDefined()
  expect(screen.getByText(/source\.txt · block-1 · UTF-16 \[0, 9\)/)).toBeDefined()
})

it("does not offer another or smaller book as recovery from a whole-book refusal", () => {
  // Given
  const failure = SourcePreparationFailure.parse({
    error: "scope-limit",
    coverage: {
      transmission: "not-sent",
      reason: "capacity-unknown",
      requiredWindows: 1,
      maxWindows: 128,
      unsentRanges: [{ resourcePath: "source.txt", blockId: "block-1", start: 0, end: 9 }],
    },
  })
  // When
  render(
    <LanguageProvider>
      <PreparationRefusal failure={failure} />
    </LanguageProvider>,
  )
  // Then
  expect(document.querySelector('a[href="/imports"]')).toBeNull()
})
