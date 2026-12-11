import { docxEntries, epubEntries, zipFixture } from "@reading-studio/ingestion/test-support"
import { expect, it } from "vitest"
import { z } from "zod"
import { managedServerChoice } from "./testing/managed-server-session.ts"
import { preparationDraft as draft } from "./testing/preparation-fixture.ts"

it("queues real analysis after importing DOCX with ordinary blank paragraphs", async () => {
  // Given
  const bytes = zipFixture(
    docxEntries.map((entry) =>
      entry.name === "word/document.xml"
        ? {
            ...entry,
            text: entry.text.replace("</w:p>", "</w:p><w:p/><w:p><w:r><w:t>   </w:t></w:r></w:p>"),
          }
        : entry,
    ),
  )
  const { harness, revision, setupId, send } = await draft(
    bytes,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  )
  // When
  const response = await send()
  // Then
  expect(response.status).toBe(200)
  expect(harness.sourceStorage.sources.getGrant(`grant-${setupId}`)?.kind).toBe("active")
  expect(harness.sourceStorage.sources.getGrant(`grant-${setupId}`)?.categories).toEqual([
    "book-text",
    "derived-study-material",
    "reader-context",
  ])
  expect(harness.sourceStorage.counts()).toMatchObject({ jobs: 1, attempts: 0 })
  const normalization = harness.sourceStorage.sources.getNormalization(revision)
  const blocks =
    normalization?.resources.flatMap((resource) =>
      resource.status === "included" ? resource.blocks : [],
    ) ?? []
  expect(blocks.every((block) => block.text.trim().length > 0)).toBe(true)
  expect(blocks.find((block) => block.text === "Middle list")?.locator).toMatchObject({
    kind: "docx",
    paragraph: 4,
  })
})

it("keeps meaningful EPUB anchors without treating empty locators as analysis windows", async () => {
  // Given
  const bytes = zipFixture(
    epubEntries.map((entry) =>
      entry.name === "book/chapter.xhtml"
        ? { ...entry, text: entry.text.replace("<body>", '<body><a id="retained-anchor"/>') }
        : entry,
    ),
  )
  const { harness, revision, send } = await draft(bytes, "application/epub+zip")
  // When
  const response = await send()
  // Then
  expect(response.status).toBe(200)
  const normalization = harness.sourceStorage.sources.getNormalization(revision)
  expect(
    normalization?.resources.flatMap((resource) =>
      resource.status === "included" ? resource.blocks : [],
    ),
  ).toContainEqual(expect.objectContaining({ text: "", originalFragment: "retained-anchor" }))
  expect(harness.sourceStorage.counts()).toMatchObject({ jobs: 1, attempts: 0 })
})

it.each([1, 2])(
  "refuses an over-budget imported TXT before granting, including retry %s",
  async (tries) => {
    // Given
    const text = "x".repeat(128 * 12_000 + 1)
    const { harness, revision, setupId, headers, send } = await draft(
      Buffer.from(text),
      "text/plain",
    )
    // When
    const responses = []
    for (let attempt = 0; attempt < tries; attempt++) {
      const response = await send()
      responses.push({
        status: response.status,
        body: await response.text(),
        grant: harness.sourceStorage.sources.getGrant(`grant-${setupId}`)?.kind ?? null,
      })
    }
    // Then
    for (const response of responses) {
      expect({ status: response.status, grant: response.grant }).toEqual({
        status: 422,
        grant: null,
      })
      const refusal = z
        .object({
          error: z.literal("scope-limit"),
          coverage: z.object({
            transmission: z.literal("not-sent"),
            reason: z.literal("attempt-budget-limit"),
            requiredWindows: z.number().int(),
            maxWindows: z.literal(128),
            unsentRanges: z.array(
              z.object({
                resourcePath: z.string(),
                blockId: z.string(),
                start: z.number(),
                end: z.number(),
              }),
            ),
          }),
        })
        .parse(JSON.parse(response.body))
      expect(refusal.coverage.requiredWindows).toBe(1)
      expect(
        harness.sourceStorage.sources.getSetup(setupId)?.analysis.processing?.plan,
      ).toBeUndefined()
      expect(
        refusal.coverage.unsentRanges.reduce((sum, range) => sum + range.end - range.start, 0),
      ).toBe(text.length)
    }
    expect(harness.sourceStorage.sources.getGrant(`grant-${setupId}`)).toBeNull()
    expect(harness.sourceStorage.counts()).toMatchObject({
      grants: 0,
      jobs: 0,
      runs: 0,
      attempts: 0,
    })
    const review = await fetch(`${harness.origin}/api/study-setup/${revision}/${setupId}`, {
      headers,
    })
    expect(review.status).toBe(200)
  },
)

