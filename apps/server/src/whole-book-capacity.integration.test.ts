import { afterEach, expect, it } from "vitest"
import { z } from "zod"
import { managedServerChoice } from "./testing/managed-server-session.ts"
import { uploadHarness } from "./testing/upload-harness.ts"

const harnesses: Awaited<ReturnType<typeof uploadHarness>>[] = []
afterEach(async () => {
  for (const harness of harnesses.splice(0)) await harness.close()
})

it("refuses normal Send without a verified route/token capacity, before granting or scheduling", async () => {
  // Given
  const harness = await uploadHarness({
    providerAvailable: true,
    queueAnalysis: true,
    localSubscriptions: true,
    managedChatGPT: true,
  })
  harnesses.push(harness)
  const imported = await fetch(`${harness.origin}/api/imports/upload`, {
    method: "POST",
    headers: { ...harness.headers, "content-type": "text/plain" },
    body: "A synthetic whole book.\n\nAn exception follows.",
  })
  expect(imported.status).toBe(202)
  const revision = z
    .object({ normalizationRevisionId: z.string() })
    .parse(await imported.json()).normalizationRevisionId
  const headers = { origin: harness.origin, "content-type": "application/json" }
  const draft = await fetch(`${harness.origin}/api/study-setup/${revision}`, {
    method: "POST",
    headers,
    body: JSON.stringify(managedServerChoice),
  })
  expect(draft.status).toBe(201)
  const id = z.object({ setupId: z.string() }).parse(await draft.json()).setupId
  // When
  const response = await fetch(`${harness.origin}/api/study-setup/${revision}/${id}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ decision: "send" }),
  })
  // Then
  expect(response.status).toBe(422)
  const result: unknown = await response.json()
  expect(result).toMatchObject({
    error: "scope-limit",
    coverage: { reason: "capacity-unknown", transmission: "not-sent" },
  })
  const review = await fetch(`${harness.origin}/api/study-setup/${revision}/${id}`).then(
    (response) => response.json(),
  )
  expect(review).toMatchObject({
    preparation: {
      reason: "capacity-unknown",
      allowance: { cap: 64, used: 0, reservedLaterAttempts: 12, uncertainCounts: true },
    },
  })
  const normalization = harness.sourceStorage.sources.getNormalization(revision)
  if (!normalization || !harness.managed) throw new TypeError("Missing managed import fixture")
  const expected = normalization.resources.flatMap((resource) =>
    resource.status === "included"
      ? resource.blocks
          .filter((block) => block.text.length > 0)
          .map((block) => ({
            resourcePath: resource.path,
            blockId: block.id,
            start: 0,
            end: block.text.length,
          }))
      : [],
  )
  const ranges = z
    .object({
      preparation: z.object({
        unsentRanges: z.array(
          z.object({
            resourcePath: z.string(),
            blockId: z.string(),
            start: z.number(),
            end: z.number(),
          }),
        ),
      }),
    })
    .parse(review).preparation.unsentRanges
  expect(ranges).toEqual(expected)
  expect(harness.managed.refresh).not.toHaveBeenCalled()
  expect(harness.managed.session).not.toHaveBeenCalled()
  expect(harness.sourceStorage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
})
