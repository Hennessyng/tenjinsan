import { publicationFixture } from "@reading-studio/server/publication-fixture"
import { attachBrowserManaged, browserManagedOptions } from "./anonymous-managed-setup.ts"

export async function historicalPublicationFixture() {
  return attachBrowserManaged(
    await publicationFixture({
      ...browserManagedOptions,
      providerAvailable: false,
      historicalWholeBook: true,
    }),
  )
}
