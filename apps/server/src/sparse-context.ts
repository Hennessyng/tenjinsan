export const limits = {
  units: 2_097_152,
  passages: 4096,
  pairs: 300_000,
  coordinates: 1_000_000,
  bytes: 8_388_608,
  features: 16,
} as const

export function indexCounts() {
  return {
    passages: 0,
    lexicalTerms: 0,
    adjacentPairs: 0,
    sampledPairs: 0,
    pairs: 0,
    coordinates: 0,
    retainedFeatures: 0,
    emptyVectors: 0,
    emptyNoTerms: 0,
    emptySingleTerm: 0,
    emptyNoAssociation: 0,
    emptySampleMiss: 0,
  }
}

// Spread a bounded sample across the entire passage, including both ends.
function sample<T>(items: readonly T[], limit: number) {
  if (items.length <= limit) return items
  const stride = (items.length - 1) / (limit - 1)
  return Array.from({ length: limit }, (_, i) => items[Math.round(i * stride)])
}

function strongest(weights: ReadonlyMap<string, number>, limit: number) {
  return new Map(
    [...weights].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0)).slice(0, limit),
  )
}

export function contextWeights(documents: string[][], counts: ReturnType<typeof indexCounts>) {
  const pairs = new Map<string, Map<string, number>>()
  const totals = new Map<string, number>()
  const edgeBudget = Math.floor(limits.pairs / (2 * limits.passages))
  for (const words of documents) {
    const adjacent = words.flatMap((left, i) => {
      const right = words[i + 1]
      return right && left !== right ? [{ left, right }] : []
    })
    counts.adjacentPairs += adjacent.length
    for (const pair of sample(adjacent, edgeBudget)) {
      if (!pair) continue
      counts.sampledPairs++
      for (const word of [pair.left, pair.right]) {
        const other = word === pair.left ? pair.right : pair.left
        const neighbors = pairs.get(word) ?? new Map<string, number>()
        pairs.set(word, neighbors)
        if (!neighbors.has(other) && ++counts.pairs > limits.pairs) return null
        neighbors.set(other, (neighbors.get(other) ?? 0) + 1)
        totals.set(word, (totals.get(word) ?? 0) + 1)
      }
    }
  }
  for (const [word, neighbors] of pairs) {
    for (const [other, n] of neighbors) {
      const expected = (totals.get(word) ?? 0) * (totals.get(other) ?? 0)
      const weight = Math.log((n * 2 * counts.sampledPairs) / expected)
      if (weight > 0) neighbors.set(other, weight)
      else neighbors.delete(other)
    }
    pairs.set(word, strongest(neighbors, 8))
  }
  return (words: string[]) => {
    const weights = new Map<string, number>()
    const budget = Math.floor(limits.coordinates / limits.passages)
    const perWord = Math.max(1, Math.floor(budget / Math.max(1, words.length)))
    for (const word of sample(words, budget)) {
      if (!word) continue
      let used = 0
      for (const [other, weight] of pairs.get(word) ?? []) {
        if (used++ >= perWord) break
        if (++counts.coordinates > limits.coordinates) return null
        weights.set(other, (weights.get(other) ?? 0) + weight)
      }
    }
    const selected = strongest(weights, limits.features)
    counts.retainedFeatures += selected.size
    if (!selected.size) {
      counts.emptyVectors++
      if (!words.length) counts.emptyNoTerms++
      else if (words.length === 1) counts.emptySingleTerm++
      else if (words.some((word) => pairs.get(word)?.size)) counts.emptySampleMiss++
      else counts.emptyNoAssociation++
    }
    return selected
  }
}
