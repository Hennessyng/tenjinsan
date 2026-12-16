import { epubEntries, zipFixture } from "@reading-studio/ingestion/test-support"
import { createProductionApplication } from "@reading-studio/server/production-app"
import { expect, it, vi } from "vitest"
import { z } from "zod"
import { loadStudioAssets } from "../../apps/server/src/studio-assets.ts"
import {
  completedInvocation,
  managedWorkflowFixture,
} from "../../apps/worker/tests/managed-workflow-fixture.ts"
import {
  chapterOutput,
  lessonOutput,
  outlineOutput,
  questionOutput,
  synthesisOutput,
} from "../../apps/worker/tests/managed-workflow-outputs.ts"
import { pendingQuestions } from "../../apps/worker/tests/managed-workflow-steps.ts"
import { downloadGenerated } from "./ten46-browser.ts"

const lines = [
  "Water rises",
  "Flood gates close",
  "Coastal exception",
  "Tide tables",
  "Inland channels",
  "Revised limit",
  "Gate checks",
  "Review at dusk",
]
const epub = zipFixture(
  epubEntries.map(({ name, text }) => ({
    name,
    text:
      name === "book/chapter.xhtml"
        ? text.replace(
            /<body>.*<\/body>/u,
            `<body>${lines.map((s) => `<h1>${s}</h1>`).join("")}</body>`,
          )
        : text,
  })),
)

