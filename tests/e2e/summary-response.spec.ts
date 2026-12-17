import { spawnSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { writeFileSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { expect, test } from "@playwright/test"
import { AppSummaryOutput } from "@reading-studio/contracts"
import { z } from "zod"
import { adapt, assertionDigest, examples, fingerprint } from "./summary-adapter.ts"
import { Code, Evidence, phases, scenarios } from "./summary-comparison.ts"
import {
  expectProcessSourceCoverage,
  importProcessBook,
  reviewProcessSummary,
  SavedProcessSummary,
  sendProcessSummary,
} from "./summary-process-actions.ts"
import { processSummary, summaryEpub } from "./summary-process-documents.ts"
import { summaryProcessFixture } from "./summary-process-fixture.ts"

const phase = z.enum(phases).default("after").parse(process.env["SUMMARY_PHASE"])
for (const scenario of scenarios) {
  test(`EPUB response: ${scenario}`, async ({ page }) => {
    const fixture = await summaryProcessFixture()
    const run = randomUUID()
    const start = performance.now()
    const observations: {
      readonly code: z.infer<typeof Code>
      readonly ms: number
    }[] = []
    function mark(code: z.infer<typeof Code>) {
      observations.push({ code: Code.parse(code), ms: Math.round(performance.now() - start) })
      if (process.env["SUMMARY_PHASE"])
        writeFileSync(`${phase}-${scenario}.stage`, code, { mode: 0o600 })
    }
    page.on("dialog", async (dialog) => {
      expect(["confirm", "beforeunload"]).toContain(dialog.type())
      await dialog.accept()
    })
    page.on("request", (request) => {
      expect(new URL(request.url()).origin).toBe(fixture.origin)
    })
    try {
      const assertions = assertionDigest()
      const source = examples()[scenario]
      await writeFile(join(fixture.root, "responses.json"), JSON.stringify([adapt(source, phase)]))
      const input = await importProcessBook(page, fixture, { format: "epub", body: summaryEpub })
      expect(input.response.status()).toBe(202)
      const upload = summaryEpub
      expect(z.object({ sha256: z.string() }).parse(input.body).sha256).toBe(
        createHash("sha256").update(upload).digest("hex"),
      )
      mark("import")
      const { normalizationRevisionId: id } = z
        .object({ normalizationRevisionId: z.string() })
        .parse(input.body)
      const reviewed = await reviewProcessSummary(page, id)
      expect(reviewed.response.status()).toBe(201)
      const setup = z
        .object({
          setupId: z.string(),
          normalization: z.object({ id: z.literal(id), coverage: z.literal("partial") }),
        })
        .parse(reviewed.body)
      expect(fixture.counts()).toMatchObject({ attempts: 0, grants: 0, jobs: 0 })
      expect((await fixture.requests()).length).toBe(0)

      mark("review")
      const view = await sendProcessSummary(page, fixture, { ...setup, sent: () => mark("send") })
      expect(view.setupId).toBe(setup.setupId)
      expect(view.normalization.id).toBe(id)
      expect(view.attempts).toBe(1)
      expect(view.usageReported).toBe(true)
      const wire = await fixture.requests()
      expectProcessSourceCoverage(wire, [view])
      expect(JSON.stringify(wire).includes("SENTINEL")).toBe(false)
      const activity = await fixture.activity()
      expect(activity.some((event) => event.method.startsWith("forbidden"))).toBe(false)
      const dispatch = activity.filter((event) => event.method === "dispatch-session").length
      expect(dispatch).toBe(1)
      mark("dispatch")
      const receipt = fixture.receipt(setup.setupId)
      const valid = AppSummaryOutput.safeParse(receipt.value).success
      const negative = !valid
      mark(valid ? "response-valid" : "response-invalid")
      expect(view.failure).toBe(negative ? "malformed-output" : null)
      expect(view.job?.state).toBe(negative ? "failed" : "completed")
      const shape = isDeepStrictEqual(receipt.value, {})
        ? "empty-object"
        : isDeepStrictEqual(receipt.value, examples().regression)
          ? "scope-v1"
          : "epub-v1"
      const observed = {
        "empty-object": examples().malformed,
        "scope-v1": examples().regression,
        "epub-v1": examples().healthy,
      }[shape]
      expect(isDeepStrictEqual(receipt.value, observed)).toBe(true)
      const counts = fixture.counts()
      expect(counts).toMatchObject({ attempts: 1, jobs: 1, grants: 1 })
      async function checkReader() {
        if (negative) {
          expect(view.output).toBeNull()
          const alert = page.getByRole("alert")
          await expect(alert).toContainText(
            "The provider returned an invalid summary. Nothing was accepted",
          )
          await expect(alert).toContainText("malformed-output")
          await expect(page.locator("#summary-content")).toHaveCount(0)
        } else {
          const expected = processSummary("EPUB")
          expect(view.output).toEqual(expected)
          await expect(page.getByText(expected.summary, { exact: true })).toBeVisible()
          await expect(page.getByRole("alert")).toHaveCount(0)
        }
      }
      await checkReader()
      mark(view.failure === null ? "read" : "reader-error")
      await fixture.restartDisconnected()
      expect(fixture.generations).toHaveLength(2)
      expect(fixture.generations[1]?.api).not.toBe(fixture.generations[0]?.api)
      expect(fixture.generations[1]?.worker).not.toBe(fixture.generations[0]?.worker)
      mark("restart")
      const endpoint = `/sources/${id}/summary/${setup.setupId}`
      await page.goto(`${fixture.origin}${endpoint}?lang=en`)
      await checkReader()
      const restored = await page.request.get(
        `${fixture.origin}/api/summaries/${id}/${setup.setupId}`,
      )
      expect(SavedProcessSummary.parse(await restored.json())).toEqual(view)
      expect(fixture.counts()).toEqual(counts)
      expect(await fixture.activity()).toEqual(activity)
      expect((await fixture.requests()).length).toBe(1)
      expect(isDeepStrictEqual(fixture.receipt(setup.setupId), receipt)).toBe(true)
      mark("offline")
      const replay = spawnSync(
        process.execPath,
        ["--experimental-transform-types", join(import.meta.dirname, "summary-replay.ts"), shape],
        { env: {}, encoding: "utf8", timeout: 10000 },
      )
      expect(replay.status).toBe(0)
      mark(z.enum(["replay-invalid", "replay-valid"]).parse(replay.stdout))
      const events = observations.map((event) => event.code)
      expect(events).toEqual([
        "import",
        "review",
        "send",
        "dispatch",
        negative ? "response-invalid" : "response-valid",
        negative ? "reader-error" : "read",
        "restart",
        "offline",
        negative ? "replay-invalid" : "replay-valid",
      ])
      if (process.env["SUMMARY_PHASE"]) {
        const row = Evidence.parse({
          phase,
          scenario,
          run,
          input: fingerprint(upload, source),
          assertions,
          dispatch,
          attempts: view.attempts,
          shape,
          events: observations,
        })
        await writeFile(`${phase}-${scenario}.json`, JSON.stringify(row), {
          flag: "wx",
          mode: 0o600,
        })
      } else expect(valid).toBe(scenario !== "malformed")
    } finally {
      await fixture.close()
    }
  })
}
