import { expect, it } from "vitest"
import { inspectAnswerableClass } from "./ten41-retrieval.ts"

const passages = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
const key = { relevant: new Set(passages), required: new Set([9, 10]) }
const keys = new Map([["long", key]])

it("separates achievable first-page coverage from ordinary recall and late evidence", () => {
  const results = new Map([["long", passages.slice(0, 9)]])

  const report = inspectAnswerableClass(keys, results)

  expect(report).toEqual([
    { query: "long", coverage5: 1, recall5: 0.5, recall: 0.9, reciprocal5: 1, missing: [10] },
  ])
})

it("counts duplicate ranks once without moving later passages into the first five", () => {
  const results = new Map([["long", [0, 1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]])

  const report = inspectAnswerableClass(keys, results)

  expect(report).toEqual([
    { query: "long", coverage5: 0.6, recall5: 0.3, recall: 1, reciprocal5: 0.5, missing: [] },
  ])
})

it("retains an observed empty result as a miss alongside a short perfect list", () => {
  const short = { relevant: new Set([1]), required: new Set([1]) }
  const planned = new Map([
    ["a", short],
    ["b", short],
  ])
  const results = new Map([
    ["a", [1]],
    ["b", []],
  ])

  expect(inspectAnswerableClass(planned, results)).toEqual([
    { query: "a", coverage5: 1, recall5: 1, recall: 1, reciprocal5: 1, missing: [] },
    { query: "b", coverage5: 0, recall5: 0, recall: 0, reciprocal5: 0, missing: [1] },
  ])
})

it("blocks an empty answerable class", () => {
  expect(inspectAnswerableClass(new Map(), new Map())).toBeNull()
})

it("blocks substituted results even when counts match", () => {
  expect(inspectAnswerableClass(keys, new Map([["other", passages]]))).toBeNull()
})

it("blocks an answerable key with no relevant evidence", () => {
  const empty = new Map([["long", { relevant: new Set<number>(), required: new Set<number>() }]])
  expect(inspectAnswerableClass(empty, new Map([["long", []]]))).toBeNull()
})
