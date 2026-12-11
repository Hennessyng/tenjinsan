import { expect } from "@playwright/test"
import { LocalSubscriptionSession } from "@reading-studio/contracts"
import { sourceViewerFixture } from "@reading-studio/server/source-viewer-fixture"
import { attachBrowserManaged } from "./anonymous-managed-setup.ts"

export async function browserConnectionFixture(deployment: "local" | "hosted") {
  const fixture = attachBrowserManaged(
    await sourceViewerFixture({
      studioAssets: true,
      serverHost: deployment === "local" ? "127.0.0.1" : "0.0.0.0",
      providerAvailable: false,
      bookMapCapacity: null,
    }),
  )
  const connected = fixture.storage.subscriptionLogin.status("browser-managed-installation")
  const disconnected = LocalSubscriptionSession.parse({
    ...connected,
    status: "disconnected",
    generation: null,
    catalog: "not-checked",
    account: null,
    models: [],
  })
  const calls = { connect: 0, refresh: 0, disconnect: 0, inference: 0, legacy: 0 }
  let state = disconnected
  fixture.setAvailable(false)
  fixture.storage.subscriptionLogin.status = () => state
  fixture.storage.subscriptionLogin.connect = async () => {
    calls.connect++
    fixture.setAvailable(true)
    state = connected
    return state
  }
  fixture.storage.subscriptionLogin.refresh = async () => {
    calls.refresh++
    return state
  }
  fixture.storage.subscriptionLogin.disconnect = async () => {
    calls.disconnect++
    fixture.setAvailable(false)
    state = disconnected
    return state
  }
  fixture.storage.subscriptionLogin.withSession = async () => {
    calls.inference++
    throw new TypeError("UI metadata fixture cannot infer")
  }
  fixture.storage.grokSubscriptionLogin.connect = async () => {
    calls.legacy++
    throw new TypeError("Legacy provider connection forbidden")
  }
  const close = fixture.close
  fixture.close = async () => {
    try {
      await close()
    } finally {
      expect(calls.inference).toBe(0)
      expect(calls.legacy).toBe(0)
    }
  }
  return { ...fixture, calls }
}
