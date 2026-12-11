import { describe, expect, it } from "vitest"
import { managedServerChoice } from "./testing/managed-server-session.ts"
import { Created, edition, normalization, open } from "./testing/whole-book-setup-fixture.ts"

describe("normal creation", () => {
  it("creates one whole-book setup from an explicit listed model, including supplementary text", async () => {
    // Given
    const { fixture, create } = await open()
    fixture.storage.sources.persistDocument({
      edition,
      normalization: normalization("revision-supplement", [
        {
          path: "chapter.xhtml",
          role: "main-chapter",
          status: "included",
          blocks: [
            { id: "c1", text: "Main one" },
            { id: "c2", text: "Main two" },
          ],
        },
        {
          path: "notes.xhtml",
          role: "supplementary",
          status: "included",
          blocks: [{ id: "n1", text: "Supplementary note" }],
        },
        { path: "plate.xhtml", role: "supplementary", status: "excluded", reason: "unsupported" },
      ]),
    })
    // When
    const response = await create("revision-supplement", managedServerChoice)
    // Then
    expect(response.status).toBe(201)
    const id = Created.parse(await response.json()).setupId
    expect(fixture.storage.sources.getSetup(id)?.analysis.scope).toEqual({
      kind: "whole-document",
      selected: [
        { resourcePath: "chapter.xhtml", blockIds: ["c1", "c2"] },
        { resourcePath: "notes.xhtml", blockIds: ["n1"] },
      ],
      exclusions: [],
    })
    expect(fixture.storage.counts()).toMatchObject({
      setups: 1,
      grants: 0,
      runs: 0,
      jobs: 0,
      attempts: 0,
    })
  })

  it.each([
    [
      "JSON partial subset",
      { ...managedServerChoice, scope: "partial", chapters: ["chapter-one.xhtml"] },
    ],
    ["JSON main-only", { ...managedServerChoice, scope: "all-main-chapters" }],
    ["JSON chapters without scope", { ...managedServerChoice, chapters: ["chapter-two.xhtml"] }],
    [
      "JSON whole with subset",
      { ...managedServerChoice, scope: "whole-document", chapters: ["chapter-two.xhtml"] },
    ],
    ["JSON unknown scope", { ...managedServerChoice, scope: "everything-but-appendix" }],
  ])("refuses a %s request without persisting any setup", async (_name, body) => {
    // Given
    const { fixture, create } = await open()
    // When
    const response = await create("revision-fixture", body)
    // Then
    expect(response.status).toBe(400)
    expect(fixture.storage.counts()).toMatchObject({ setups: 0, grants: 0, jobs: 0, attempts: 0 })
  })

  it("refuses a native form subset request without persisting any setup", async () => {
    // Given
    const { fixture } = await open()
    // When
    const response = await fetch(`${fixture.origin}/sources/revision-fixture/setup`, {
      method: "POST",
      headers: { origin: fixture.origin, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        ...managedServerChoice,
        scope: "partial",
        chapters: "chapter-one.xhtml",
      }),
      redirect: "manual",
    })
    // Then
    expect(response.status).toBe(400)
    expect(fixture.storage.counts().setups).toBe(0)
  })

  it("creates a whole-book setup from a native form that carries no scope", async () => {
    // Given
    const { fixture } = await open()
    // When
    const response = await fetch(`${fixture.origin}/sources/revision-fixture/setup`, {
      method: "POST",
      headers: { origin: fixture.origin, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(managedServerChoice),
      redirect: "manual",
    })
    // Then
    expect(response.status).toBe(303)
    const setupId = new URL(response.headers.get("location") ?? "", fixture.origin).pathname
      .split("/")
      .at(-1)
    expect(fixture.storage.sources.getSetup(setupId)?.analysis.scope).toMatchObject({
      kind: "whole-document",
      selected: [
        { resourcePath: "chapter-one.xhtml", blockIds: ["opening", "passage", "unsafe"] },
        { resourcePath: "chapter-two.xhtml", blockIds: ["second"] },
      ],
      exclusions: [],
    })
  })
})

describe("extraction coverage", () => {
  it("lets a nonempty extraction with omissions proceed to Send without an extra acknowledgement", async () => {
    // Given
    const { fixture, create, decide } = await open()
    const id = Created.parse(
      await (await create("revision-fixture", managedServerChoice)).json(),
    ).setupId
    // When
    const review = await fetch(`${fixture.origin}/api/study-setup/revision-fixture/${id}`)
    const sent = await decide("revision-fixture", id, { decision: "send" })
    // Then
    expect(await review.json()).toMatchObject({
      normalization: {
        coverage: "partial",
        resources: expect.arrayContaining([
          expect.objectContaining({ path: "appendix.xhtml", status: "excluded" }),
        ]),
      },
    })
    expect(sent.status).toBe(200)
    expect(fixture.storage.sources.getGrant(`grant-${id}`)?.kind).toBe("active")
  })

  it.each([
    [
      "only textless anchors",
      [
        {
          path: "anchors.xhtml",
          role: "main-chapter",
          status: "included",
          blocks: [{ id: "anchor", text: "", originalFragment: "anchor" }],
        },
      ],
    ],
    [
      "only omitted resources",
      [{ path: "scan.xhtml", role: "main-chapter", status: "excluded", reason: "textless" }],
    ],
  ])("cannot create a study from an empty extraction with %s", async (_name, resources) => {
    // Given
    const { fixture, create } = await open()
    fixture.storage.sources.persistDocument({
      edition,
      normalization: normalization("revision-empty", resources),
    })
    // When
    const response = await create("revision-empty", managedServerChoice)
    // Then
    expect(response.status).toBe(422)
    expect(fixture.storage.counts()).toMatchObject({ setups: 0, grants: 0, jobs: 0, attempts: 0 })
  })
})
