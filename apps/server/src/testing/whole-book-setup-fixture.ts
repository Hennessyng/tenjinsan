import { afterEach } from "vitest"
import { z } from "zod"
import { interviewFixture } from "./interview-fixture.ts"
import { sourceViewerFixture } from "./source-viewer-fixture.ts"

export type Fixture = Awaited<ReturnType<typeof sourceViewerFixture>>
const fixtures: Fixture[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
})
const settings = {
  temperature: 0,
  topP: 1,
  maxOutputTokens: 1000,
  seed: null,
  reasoningEffort: "default",
} as const
export const Created = z.object({ setupId: z.string() })
export const edition = {
  id: "edition-fixture",
  originalHash: "a".repeat(64),
  originalBlobHash: "a".repeat(64),
  title: "The art of paying attention",
}
export const normalization = (id: string, resources: readonly unknown[]) => ({
  id,
  editionId: edition.id,
  editionHash: edition.originalHash,
  parserVersion: "parser-1",
  normalizerVersion: "normalizer-1",
  coverage: "partial" as const,
  resources,
})

export async function open(options?: { readonly interview?: boolean }) {
  const fixture = options?.interview
    ? await interviewFixture({ managedChatGPT: true })
    : await sourceViewerFixture({ managedChatGPT: true })
  fixtures.push(fixture)
  const headers = { origin: fixture.origin, "content-type": "application/json" }
  const create = (revision: string, body: unknown) =>
    fetch(`${fixture.origin}/api/study-setup/${revision}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    })
  const decide = (revision: string, setupId: string, body: unknown) =>
    fetch(`${fixture.origin}/api/study-setup/${revision}/${setupId}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    })
  return { fixture, headers, create, decide }
}

export function historicalPartial(fixture: Fixture, options?: { readonly granted?: boolean }) {
  fixture.storage.sources.appendSetup({
    parentRevisionId: null,
    record: {
      id: "setup-historical",
      studyId: "study-fixture",
      editionId: edition.id,
      analysis: {
        editionHash: edition.originalHash,
        normalizationRevisionId: "revision-fixture",
        scope: {
          kind: "partial",
          selected: [
            { resourcePath: "chapter-one.xhtml", blockIds: ["opening", "passage", "unsafe"] },
          ],
          exclusions: [{ resourcePath: "chapter-two.xhtml", blockIds: ["second"] }],
        },
        provider: "openai",
        model: "fixture",
        analysisPromptVersion: "analysis-1",
        analysisSchemaVersion: "analysis-1",
        settings,
      },
      generation: { promptVersion: "generation-1", schemaVersion: "generation-1", settings },
    },
  })
  if (options?.granted) {
    const study = fixture.storage.sources.listStudiesByEdition(edition.id)[0]
    if (!study) throw new TypeError("Missing study")
    const installationId =
      fixture.storage.sources.getInstallation(study.ownerId) ??
      fixture.storage.sources.createInstallation({
        id: "installation-historical",
        ownerId: study.ownerId,
      })
    fixture.storage.sources.appendGrant({
      id: "grant-setup-historical",
      kind: "active",
      setupRevisionId: "setup-historical",
      installationId,
      ownerId: study.ownerId,
      categories: ["book-text"],
      approvedAt: "2026-01-01T00:00:00.000Z",
    })
  }
}
