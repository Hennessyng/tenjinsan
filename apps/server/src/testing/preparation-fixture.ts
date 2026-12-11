import { DEFAULT_ARCHIVE_LIMITS } from "@reading-studio/ingestion/archive"
import { afterEach, expect } from "vitest"
import { z } from "zod"
import { managedServerChoice } from "./managed-server-session.ts"
import { uploadHarness } from "./upload-harness.ts"

const harnesses: Awaited<ReturnType<typeof uploadHarness>>[] = []
afterEach(async () => {
  for (const harness of harnesses.splice(0)) await harness.close()
})
export async function preparationDraft(bytes: Buffer<ArrayBuffer>, media: string) {
  const harness = await uploadHarness({
    providerAvailable: true,
    limits: DEFAULT_ARCHIVE_LIMITS,
    queueAnalysis: true,
    managedChatGPT: true,
    managedCapacity: true,
    localSubscriptions: true,
  })
  harnesses.push(harness)
  const uploaded = await fetch(`${harness.origin}/api/imports/upload`, {
    method: "POST",
    headers: { ...harness.headers, "content-type": media },
    body: bytes,
  })
  expect(uploaded.status).toBe(202)
  const revision = z
    .object({ normalizationRevisionId: z.string() })
    .parse(await uploaded.json()).normalizationRevisionId
  const headers = { origin: harness.origin, "content-type": "application/json" }
  const response = await fetch(`${harness.origin}/api/study-setup/${revision}`, {
    method: "POST",
    headers,
    body: JSON.stringify(managedServerChoice),
  })
  expect(response.status).toBe(201)
  const setupId = z.object({ setupId: z.string() }).parse(await response.json()).setupId
  const send = () =>
    fetch(`${harness.origin}/api/study-setup/${revision}/${setupId}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "send" }),
    })
  return { harness, revision, setupId, headers, send }
}
