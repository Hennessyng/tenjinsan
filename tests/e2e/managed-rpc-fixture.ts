import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { subscriptionDestination } from "@reading-studio/contracts"
import type { VerifiedRouteCapacity } from "@reading-studio/providers"
import { sourceViewerFixture } from "@reading-studio/server/source-viewer-fixture"
import { registerSyntheticSubscriptionTool } from "@reading-studio/storage/test-support"
import { fenceLocalFixture } from "./anonymous-local.ts"

export async function managedRpcFixture(
  scenario: "success" | "malformed" | "fallback" = "success",
) {
  const directory = await mkdtemp(join(tmpdir(), "ten21-managed-rpc-"))
  const control = join(directory, "control")
  await mkdir(control)
  const binary = join(directory, "synthetic-tool")
  await writeFile(
    binary,
    `#!/bin/sh\nexec "${process.execPath}" "${resolve("packages/storage/tests/subscription-execution-fixture.cjs")}" kind:codex scenario:${scenario} "control:${control}" "$@"\n`,
    { mode: 0o700 },
  )
  const keys = [
    "STUDIO_SUBSCRIPTION_CODEX_BINARY",
    "STUDIO_SUBSCRIPTION_GROK_BINARY",
    "STUDIO_CODEX_BINARY",
  ] as const
  const previous = keys.map((key) => [key, process.env[key]] as const)
  for (const key of keys) process.env[key] = binary
  registerSyntheticSubscriptionTool(binary)
  const restore = async () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(directory, { recursive: true, force: true })
  }
  let source: Awaited<ReturnType<typeof sourceViewerFixture>> | undefined
  const capacity: VerifiedRouteCapacity = {
    id: "synthetic-browser-rpc-byte-tokens-v1",
    evidenceScope: {
      kind: "synthetic-offline",
      measurement: "legacy-tool-input-pad-1",
      downstream: "unverified",
    },
    provider: "chatgpt-subscription",
    model: "study-model",
    get destination() {
      if (!source) throw new TypeError("Synthetic RPC fixture not initialized")
      const study = source.storage.sources.listStudiesByEdition("edition-fixture")[0]
      const installation = study && source.storage.sources.getInstallation(study.ownerId)
      if (!installation) throw new TypeError("Missing synthetic managed installation")
      const result = subscriptionDestination(
        "chatgpt-subscription",
        installation,
        source.storage.subscriptionLogin.status(installation),
      )
      if (!result) throw new TypeError("Synthetic RPC metadata is not connected")
      return result
    },
    contextTokens: 100000,
    maxOutputTokens: 6000,
    maxRequestBytes: 32000,
    evidence:
      "Test-only UTF-8 byte grammar and authored RPC outputs; NOT real ChatGPT capacity, transport or comprehension proof",
    countInputTokens: (request) =>
      Buffer.byteLength(JSON.stringify([request.prompt, request.schema]), "utf8"),
  }
  try {
    source = await sourceViewerFixture({
      studioAssets: true,
      serverHost: "127.0.0.1",
      providerAvailable: false,
      executeLocalSubscriptions: true,
      bookMapCapacity: capacity,
    })
  } catch (error) {
    await restore()
    throw error
  }
  const fixture = fenceLocalFixture(source)
  const close = fixture.close
  fixture.close = async () => {
    try {
      await close()
    } finally {
      await restore()
    }
  }
  return { ...fixture, control }
}
