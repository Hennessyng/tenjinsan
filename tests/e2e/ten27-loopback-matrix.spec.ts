import { writeFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"
import { epubEntries, zipFixture } from "@reading-studio/ingestion/test-support"
import { z } from "zod"
import { LocalLauncher, makeLocalFixture, removeLocalFixture } from "../deployment/local-fixture.ts"
import {
  type MatrixProvider,
  matrixModel,
  matrixSend,
  matrixSetupId,
} from "../deployment/matrix-inference-boundary.ts"
import { runProviderFailureCase } from "../deployment/matrix-provider-failures.ts"
import { readMatrixSnapshot } from "../deployment/matrix-snapshot.ts"
import { startProductionWire } from "../deployment/production-wire.ts"

for (const fault of ["malformed-output", "invalid-citation"] as const) {
  test(`normal anonymous local matrix preserves ${fault} attempt and publication fences`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(90000)
    // Given
    const fixture = await makeLocalFixture(false)
    const wire = await startProductionWire()
    const environment: NodeJS.ProcessEnv = {
      ...fixture.environment,
      OPENROUTER_API_KEY: "wire-only-test-credential",
      ANTHROPIC_API_KEY: "",
      STUDIO_PROVIDER_BASE_URL: wire.baseURL,
    }
    delete environment["STUDIO_SYNTHETIC_TEST_MODE"]
    const launcher = new LocalLauncher(environment)
    try {
      const ready = await launcher.ready()
      const origin = ready.apiUrl
      const paths = z
        .object({ DATABASE_PATH: z.string(), PRIVATE_DATA_ROOT: z.string() })
        .parse(environment)
      const external: string[] = []
      await page.route("**/*", (route) => {
        if (new URL(route.request().url()).origin === origin) return route.continue()
        external.push(new URL(route.request().url()).hostname)
        return route.abort()
      })
      const upload = await page.request.post(`${origin}/api/imports/upload`, {
        data: zipFixture(epubEntries),
        headers: { origin, "content-type": "application/epub+zip" },
      })
      expect(upload.status()).toBe(202)
      const revision = z
        .object({ normalizationRevisionId: z.string() })
        .parse(await upload.json()).normalizationRevisionId
      const createSetup = async (provider: MatrixProvider) => {
        const draft = await page.request.post(`${origin}/api/study-setup/${revision}`, {
          data: {
            provider,
            model: matrixModel(provider),
          },
          headers: { origin },
        })
        const setupId = await matrixSetupId(draft)
        const setup = readMatrixSnapshot(
          paths.DATABASE_PATH,
          paths.PRIVATE_DATA_ROOT,
          setupId,
        ).setup
        if (!setup) throw new TypeError("Synthetic setup missing")
        const selection = await page.request.post(`${origin}/api/library-selection`, {
          data: { studyId: setup.studyId },
          headers: { origin },
        })
        expect(selection.status()).toBe(200)
        expect(wire.metrics).toHaveLength(0)
        const send = await page.request.post(`${origin}/api/study-setup/${revision}/${setupId}`, {
          data: { decision: "send" },
          headers: { origin },
        })
        await matrixSend(send, setupId)
        return setupId
      }
      // When
      const receipt = await runProviderFailureCase(
        {
          origin,
          page,
          fault: async (value) => wire.setFault(value),
          wireCount: async () => wire.metrics.length,
          snapshot: async (setupId) =>
            readMatrixSnapshot(paths.DATABASE_PATH, paths.PRIVATE_DATA_ROOT, setupId),
        },
        createSetup,
        fault,
      )
      // Then
      if (receipt.job === "blocked") {
        expect(receipt.blocked).toBe("Unsupported model")
        expect(receipt.attempts).toEqual([])
        expect(receipt.lineage.counts).toMatchObject({
          grants: 0,
          jobs: 0,
          attempts: 0,
          publications: 0,
        })
        expect(wire.metrics).toHaveLength(0)
      } else {
        expect(receipt.attempts).toEqual(["response-received", "response-received"])
        expect(receipt.lineage.setup?.jobs.find((job) => job.state === "failed")).toMatchObject({
          stage: fault === "invalid-citation" ? "questions" : "analysis",
          failureCode: "malformed-output",
        })
        expect(receipt.lineage.setup?.lessonId).toBeNull()
        expect(receipt.lineage.setup?.publicationId).toBeNull()
        await page.goto(`${origin}/jobs`)
        await expect(page.getByText("malformed-output").first()).toBeVisible()
      }
      expect(external).toEqual([])
      const receiptPath = testInfo.outputPath("matrix-receipt.json")
      await writeFile(receiptPath, JSON.stringify(receipt, null, 2))
      await testInfo.attach(`${fault}-matrix-receipt`, {
        path: receiptPath,
        contentType: "application/json",
      })
      console.info(
        JSON.stringify({
          event: "ten27-local-matrix",
          fault,
          stage:
            receipt.job === "blocked"
              ? "not-run"
              : fault === "invalid-citation"
                ? "questions"
                : "analysis",
          attempts: receipt.attempts,
          wireRequests: wire.metrics.length,
          publication: receipt.lineage.setup?.publicationId,
        }),
      )
    } finally {
      if (launcher.child.exitCode === null && launcher.child.signalCode === null)
        launcher.forceStop()
      await launcher.waitForExit()
      await wire.close()
      await removeLocalFixture(fixture)
    }
  })
}
