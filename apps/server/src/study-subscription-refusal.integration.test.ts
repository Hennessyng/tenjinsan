import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { subscriptionDestination } from "@reading-studio/contracts"
import type { VerifiedRouteCapacity } from "@reading-studio/providers"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { sourceViewerFixture } from "./testing/source-viewer-fixture.ts"

const resources: {
  readonly directory: string
  readonly fixture: Awaited<ReturnType<typeof sourceViewerFixture>>
}[] = []
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  for (const { fixture, directory } of resources.splice(0)) {
    await fixture.close()
    await rm(directory, { recursive: true, force: true })
  }
})

it.each(["expired", "refresh-rpc-error", "refresh-invalid-models", "missing-executable"] as const)(
  "preserves a safe unsent refusal after %s refresh without changing consent",
  async (scenario) => {
    // Given
    const directory = await mkdtemp(join(tmpdir(), "ten27-refresh-refusal-"))
    const binary = join(directory, "codex-protocol-fixture")
    await writeFile(
      binary,
      `#!/bin/sh\nexec "${process.execPath}" "${resolve("packages/storage/tests/subscription-codex-fixture.cjs")}" "fixture:${scenario}" "$@"\n`,
      { mode: 0o700 },
    )
    vi.stubEnv("STUDIO_SUBSCRIPTION_CODEX_BINARY", binary)
    vi.stubEnv("OPENROUTER_API_KEY", undefined)
    const scheduled = vi.fn()
    let destination: VerifiedRouteCapacity["destination"]
    const capacity: VerifiedRouteCapacity = {
      id: "synthetic-refresh-capacity",
      evidenceScope: {
        kind: "synthetic-offline",
        measurement: "legacy-tool-input-pad-1",
        downstream: "unverified",
      },
      provider: "chatgpt-subscription",
      model: "offered/model",
      get destination() {
        return destination
      },
      contextTokens: 100000,
      maxOutputTokens: 6000,
      maxRequestBytes: 32000,
      evidence: "Synthetic byte-token refresh fixture only",
      countInputTokens: (request) =>
        Buffer.byteLength(JSON.stringify([request.prompt, request.schema]), "utf8"),
    }
    const fixture = await sourceViewerFixture({
      serverHost: "127.0.0.1",
      onSetupSend: scheduled,
      bookMapCapacity: capacity,
    })
    resources.push({ fixture, directory })
    const study = fixture.storage.sources.listStudiesByEdition("edition-fixture")[0]
    if (!study) throw new TypeError("Synthetic study missing")
    const installation = fixture.storage.sources.createInstallation({
      id: "refresh-fixture-installation",
      ownerId: study.ownerId,
    })
    await fixture.storage.subscriptionLogin.connect(installation)
    await fixture.storage.subscriptionLogin.settled(installation)
    destination =
      subscriptionDestination(
        "chatgpt-subscription",
        installation,
        fixture.storage.subscriptionLogin.status(installation),
      ) ?? undefined
    const revision = fixture.storage.subscriptionConnections.revision(
      installation,
      "chatgpt-subscription",
    )
    const wire = globalThis.fetch
    const headers = { origin: fixture.origin, "content-type": "application/json" }
    const created = await wire(`${fixture.origin}/api/study-setup/revision-fixture`, {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "chatgpt-subscription", model: "offered/model" }),
    })
    const { setupId } = z.object({ setupId: z.string() }).parse(await created.json())
    expect(created.status).toBe(201)
    const path = `/api/study-setup/revision-fixture/${setupId}`
    const replies: { readonly status: number; readonly value: unknown }[] = []
    const request = vi.fn(async (input: string, options?: RequestInit) => {
      const url = new URL(input, fixture.origin)
      if (url.origin !== fixture.origin) throw new TypeError("External network forbidden")
      const response = await wire(url, {
        ...options,
        headers: { ...options?.headers, origin: fixture.origin },
      })
      if (url.pathname === path && options?.method === "POST")
        replies.push({ status: response.status, value: await response.clone().json() })
      return response
    })
    vi.stubGlobal("fetch", request)
    if (scenario === "missing-executable")
      vi.stubEnv("STUDIO_SUBSCRIPTION_CODEX_BINARY", "/nonexistent/ten27-official-tool-fixture")
    const before = fixture.storage.counts()
    // When
    const response = await request(`${fixture.origin}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "send" }),
    })
    // Then
    expect(response.status).toBe(409)
    expect(replies).toEqual([
      {
        status: 409,
        value: { error: "subscription-connection-changed", transmission: "not-sent" },
      },
    ])
    expect(fixture.storage.subscriptionLogin.status(installation)).toMatchObject({
      status: "expired",
      catalog: "failed",
      models: [],
      account: null,
    })
    expect(
      fixture.storage.subscriptionConnections.revision(installation, "chatgpt-subscription"),
    ).toBe(revision)
    expect(fixture.storage.counts()).toEqual(before)
    expect(scheduled).not.toHaveBeenCalled()
    expect(request.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1)
  },
)
