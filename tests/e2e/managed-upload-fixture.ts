import { uploadHarness } from "@reading-studio/server/upload-fixture"
import { attachBrowserManaged, browserManagedOptions } from "./anonymous-managed-setup.ts"

export async function managedUploadFixture(options: {
  readonly syntheticCapacity: boolean
  readonly limits?: ArchiveLimits
}) {
  const harness = await uploadHarness({
    studioAssets: true,
    providerAvailable: false,
    queueAnalysis: true,
    localSubscriptions: true,
    ...(options.syntheticCapacity
      ? { bookMapCapacity: browserManagedOptions.bookMapCapacity }
      : {}),
    ...(options.limits ? { limits: options.limits } : {}),
  })
  return attachBrowserManaged(
    { ...harness, storage: harness.sourceStorage },
    { ownerId: harness.sourceStorage.libraryOwnerId() },
  )
}

import type { ArchiveLimits } from "@reading-studio/ingestion/archive"
