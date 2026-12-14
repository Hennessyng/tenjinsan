type Key<P> = {
  readonly relevant: ReadonlySet<P>
  readonly required: ReadonlySet<P>
}

export function inspectAnswerableClass<Q, P>(
  keys: ReadonlyMap<Q, Key<P>>,
  results: ReadonlyMap<Q, readonly P[]>,
) {
  if (keys.size === 0 || keys.size !== results.size) return null
  const rows = []
  for (const [query, { relevant, required }] of keys) {
    const ranked = results.get(query)
    if (!ranked || !relevant.size || [...required].some((id) => !relevant.has(id))) return null
    const first = ranked.slice(0, 5)
    const hits = new Set(first.filter((id) => relevant.has(id))).size
    const index = first.findIndex((id) => relevant.has(id))
    const all = new Set(ranked)
    rows.push({
      query,
      coverage5: hits / Math.min(5, relevant.size),
      recall5: hits / relevant.size,
      recall: [...relevant].filter((id) => all.has(id)).length / relevant.size,
      reciprocal5: index < 0 ? 0 : 1 / (index + 1),
      missing: [...required].filter((id) => !all.has(id)),
    })
  }
  return rows
}
