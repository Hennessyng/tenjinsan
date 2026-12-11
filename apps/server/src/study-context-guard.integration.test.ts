import { randomUUID } from "node:crypto"
import { openStorage, type Storage } from "@reading-studio/storage"
import { afterEach, expect, it } from "vitest"
import { z } from "zod"
import { managedServerChoice } from "./testing/managed-server-session.ts"
import { sourceViewerFixture } from "./testing/source-viewer-fixture.ts"

const resources: {
  readonly fixture: Awaited<ReturnType<typeof sourceViewerFixture>>
  readonly stores: Storage[]
}[] = []
afterEach(async () => {
  for (const resource of resources.splice(0)) {
    for (const store of resource.stores) store.close()
    await resource.fixture.close()
  }
})
it("arms a distinct same-source fresh study without changing the old setup, guard or total reservations", async () => {
  // Given
  const fixture = await sourceViewerFixture({ managedChatGPT: true })
  const stores: Storage[] = []
  resources.push({ fixture, stores })
  const original = fixture.storage.sources.listStudiesByEdition("edition-fixture")[0]
  if (!original) throw new TypeError("Original study missing")
  const headers = { origin: fixture.origin, "content-type": "application/json" }
  const create = async (query = "") => {
    const response = await fetch(`${fixture.origin}/api/study-setup/revision-fixture${query}`, {
      method: "POST",
      headers,
      body: JSON.stringify(managedServerChoice),
    })
    expect(response.status).toBe(201)
    return z.object({ setupId: z.string() }).parse(await response.json()).setupId
  }
  const oldSetupId = await create()
  const oldTarget = {
    authorizationId: randomUUID(),
    studyId: original.id,
    setupRevisionId: oldSetupId,
    model: managedServerChoice.model,
    sourceHash: "a".repeat(64),
  }
  const oldStore = openStorage({
    databasePath: fixture.databasePath,
    privateDataRoot: fixture.privateDataRoot,
    liveStudyTarget: oldTarget,
  })
  stores.push(oldStore)
  const replacement = fixture.storage.sources.createStudy({
    id: "zz-fresh-guard-study",
    ownerId: original.ownerId,
    editionId: original.editionId,
  })
  // When
  const newSetupId = await create(`?studyId=${replacement.id}&editionId=${replacement.editionId}`)
  const newTarget = {
    ...oldTarget,
    authorizationId: randomUUID(),
    studyId: replacement.id,
    setupRevisionId: newSetupId,
  }
  const newStore = openStorage({
    databasePath: fixture.databasePath,
    privateDataRoot: fixture.privateDataRoot,
    liveStudyTarget: newTarget,
  })
  stores.push(newStore)
  // Then
  expect(newStore.sources.getSetup(newSetupId)?.studyId).toBe(replacement.id)
  expect(oldStore.sources.getLatestSetup(original.id)?.id).toBe(oldSetupId)
  expect(oldStore.liveStudyGuard.used()).toBe(0)
  expect(newStore.liveStudyGuard.used()).toBe(0)
  expect(oldStore.liveStudyGuard.used() + newStore.liveStudyGuard.used()).toBe(0)
  expect(newStore.liveStudyGuard.limit(newSetupId)).toBe(20)
  expect(fixture.storage.counts()).toMatchObject({ setups: 2, grants: 0, jobs: 0, attempts: 0 })
})
