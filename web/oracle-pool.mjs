import { isDeepStrictEqual } from 'node:util'
import { searchMusterMinions } from './src/minion-muster.ts'

// Test oracles that keep every enumerated candidate. Each candidate owns a ~15 KB copy of its
// assumption provenance, so retaining 83,521 of them filled ~1 GB of heap and pushed
// test-minion-comparison.mjs to a 2 GiB test worker (pos-648s). Equal copies share one
// representative verified with isDeepStrictEqual, so every compared value stays identical.
export function assumptionPool() {
  const pool = new Map()
  return candidate => {
    const key = candidate.assumptions.map(a => a.scope).join('\n'), shared = pool.get(key) ?? []
    const match = shared.find(value => isDeepStrictEqual(value, candidate.assumptions))
    if (match) candidate.assumptions = match
    else pool.set(key, [...shared, candidate.assumptions])
    return candidate
  }
}

// searchMusterMinions with every candidate retained through one assumption pool.
export function exhaustiveMuster(snapshot, assumptions, share = assumptionPool()) {
  const candidates = []
  return { ...searchMusterMinions(snapshot, assumptions, candidate => candidates.push(share(candidate))), candidates }
}