it.each(["あ".repeat(12_000), "\\".repeat(12_000)])(
  "plans verification room for Unicode or escaped text without dropping source or resizing after consent",
  async (text) => {
    // Given
    const { harness, setupId, send } = await draft(Buffer.from(text), "text/plain")
    const before = harness.sourceStorage.sources.getSetup(setupId)
    // When
    const response = await send()
    // Then
    expect(response.status).toBe(200)
    expect(harness.sourceStorage.sources.getGrant(`grant-${setupId}`)?.kind).toBe("active")
    expect(harness.sourceStorage.counts().jobs).toBeGreaterThan(1)
    expect(harness.sourceStorage.counts().attempts).toBe(0)
    const setup = harness.sourceStorage.sources.getSetup(setupId)
    expect(setup).toEqual(before)
    expect(setup?.analysis.processing?.preprocessingVersion).toBe("batched-room-5")
    const plan = setup?.analysis.processing?.plan
    if (!plan) throw new TypeError("Missing signed verification-room plan")
    const ranges = plan.flatMap((window) => window.ranges ?? [window])
    expect(ranges[0]?.start).toBe(0)
    expect(ranges.at(-1)?.end).toBe(text.length)
    expect(ranges.reduce((sum, range) => sum + range.end - range.start, 0)).toBe(text.length)
    expect(
      ranges.every(
        (range, index) =>
          index === 0 ||
          (range.start === ranges[index - 1]?.end &&
            range.blockId === ranges[index - 1]?.blockId &&
            range.resourcePath === ranges[index - 1]?.resourcePath),
      ),
    ).toBe(true)
  },
)

it("renders Japanese non-API preparation refusal without granting or queuing", async () => {
  // Given: a real imported source exceeds the analysis window limit.
  const { harness, revision, setupId } = await draft(
    Buffer.from("x".repeat(128 * 12_000 + 1)),
    "text/plain",
  )
  // When: the Japanese form route attempts Send.
  const response = await fetch(`${harness.origin}/sources/${revision}/setup/${setupId}?lang=ja`, {
    method: "POST",
    headers: { origin: harness.origin, "content-type": "application/x-www-form-urlencoded" },
    body: "decision=send",
  })
  // Then: fixed UI follows the requested language; codes and safety remain unchanged.
  expect(response.status).toBe(422)
  const body = await response.text()
  expect(body).toContain('lang="ja"')
  expect(body).toContain("資料の準備を中止しました")
  expect(body).not.toContain("Source preparation stopped")
  expect(body).toContain("<code>attempt-budget-limit</code>")
  expect(body).toContain("最大8件")
  expect(body).toContain(`href="/sources/${revision}/setup?lang=ja"`)
  expect(harness.sourceStorage.sources.getGrant(`grant-${setupId}`)).toBeNull()
  expect(harness.sourceStorage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
})

it("offers no smaller scope after preparation refuses the whole document, and repeats the refusal without side effects", async () => {
  // Given
  const bytes = zipFixture(
    docxEntries.map((entry) =>
      entry.name === "word/document.xml"
        ? {
            ...entry,
            text: entry.text.replace("Early heading", "x".repeat(128 * 12_000 + 1)),
            deflate: true,
          }
        : entry,
    ),
  )
  const { harness, revision, setupId, headers, send } = await draft(
    bytes,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  )
  expect((await send()).status).toBe(422)
  // When: a smaller scope is requested directly
  const smaller = await fetch(`${harness.origin}/api/study-setup/${revision}`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      ...managedServerChoice,
      scope: "partial",
      chapters: ["word/header1.xml"],
    }),
  })
  const repeated = await send()
  // Then: nothing smaller is persisted and the unchanged setup is refused again
  expect(smaller.status).toBe(400)
  expect(repeated.status).toBe(422)
  expect(
    harness.sourceStorage.sources.getLatestSetup(
      harness.sourceStorage.sources.getSetup(setupId)?.studyId,
    )?.id,
  ).toBe(setupId)
  expect(harness.sourceStorage.sources.getGrant(`grant-${setupId}`)).toBeNull()
  expect(harness.sourceStorage.counts()).toMatchObject({
    setups: 1,
    grants: 0,
    jobs: 0,
    runs: 0,
    attempts: 0,
  })
})

it.each([
  [
    "en",
    "with the operator",
    /revise the scope|\b(enlarge|raise|increase) (your |the |a )?(limit|budget)|truncate (the |your )?(text|book)/i,
  ],
  ["ja", "運用者と確認", /資料の範囲を見直|範囲を選|上限を(引き上げ|拡大)|切り詰め(て|ます)送/],
])(
  "gives %s recovery guidance without a removed scope chooser, silent truncation or larger limits",
  async (locale, expected, forbidden) => {
    // Given
    const { harness, revision, setupId } = await draft(
      Buffer.from("x".repeat(128 * 12_000 + 1)),
      "text/plain",
    )
    // When
    const response = await fetch(
      `${harness.origin}/sources/${revision}/setup/${setupId}?lang=${locale}`,
      {
        method: "POST",
        headers: { origin: harness.origin, "content-type": "application/x-www-form-urlencoded" },
        body: "decision=send",
      },
    )
    // Then
    expect(response.status).toBe(422)
    const body = await response.text()
    expect(body.toLowerCase()).toContain(expected.toLowerCase())
    expect(body).not.toMatch(forbidden)
    expect(harness.sourceStorage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
  },
)
