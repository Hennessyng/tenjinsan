import { PublicationProjection } from "@reading-studio/contracts"
import { Window } from "happy-dom"
import { expect, it } from "vitest"
import { exportHtml } from "../html/index.ts"
import { exportPrint } from "../print/index.ts"
import { printReadiness } from "../print/readiness.ts"
import { approved } from "./fixture.ts"
import { visualLesson } from "./visual-fixture.ts"

it("binds the five forms to section evidence and rejects changed direction", async () => {
  const projection = visualLesson()
  expect(PublicationProjection.safeParse(projection).success).toBe(true)
  const revision = approved(projection)
  const text = await exportHtml(revision)
  expect(text.match(/data-evidence-edge=/gu)).toHaveLength(5)
  const section = projection.sections[0]
  if (!section) throw new TypeError("Missing section")
  const scenes = section.scenes.map((scene) => ({
    ...scene,
    links: scene.links.map((link) => ({ ...link, from: link.to, to: link.from })),
  }))
  await expect(
    exportHtml({ ...revision, projection: { ...projection, sections: [{ ...section, scenes }] } }),
  ).rejects.toThrow()
  expect(
    PublicationProjection.safeParse({ ...projection, sections: [{ ...section, sourceNotes: [] }] })
      .success,
  ).toBe(false)
})

it("rejects lost relation text in print even with all teaching states intact", async () => {
  const revision = approved(visualLesson())
  const window = new Window({ settings: { disableJavaScriptEvaluation: true } })
  try {
    window.document.write(await exportPrint(revision))
    expect(printReadiness(revision, window.document).ready).toBe(true)
    window.document.querySelector("[data-evidence-edge]")?.remove()
    expect(printReadiness(revision, window.document).ready).toBe(false)
  } finally {
    await window.happyDOM.close()
  }
})
