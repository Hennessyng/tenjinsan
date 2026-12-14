import type { Check, Reading } from "./frames.ts"

const exampleKey = Object.freeze({ labels: "A,B,C,D", arrows: "A>B,C>A", isolated: "D" })

export function agrees(reading: Reading) {
  return (
    [...reading.labels].sort().join() === exampleKey.labels &&
    reading.arrows
      .map(([tail, head]) => `${tail}>${head}`)
      .sort()
      .join() === exampleKey.arrows &&
    [...reading.isolated].sort().join() === exampleKey.isolated
  )
}

export function score(first: Reading, second: Check) {
  if (first.uncertain || second.uncertain || second.verdict === "uncertain") return "unknown"
  return agrees(first) && agrees(second) && second.verdict === "match" ? "pass" : "wrong"
}
