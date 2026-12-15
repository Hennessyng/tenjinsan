import { epubEntries, zipFixture } from "@reading-studio/ingestion/test-support"
import { legacyLocalReservationBytes } from "@reading-studio/providers"
import { openStorage } from "@reading-studio/storage"
import { expect, it, vi } from "vitest"
import {
  completedInvocation,
  managedWorkflowFixture,
} from "../../apps/worker/tests/managed-workflow-fixture.ts"
import { chapterOutput, synthesisOutput } from "../../apps/worker/tests/managed-workflow-outputs.ts"
import { crashCheck } from "./ten34-crash.ts"
import { denseReader } from "./ten34-reader.ts"

const paragraphs = Array.from({ length: 80 }, (_, i) => `Gauge ${i + 1}: ${i + 10} mm.`)
const body = `<h1>First</h1>${paragraphs.map((p) => `<p>${p}</p>`).join("")}<h1>Last</h1>`
const epub = zipFixture(
  epubEntries.map(({ name, text }) => ({
    name,
    text:
      name === "book/chapter.xhtml"
        ? text.replace(/<body>.*<\/body>/u, `<body>${body}</body>`)
        : text,
  })),
)

it.each(["complete", "omit", "repair", "overflow", "material", "unknown"])(
  "runs dense grouped verification: %s",
  async (scenario) => {
    const flow = await managedWorkflowFixture({ epub })
    try {
      const setup = flow.storage.sources.getSetup(flow.setupId)
      const plan = setup?.analysis.processing?.plan
      const reserve = setup?.batchedVerificationReserve
      if (!plan || !reserve?.parentJobs) throw new Error("Missing grouped reserve")
      const ranges = plan.flatMap((p) => p.ranges)
      expect(new Set(ranges.map((r) => r.blockId)).size).toBe(82)
      const outputs: number[] = []
      const measured: number[] = []
      const count = flow.capacity.countInputTokens
      const observe = () =>
        vi.spyOn(flow.capacity, "countInputTokens").mockImplementation((request) => {
          measured.push(legacyLocalReservationBytes("chatgpt-subscription", request))
          return count(request)
        })
      for (const [i, part] of plan.entries()) {
        const citations = part.ranges
        const reply = {
          ...chapterOutput(flow),
          purpose: null,
          claims: [
            {
              text: `Gauge group ${i}${scenario === "repair" ? " gauge".repeat(70) : ""}`,
              citations: citations.slice(0, 1),
            },
          ],
          qualifications:
            scenario === "overflow"
              ? [{ text: "Gauge limit", citations: citations.slice(1, 8) }]
              : scenario === "complete" && i === 2
                ? [{ text: "Last reading only", citations: citations.slice(-1) }]
                : [],
          summary: { text: `Readings ${i}`, citations },
        }
        outputs.push(Buffer.byteLength(JSON.stringify(reply)))
        if (i === 1 && scenario === "omit") {
          const missing = {
            ...reply,
            summary: { ...reply.summary, citations: citations.filter((_, j) => j !== 7) },
          }
          const result = await flow.invoke(missing, missing)
          expect(result).toMatchObject({
            kind: "provider",
            job: { state: "failed", error: { code: "malformed-output" } },
          })
          await flow.reopen()
          expect(await flow.invoke()).toMatchObject({ kind: "idle" })
          expect(await flow.requests()).toHaveLength(3)
          expect(flow.analysis().status).toBe("partial")
          return
        }
        completedInvocation(await flow.invoke(reply))
        if (i === 0) await flow.reopen()
      }
      expect(Math.max(...outputs)).toBeLessThanOrEqual(setup.analysis.settings.maxOutputTokens)
      const maps = flow.analysis().wholeBook?.maps ?? []
      expect(maps.flatMap((m) => m.summary.sources.map((s) => s.originalFragment))).toEqual([
        "First",
        ...paragraphs,
        "Last",
      ])
      for (let i = 0; i <= reserve.parentJobs; i++) {
        const final = i === reserve.parentJobs
        const selected = final ? plan : plan.slice(i * 2, i * 2 + 2)
        const reply = {
          ...synthesisOutput(flow),
          thesis: [],
          representedGroupIds: [...new Set(selected.map((p) => p.groupId))],
          progression: selected.map((p, j) => ({
            text: `Gauge sequence ${j}`,
            citations: p.ranges.slice(0, 2),
          })),
        }
        if (i === 0 && (scenario === "repair" || scenario === "overflow")) {
          const malformed = {
            ...reply,
            progression: Array.from({ length: 8 }, () => ({ text: "", citations: [] })),
          }
          const meter = observe()
          const result = await flow.invoke(malformed, reply)
          meter.mockRestore()
          const turns = await flow.requests()
          console.info(
            scenario,
            outputs,
            turns.map((t) => Buffer.byteLength(JSON.stringify(t))),
            measured,
          )
          expect(result).toMatchObject({
            kind: "provider",
            job: { state: "failed", error: { code: "capacity-limit" } },
          })
          const expected = plan.length + (scenario === "repair" ? 1 : 0)
          expect(turns).toHaveLength(expected)
          expect(measured.at(-1)).toBeGreaterThan(flow.capacity.maxRequestBytes)
          if (scenario === "repair")
            expect(measured.at(-2)).toBeLessThanOrEqual(flow.capacity.maxRequestBytes)
          expect(flow.storage.counts().attempts).toBe(expected)
          await flow.reopen()
          expect(await flow.invoke()).toMatchObject({ kind: "idle" })
          expect(await flow.requests()).toHaveLength(expected)
          expect(flow.analysis().status).toBe("partial")
          return
        }
        const result = await flow.invoke(reply)
        expect(result, `synthesis ${i}`).toMatchObject({
          kind: "provider",
          job: { state: "completed" },
        })
        if (i === reserve.parentJobs - 1) await flow.reopen()
      }
      const before = plan.length + reserve.parentJobs + 1
      expect(await flow.requests()).toHaveLength(before)
      const targets = flow.analysis().wholeBook?.batched?.manifest?.targets
      if (!targets) throw new Error("Missing dense verification manifest")
      const omissions = targets.filter((t) => t.kind === "map-omission")
      expect(omissions.flatMap((t) => t.originals.map((s) => s.blockId))).toEqual(
        ranges.map((r) => r.blockId),
      )
      const middle = omissions[1]
      if (!middle) throw new Error("Missing middle coverage check")
      const skipped = middle.originals[7]
      if (!skipped) throw new Error("Missing middle range")
      const { resourcePath, blockId, start, end } = skipped
      for (
        let i = 0;
        i < reserve.maxVerificationJobs && flow.analysis().status !== "successful";
        i++
      ) {
        const target = targets[i]
        if (scenario === "complete" && i === 1) {
          await crashCheck(flow)
          i++
          continue
        }
        const omission = scenario === "material" && target?.id === middle.id
        const reply = omission
          ? {
              decisions: middle.findingIds.map((id) => ({
                id,
                verdict: "supported",
                explanation: "Synthetic support",
              })),
              mapCoverage: {
                verdict: "material-omission",
                explanation: "Missing gauge reading",
                sources: [{ resourcePath, blockId, start, end }],
              },
            }
          : { fixtureAction: "supported" }
        if (omission || (scenario === "unknown" && i === 1)) {
          const peer = openStorage({ ...flow.options, runtimeRole: "worker" })
          try {
            await flow.respond(omission ? reply : { fixtureTransport: "incomplete" }, {
              fixtureAction: "supported",
            })
            const other = flow.worker(peer)
            const [owner, rival] = await Promise.all([flow.worker().runNext(), other.runNext()])
            expect(rival.kind).toBe("idle")
            expect(owner).toMatchObject({
              kind: "provider",
              job: omission
                ? { state: "completed" }
                : { state: "paused", reason: "outcome_unknown" },
            })
            expect((await other.runNext()).kind).toBe("idle")
            expect(await flow.requests()).toHaveLength(before + i + 1)
          } finally {
            peer.close()
          }
          if (!omission) {
            await flow.reopen()
            expect((await flow.invoke()).kind).toBe("idle")
            expect(
              flow.storage.execution
                .listSetupJobs(flow.setupId)
                .filter((j) => j.state === "paused"),
            ).toHaveLength(1)
            expect(await flow.requests()).toHaveLength(before + i + 1)
            return
          }
          await flow.reopen()
          expect(flow.analysis().status).toBe("partial")
          expect(
            flow
              .analysis()
              .wholeBook?.batched?.receipts.some(
                (r) => r.output.mapCoverage?.verdict === "material-omission",
              ),
          ).toBe(true)
          expect(flow.storage.interviews.latest(flow.studyId)).toBeNull()
          expect(await flow.invoke()).toMatchObject({ kind: "idle" })
          expect(await flow.requests()).toHaveLength(before + i + 1)
          return
        }
        completedInvocation(await flow.invoke(reply))
        if (i === 0) await flow.reopen()
      }
      const turns = await flow.requests()
      const sizes = turns.map((t) => Buffer.byteLength(JSON.stringify(t)))
      console.info("Dense scripted turns", { outputs, sizes })
      expect(flow.analysis().status).toBe("successful")
      expect(turns).toHaveLength(before + targets.length)
      expect(flow.analysis().wholeBook?.batched?.receipts.map((r) => r.targetId)).toEqual(
        targets.map((t) => t.id),
      )
      expect(turns.length).toBeLessThanOrEqual(reserve.maxAnalysisJobs)
      expect(Math.max(...sizes)).toBeLessThanOrEqual(32000)
      await flow.reopen()
      expect(flow.analysis().status).toBe("successful")
      expect(await flow.requests()).toHaveLength(turns.length)
      await denseReader(flow)
    } finally {
      await flow.close()
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  },
  120000,
)
