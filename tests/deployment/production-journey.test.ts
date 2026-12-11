import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { expect, it } from "vitest"
import { z } from "zod"

const run = promisify(execFile)
it("ordinary local API and worker honestly refuse legacy inference and unverified capacity without grant or fallback", async () => {
  const environment = { ...process.env }
  delete environment["STUDIO_SYNTHETIC_TEST_MODE"]
  delete environment["STUDIO_COMPOSE_TEST_MODE"]
  const { stdout } = await run(
    process.execPath,
    [
      "--disable-warning=ExperimentalWarning",
      "--experimental-transform-types",
      "tests/deployment/production-manual-qa.ts",
    ],
    { env: environment, timeout: 90000 },
  )
  const result = z
    .object({
      mode: z.literal("normal"),
      outcome: z.literal("blocked"),
      intake: z.literal(202),
      library: z.literal(200),
      localSource: z.literal(200),
      normalWorker: z.literal(true),
      legacyDrafts: z
        .array(
          z.object({
            provider: z.enum(["openrouter", "anthropic"]),
            http: z.literal(400),
            error: z.literal("Unsupported model"),
          }),
        )
        .length(2),
      legacySend: z.object({
        http: z.literal(409),
        error: z.literal("route-re-review-required"),
        transmission: z.literal("not-sent"),
        reviewUrl: z.string().min(1),
      }),
      capacitySend: z.object({
        http: z.literal(422),
        error: z.literal("scope-limit"),
        coverage: z.object({
          reason: z.literal("capacity-unknown"),
          transmission: z.literal("not-sent"),
          unsentRanges: z
            .array(z.object({ start: z.literal(0), end: z.number().positive() }))
            .min(1),
        }),
      }),
      grant: z.null(),
      analysis: z.literal("not-started"),
      questionBank: z.null(),
      publication: z.null(),
      artifactBytes: z.object({ html: z.literal(0), pdf: z.literal(0) }),
      providerWireCalls: z.literal(0),
      providerRequestBytes: z.array(z.number()).length(0),
      forbiddenOperations: z.literal(0),
      jobs: z.literal(0),
      attempts: z.literal(0),
      grants: z.literal(0),
      edition: z.literal(1),
    })
    .parse(JSON.parse(stdout.trim()))
  expect(result.legacyDrafts.map((item) => item.provider)).toEqual(["openrouter", "anthropic"])
  expect(result.capacitySend.coverage.unsentRanges.length).toBeGreaterThan(0)
}, 90000)
