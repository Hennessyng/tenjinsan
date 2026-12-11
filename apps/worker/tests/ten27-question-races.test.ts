import { Question } from "@reading-studio/contracts"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { saveQuestions } from "../src/production-questions.ts"
import { managedQuestionIdentityFixture } from "./managed-question-identity-fixture.ts"

const fixtures: Awaited<ReturnType<typeof managedQuestionIdentityFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
it.each([false, true])(
  "contains an immutable verified-question insert race (conflicting content: %s) without redispatch or overwrite",
  async (conflicting) => {
    const fixture = await managedQuestionIdentityFixture()
    fixtures.push(fixture)
    const { storage, scope, capture, local, worker, dispatch, flow } = fixture
    const current = await scope("current")
    const { job, receipts } = await capture(current)
    expect(storage.interviews.latest(current.setup.studyId)).toBeNull()
    const attempts = storage.execution.listAttempts(job.runId)
    const beforeReceipts = receipts()
    const calls = (await flow.requests()).length
    local(current)
    const append = storage.workflow.appendQuestion.bind(storage.workflow)
    let competing: Question | undefined
    vi.spyOn(storage.workflow, "appendQuestion").mockImplementationOnce((input) => {
      const { record } = z.object({ record: Question }).parse(input)
      competing = conflicting
        ? Question.parse({
            ...record,
            prompt: { en: "Competing retained content", ja: "保持する別の内容" },
          })
        : record
      append({ record: competing, parentRevisionId: null })
      return append(input)
    })
    if (conflicting)
      expect(() => saveQuestions(storage, job)).toThrowError(
        expect.objectContaining({ code: "question-revision-conflict" }),
      )
    else expect(() => saveQuestions(storage, job)).not.toThrow()
    expect((await worker().runNext()).kind).toBe("completed")
    if (!competing) throw new TypeError("Synthetic race did not execute")
    expect(storage.workflow.getQuestion(competing.revisionId)).toEqual(competing)
    expect(storage.interviews.latest(current.setup.studyId)?.steps.length ?? 0).toBe(
      conflicting ? 0 : 2,
    )
    expect(storage.counts().questions).toBe(conflicting ? 1 : 2)
    expect(storage.execution.listAttempts(job.runId)).toEqual(attempts)
    expect(receipts()).toEqual(beforeReceipts)
    expect(storage.execution.getJob(job.id)?.state).toBe("completed")
    expect(calls).toBe(7)
    expect(await flow.requests()).toHaveLength(calls)
    expect(dispatch).not.toHaveBeenCalled()
    expect(flow.network).not.toHaveBeenCalled()
  },
)
