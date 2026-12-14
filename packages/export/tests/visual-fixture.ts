import { assertNever } from "@reading-studio/contracts"

const title = { en: "A shaded stream", ja: "日陰の小川" }
const note = {
  en: "One stream, not a universal rule.",
  ja: "この小川に限り、普遍的な法則ではない。",
}
const examples = [
  ["concept", "qualifies", "Shade", "木陰", "Cooling", "冷却", "Scope of the claim", "主張の範囲"],
  ["cause", "claimed-cause", "Shade", "木陰", "Cooling", "水温の低下", "Hypothesis", "仮説"],
  ["compare", "contrasts", "Sun", "日なた", "Shade", "日陰", "Two locations", "二つの地点"],
  ["time", "precedes", "Morning", "朝", "Noon", "正午", "Observation times", "観測時刻"],
  ["route", "next-step", "Locate", "地点を選ぶ", "Compare", "比べる", "Fieldwork", "観察の提案"],
] as const

export function visualScenes(sourceId: string) {
  return examples.map(([id, type, en, ja, second, translation, heading, label]) => {
    const items = [
      { id: "a", label: { en, ja }, explanation: note },
      { id: "b", label: { en: second, ja: translation }, explanation: note },
    ]
    const common = {
      id,
      title: { en: heading, ja: label },
      practice: [],
      links: [{ from: "a", to: "b", type, sourceId, qualification: note }],
    }
    switch (id) {
      case "concept":
        return { ...common, kind: "layered-diagram", layers: items }
      case "compare":
        return { ...common, kind: "comparison", variants: items }
      case "time":
        return { ...common, kind: "timeline", events: items }
      case "route":
      case "cause":
        return { ...common, kind: "annotated-process", steps: items, loop: false }
      default:
        return assertNever(id)
    }
  })
}

export function visualLesson() {
  const quotation =
    "Morning and noon: the author suggests shade may cool this stream compared with sun."
  return {
    title,
    assets: [],
    sections: [
      {
        id: "river",
        heading: title,
        content: note,
        scenes: visualScenes("field"),
        practice: [],
        sourceNotes: [{ id: "field", locator: "Field log · 1", quotation, title, note }],
      },
    ],
  }
}
