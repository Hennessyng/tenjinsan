import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { contentDigest, OutlineContent } from "@reading-studio/contracts"
import { openStorage } from "@reading-studio/storage"
import { expect, it } from "vitest"
import { z } from "zod"
import { advanceProductionStage } from "../src/production-handoffs.ts"
import { lessonFixture } from "./lesson-fixture.ts"
import { generationFixture, generationWorker } from "./managed-generation-fixture.ts"
import { completedInvocation } from "./managed-workflow-fixture.ts"
import { lessonOutput } from "./managed-workflow-outputs.ts"

it("refuses an outline with thirteen sections before section jobs can be queued", () => {
  const directory = mkdtempSync(join(tmpdir(), "provider-section-count-"))
  const storage = openStorage({
    databasePath: join(directory, "studio.sqlite"),
    privateDataRoot: join(directory, "private"),
  })
  try {
    const fixture = lessonFixture(storage, "gpt-4.1-mini")
    const sections = Array.from({ length: 13 }, (_, index) => ({
      ...fixture.outline.content.sections[0],
      id: `section-${index + 1}`,
    }))
    expect(() => OutlineContent.parse({ ...fixture.outline.content, sections })).toThrow()
    expect(storage.execution.listCompletedLessonJobs()).toEqual([])
  } finally {
    storage.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

it("checkpoints three ordered sections and assembles only after all bounded generation/check calls", async () => {
  // Given
  const { flow, outline } = await generationFixture({ sections: 3 })
  const before = (await flow.requests()).length
  let firstJobId = ""
  // When / Then
  for (const index of outline.content.sections.keys()) {
    const output = lessonOutput(flow, index)
    const job = completedInvocation(await flow.invoke(output))
    if (index === 0) firstJobId = job.id
    expect(job.checkpoint).toBe(contentDigest(JSON.stringify(output)))
    expect(await flow.requests()).toHaveLength(before + index * 2 + 1)
    expect(flow.storage.workflow.getLesson(`lesson-${firstJobId}`)).toBeNull()
    completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
    if (index < outline.content.sections.length - 1)
      expect(flow.storage.workflow.getLesson(`lesson-${firstJobId}`)).toBeNull()
  }
  const lesson = flow.storage.workflow.getLesson(`lesson-${firstJobId}`)
  expect(lesson?.sections).toHaveLength(3)
  expect(lesson?.sections.map((section) => section.id)).toEqual(
    outline.content.sections.map((section) => section.id),
  )
  const requests = (await flow.requests()).slice(before)
  expect(requests).toHaveLength(6)
  expect(requests.every((request) => Buffer.byteLength(JSON.stringify(request)) <= 32000)).toBe(
    true,
  )
  const order = requests.flatMap((request) => {
    const match = /Outline: (\{.*\}) Evidence:/s.exec(request.input[0]?.text ?? "")
    return match
      ? z
          .object({ sections: z.array(z.object({ id: z.string() })) })
          .parse(JSON.parse(match[1] ?? ""))
          .sections.map((section) => section.id)
      : []
  })
  expect(order).toEqual(outline.content.sections.map((section) => section.id))
  expect(flow.network).not.toHaveBeenCalled()
})

it("replays a received section receipt after a crashed worker without redelivery", async () => {
  // Given
  const { flow } = await generationFixture()
  const before = (await flow.requests()).length
  await flow.respond(lessonOutput(flow, 0))
  const now = Date.now()
  // When
  await expect(
    generationWorker(flow, {
      clock: () => new Date(now),
      beforeValidated: () => {
        throw new TypeError("Simulated crash after receipt")
      },
    }).runNext(),
  ).rejects.toThrow("Simulated crash")
  expect(await flow.requests()).toHaveLength(before + 1)
  await flow.reopen()
  const replayed = await generationWorker(flow, { clock: () => new Date(now + 120001) }).runNext()
  if (replayed.kind !== "provider") throw new TypeError("Expected provider result")
  const job = replayed.job
  advanceProductionStage(flow.storage, job, flow.authority())
  // Then
  expect(job.state).toBe("completed")
  expect(flow.storage.execution.listAttempts(job.runId)).toHaveLength(1)
  expect(await flow.requests()).toHaveLength(before + 1)
  expect(flow.storage.workflow.getLesson(`lesson-${job.id}`)).toBeNull()
  completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
  expect(flow.storage.workflow.getLesson(`lesson-${job.id}`)?.sections).toHaveLength(1)
  expect(await flow.requests()).toHaveLength(before + 2)
  expect(flow.network).not.toHaveBeenCalled()
})