it.each(["complete", "lost-parent", "missing-child"] as const)(
  "joins uploaded evidence through restarted parent jobs: %s",
  async (scenario) => {
    const flow = await managedWorkflowFixture({ epub })
    try {
      const setup = flow.storage.sources.getSetup(flow.setupId)
      const plan = setup?.analysis.processing?.plan
      const reserve = setup?.batchedVerificationReserve
      if (!plan || !reserve) throw new TypeError("Missing immutable reading plan")
      expect(plan.length).toBe(4)
      expect(reserve.maxAnalysisJobs - reserve.maxVerificationJobs - plan.length - 1).toBe(2)
      expect(reserve.plannedAttempts).toBeLessThanOrEqual(64)
      for (const part of plan) {
        const claims = part.ranges.map((citation) => ({
          text: "Check the water level",
          citations: [citation],
        }))
        const summary = { text: "Water and gates", citations: part.ranges }
        const qualifications =
          part === plan[1]
            ? [{ text: "Coastal exception", citations: part.ranges.slice(0, 1) }]
            : []
        completedInvocation(
          await flow.invoke({
            ...chapterOutput(flow),
            claims,
            summary,
            purpose: null,
            qualifications,
          }),
        )
      }
      const maps = flow.analysis().wholeBook?.maps ?? []
      const parents = []
      for (const start of [0, 2]) {
        const branch = maps.slice(start, start + 2)
        const citations = branch.flatMap((m) =>
          m.summary.sources.map(({ resourcePath, blockId, start, end }) => ({
            resourcePath,
            blockId,
            start,
            end,
          })),
        )
        const reply = {
          ...synthesisOutput(flow),
          representedGroupIds: branch.map((m) => m.groupId),
          thesis: [],
          progression: [{ text: "Gate progression", citations }],
        }
        if (start === 2 && scenario !== "complete") {
          const missing = {
            ...reply,
            progression: [{ text: "Partial", citations: citations.slice(0, 1) }],
          }
          const result =
            scenario === "lost-parent"
              ? await flow.invoke({ fixtureTransport: "incomplete" })
              : await flow.invoke(missing, missing)
          expect(result).toMatchObject({
            kind: "provider",
            job: { state: scenario === "lost-parent" ? "paused" : "failed" },
          })
          const turns = (await flow.requests()).length
          await flow.reopen()
          expect(flow.analysis().status).toBe("partial")
          expect(await flow.invoke()).toMatchObject({ kind: "idle" })
          expect(await flow.requests()).toHaveLength(turns)
          expect(flow.storage.interviews.latest(flow.studyId)).toBeNull()
          return
        }
        parents.push(completedInvocation(await flow.invoke(reply)).id)
        await flow.reopen()
        expect(await flow.requests()).toHaveLength(4 + parents.length)
      }
      expect(new Set(parents).size).toBe(2)
      const citations = maps.flatMap((m) =>
        m.summary.sources.map(({ resourcePath, blockId, start, end }) => ({
          resourcePath,
          blockId,
          start,
          end,
        })),
      )
      completedInvocation(
        await flow.invoke({
          ...synthesisOutput(flow),
          progression: [{ text: "Gates change at dusk", citations }],
        }),
      )
      const final = JSON.stringify((await flow.requests()).at(-1))
      for (const id of parents) expect(final.includes(id)).toBe(true)
      const check = async () =>
        completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
      for (
        let i = 0;
        i < reserve.maxVerificationJobs && flow.analysis().status !== "successful";
        i++
      )
        await check()
      expect(flow.analysis().status).toBe("successful")
      completedInvocation(await flow.invoke(questionOutput(flow, pendingQuestions(flow))))
      await check()
      const { storage, studyId, setupId, normalizationId, options } = flow
      expect(storage.interviews.latest(studyId)).not.toBeNull()
      const origin = "http://127.0.0.1:8787"
      const app = createProductionApplication({
        storage,
        privateRoot: options.privateDataRoot,
        capacity: flow.capacity,
        assets: loadStudioAssets("apps/studio/dist"),
        config: {
          databasePath: options.databasePath,
          host: "127.0.0.1",
          port: 8787,
          trustedOrigins: [origin],
          trustProxy: false,
        },
      })
      const post = async (path: string, data: unknown) => {
        const response = await app.request(origin + path, {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify(data),
        })
        expect(response.status, path).toBeLessThan(400)
        return response
      }
      const path = `/api/checked-summaries/${normalizationId}/${setupId}`
      const state = z.object({
        binding: z.string(),
        view: z.object({ question: z.object({ en: z.string(), ja: z.string() }) }).nullable(),
      })
      const opened = state.parse(await (await post(path, { kind: "open" })).json())
      const unsure = state.parse(
        await (
          await post(path, { kind: "save", choice: "unsure", binding: opened.binding })
        ).json(),
      )
      expect(unsure.view).toBeNull()
      const choice = state.parse(
        await (
          await post(path, { kind: "save", choice: "compare", binding: unsure.binding })
        ).json(),
      )
      expect(choice.view?.question.en).toContain("Review at dusk")
      if (!choice.view) throw new TypeError("No reading question")
      const { question } = choice.view
      expect(question.ja).toContain("Water rises")
      const briefPath = `/api/briefs/${studyId}`
      await downloadGenerated(flow, app)
      const brief = storage.briefs.current(studyId)?.draft
      if (!brief) throw new TypeError("Missing brief")
      await post(briefPath, { action: "approve", revisionId: brief.id })
      const outlinePath = `/api/outlines/${studyId}`
      await post(outlinePath, {
        action: "generate",
        briefRevisionId: brief.id,
        expectedRevisionId: "",
      })
      const proposed = outlineOutput(flow, brief.id)
      const sources = proposed.sections[0]?.sources ?? []
      expect(new Set(sources.map((s) => s.originalFragment))).toEqual(new Set(lines))
      expect(sources.length).toBeGreaterThan(lines.length)
      completedInvocation(await flow.invoke(proposed))
      await check()
      const outline = storage.outlines.current(studyId)?.draft
      if (!outline) throw new TypeError("Missing outline")
      expect(outline.content.excludedAreas).toEqual(["Forecasts"])
      await post(outlinePath, { action: "approve", revisionId: outline.id })
      const job = completedInvocation(await flow.invoke(lessonOutput(flow, 0)))
      await check()
      const lesson = storage.workflow.getLesson(`lesson-${job.id}`)
      const prompt = (await flow.requests()).at(-1)?.input[0]?.text
      const payload = prompt?.split("\n").findLast((line) => line.startsWith("[{"))
      const [verification] = z.array(z.unknown()).parse(JSON.parse(payload ?? ""))
      const table = z
        .object({
          citations: z.array(z.object({ span: z.unknown() })),
          interpretations: z.tuple([z.object({ text: z.string() })]),
        })
        .parse(verification)
      const restored: unknown = JSON.parse(table.interpretations[0].text, (_, item: unknown) => {
        const ref = z.strictObject({ citationIndex: z.number().int() }).safeParse(item)
        return ref.success ? table.citations[ref.data.citationIndex]?.span : item
      })
      expect(table.citations).toHaveLength(lines.length)
      expect(restored).toEqual(lessonOutput(flow, 0))
      expect(lesson?.sections[0]?.title).toEqual(question)
      if (!lesson) throw new TypeError("No generated lesson")
      expect(lesson.sections[0]?.attribution).toMatchObject({ sources })
      await downloadGenerated(flow, app, lesson.id)
      expect(flow.network).not.toHaveBeenCalled()
    } finally {
      await flow.close()
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  },
  120000,
)
