import { expect, it } from "vitest"
import { generationFixture } from "./managed-generation-fixture.ts"
import { completedInvocation } from "./managed-workflow-fixture.ts"
import { lessonOutput } from "./managed-workflow-outputs.ts"

it("rejects a later section reusing a completed section's scene ID before completion", async () => {
  // Given
  const { flow } = await generationFixture({ sections: 2 })
  const before = (await flow.requests()).length
  const firstOutput = lessonOutput(flow, 0)
  const first = completedInvocation(await flow.invoke(firstOutput))
  completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
  const next = lessonOutput(flow, 1)
  const sceneId = firstOutput.sections[0]?.scenes[0]?.id
  if (!sceneId) throw new TypeError("Missing first scene")
  const repeated = {
    ...next,
    sections: next.sections.map((section) => ({
      ...section,
      scenes: section.scenes.map((scene) => ({ ...scene, id: sceneId })),
      sceneNotes: section.sceneNotes.map((note) => ({ ...note, id: sceneId })),
    })),
  }
  // When
  const second = await flow.invoke(repeated, repeated)
  // Then
  expect(second).toMatchObject({
    kind: "provider",
    job: { state: "failed", error: { code: "malformed-output" } },
  })
  if (second.kind !== "provider") throw new TypeError("Missing rejected section")
  expect(flow.storage.execution.listAttempts(second.job.runId)).toHaveLength(2)
  expect(flow.storage.workflow.getLesson(`lesson-${first.id}`)).toBeNull()
  expect(await flow.requests()).toHaveLength(before + 4)
  expect(flow.network).not.toHaveBeenCalled()
})
