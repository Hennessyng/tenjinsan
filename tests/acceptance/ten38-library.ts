import { createApp } from "@reading-studio/server/app"
import type { Storage } from "@reading-studio/storage"
import { extract, render } from "./ten29/corpus-support.ts"
import { persistedSource } from "./ten29/persisted-source.ts"

const origin = "http://127.0.0.1:8787"
export const texts = [
  "The harbor mentions shelter.",
  "Shelter means safe refuge.",
  "Refuge 避難所 防災",
  "避難所とは安全な場所。",
]

export async function library(prose = texts) {
  const parts = prose.map((text, i) => ({ id: String(i), text }))
  const bytes = await render({ id: "harbor", parts }, "epub")
  return persistedSource(bytes, await extract(bytes, "epub"), { draftOnly: true })
}

export function discoveryApp(
  storage: Storage,
  libraryOwnerId = "owner-1",
  assets: Pick<Parameters<typeof createApp>[0], "studioAssets"> = {},
) {
  return createApp({
    ...assets,
    serverHost: "127.0.0.1",
    reviewStorage: storage,
    sources: storage.sources,
    libraryOwnerId,
    security: {
      trustedOrigins: [origin],
      trustProxy: false,
      apiBodyBytes: 8192,
      loginBodyBytes: 4096,
      loginRateLimit: { attempts: 5, windowMs: 60000 },
      uploadBodyBytes: 8192,
    },
  })
}

export function client(storage: Storage, libraryOwnerId = "owner-1") {
  const app = discoveryApp(storage, libraryOwnerId)
  return (body: unknown, setup = "setup-whole") =>
    app.request(`${origin}/api/discovery/${setup}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
}
