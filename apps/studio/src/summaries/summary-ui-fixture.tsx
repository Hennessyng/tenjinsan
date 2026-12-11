import { APP_SUMMARY_POLICY } from "@reading-studio/contracts"
import { render } from "@testing-library/react"
import { vi } from "vitest"
import { App } from "../App.tsx"
import { syntheticCatalog } from "../study-setup/setup-ui-fixture.ts"

export const summaryBook = {
  edition: {
    id: "edition-summary",
    title: "Synthetic field notes",
    format: "txt",
    originalHash: "a".repeat(64),
    originalBlobHash: "a".repeat(64),
  },
  normalization: {
    id: "revision-summary",
    editionId: "edition-summary",
    editionHash: "a".repeat(64),
    parserVersion: "txt-1",
    normalizerVersion: "1",
    coverage: "partial",
    omissions: [{ path: "appendix.txt", reason: "Synthetic appendix could not be extracted" }],
    resources: [
      {
        path: "book.txt",
        role: "main-chapter",
        status: "included",
        blocks: [
          { id: "block-summary", text: "Careful reading keeps the exceptions beside the claim." },
        ],
      },
    ],
  },
}
export const summaryOutput = {
  summary: "The field notes recommend checking evidence and retaining exceptions.",
  keyIdeas: ["Compare the claim with its evidence."],
  qualifications: ["A narrow exception does not erase all supporting evidence."],
  coverage: "The extracted passage is represented. The appendix was unavailable.",
}
export const summaryStudy = {
  id: "study-summary",
  editionId: "edition-summary",
  title: summaryBook.edition.title,
  normalizationId: "revision-summary",
  normalizations: ["revision-summary"],
  setupId: "setup-summary",
}
export function summaryView(
  state:
    | "review"
    | "queued"
    | "running"
    | "completed"
    | "unknown"
    | "failed"
    | "cancelled" = "completed",
) {
  return {
    ...summaryBook,
    setupId: "setup-summary",
    setup: {
      id: "setup-summary",
      studyId: summaryStudy.id,
      analysis: {
        model: "study-model",
        destination: {
          provider: "chatgpt-subscription",
          accountId: "synthetic-generation",
          workspaceId: "workspace-synthetic",
          installationId: "installation-summary",
          connectionRevision: 0,
          billingRoute: "subscription-provider-managed",
          executionPolicy: "tool-managed-v1",
          observedAccount: {
            email: "reader@example.test",
            accountId: "synthetic-account",
            planType: "fixture",
            workspaceId: "workspace-synthetic",
          },
        },
      },
    },
    policy: APP_SUMMARY_POLICY,
    requestBytes: 2200,
    reviewBinding: "b".repeat(64),
    attempts: state === "review" || state === "queued" ? 0 : 1,
    job:
      state === "review"
        ? null
        : {
            id: "summary-setup-summary",
            state: state === "unknown" ? "paused" : state,
            cancellationRequested: false,
            reason: state === "unknown" ? "outcome_unknown" : undefined,
            usage:
              state === "queued"
                ? { kind: "known", inputTokens: 0, outputTokens: 0 }
                : { kind: "unknown" },
          },
    output: state === "completed" ? summaryOutput : null,
    failure: state === "failed" ? "malformed-output" : null,
  }
}
export function mountSummary({
  state = "completed",
  path = "/sources/revision-summary/summary/setup-summary?lang=en",
  sendFailure = false,
}: {
  readonly state?: Parameters<typeof summaryView>[0]
  readonly path?: string
  readonly sendFailure?: boolean
} = {}) {
  let current = summaryView(state)
  const request = vi.fn(async (path: string, options?: RequestInit) => {
    if (path === "/api/library-context")
      return Response.json({ studies: [summaryStudy], selectedStudyId: summaryStudy.id })
    if (path === "/api/source-library")
      return Response.json({ documents: [summaryBook], pending: [] })
    if (path.startsWith("/api/source-reader/"))
      return Response.json({ ...summaryBook, chapter: 0, span: null })
    if (path === "/api/subscription-connections")
      return Response.json(syntheticCatalog("study-model", "Synthetic managed model"))
    if (path === "/api/summaries/revision-summary") {
      if (options?.method === "POST") {
        current = summaryView("review")
        return Response.json(current, { status: 201 })
      }
      return Response.json({
        ...summaryBook,
        studies: [{ id: summaryStudy.id }],
        summaries: [
          {
            setupId: "setup-summary",
            studyId: summaryStudy.id,
            model: "study-model",
            state: current.job?.state ?? "review",
          },
        ],
      })
    }
    if (path === "/api/summaries/revision-summary/setup-summary") {
      if (options?.method === "POST") {
        if (sendFailure)
          return Response.json(
            { error: "subscription-connection-changed", transmission: "not-sent" },
            { status: 409 },
          )
        current = summaryView("queued")
        return Response.json(current, { status: 202 })
      }
      return Response.json(current)
    }
    if (path.startsWith("/api/study-jobs/")) {
      current = summaryView("cancelled")
      return Response.json({ id: "summary-setup-summary", state: "cancelled" })
    }
    return Response.json({}, { status: 404 })
  })
  vi.stubGlobal("fetch", request)
  const root = document.createElement("div")
  root.id = "root"
  document.body.replaceChildren(root)
  window.history.replaceState(null, "", path)
  render(<App />, { container: root })
  return request
}
