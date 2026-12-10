import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { calculateArmyHits, calculateArmyDamage, minionActionTiming } from './src/minion-budget.ts'
import { minionDeliveryDetails } from './src/minion-delivery.ts'
import { projectResponsiveness } from './src/minion-responsiveness.ts'

const actor = (damage, intervalSeconds, firstActionSeconds = 0) => ({
  intervalSeconds, firstActionSeconds, components: [{ damage, arrivalSeconds: 0 }],
})
const fast = actor(50, .5)
const slow = actor(100, 1)
const samples = [
  { name: 'After-cycle opening', windowSeconds: .75, targetLife: 1000, retargetSeconds: 0,
    profiles: { fast: [actor(50, .5, .5)], slow: [actor(100, 1, 1)] } },
  { name: 'Immediate opening burst', windowSeconds: .75, targetLife: 1000, retargetSeconds: 0,
    profiles: { fast: [fast], slow: [slow] } },
  { name: 'Very short immediate burst', windowSeconds: .25, targetLife: 1000, retargetSeconds: 0,
    profiles: { fast: [fast], slow: [slow] } },
  { name: 'Repeated weak targets', windowSeconds: 2, targetLife: 30, retargetSeconds: .1,
    profiles: { fast: [fast], slow: [slow] } },
  { name: 'Larger first hit kills sooner', windowSeconds: .75, targetLife: 80, retargetSeconds: .1,
    profiles: { fast: [fast], slow: [slow] } },
  { name: 'Long window', windowSeconds: 100, targetLife: 1_000_000, retargetSeconds: 0,
    profiles: { fast: [fast], slow: [slow] } },
  { name: 'Two slower actors on weak targets', windowSeconds: 2, targetLife: 30, retargetSeconds: .1,
    profiles: { fast: [fast], synchronized: [actor(50, 1), actor(50, 1)], staggered: [actor(50, 1), actor(50, 1, .5)] } },
  { name: 'Two slower actors on tougher targets', windowSeconds: .75, targetLife: 80, retargetSeconds: .1,
    profiles: { fast: [fast], synchronized: [actor(50, 1), actor(50, 1)], staggered: [actor(50, 1), actor(50, 1, .5)] } },
  { name: 'Delayed components retain their target', windowSeconds: 2, targetLife: 20, retargetSeconds: 0,
    profiles: { fast: [fast], compound: [{ intervalSeconds: 1, firstActionSeconds: 0, components: [{ damage: 30, arrivalSeconds: 0 }, { damage: 70, arrivalSeconds: .25 }] }] } },
  { name: 'Unknown Life', windowSeconds: 2, targetLife: null, retargetSeconds: 0,
    profiles: { fast: [fast], slow: [slow] } },
  { name: 'Unknown opening timing', windowSeconds: 2, targetLife: 80, retargetSeconds: 0,
    profiles: { fast: [actor(50, .5, null)], slow: [actor(100, 1, null)] } },
]
const scenarios = samples.map(({ profiles, ...encounter }) => {
  const results = Object.fromEntries(Object.entries(profiles).map(([name, actors]) => [name, projectResponsiveness(actors, encounter)]))
  assert.ok(Object.values(results).every(result => result.sustainedDps === 100), 'Synthetic profiles must have equal post-defense sustained DPS')
  return { ...encounter, profiles, results }
})

const research = parse(readFileSync(new URL('../data/minions.yml', import.meta.url), 'utf8'))
const catalog = research.planning_catalog
const skill = catalog.skills.find(skill => skill.id === 'frost-mage')
const unit = { name: skill.name, damage_profile: skill.profiles[0], count: 1, base_spirit: [43, 43], role: 'Diagnostic', effective_level: 10, quality: 0, supports: [] }
const assumptions = {
  spectre_effective_level: 10, warrior_effective_level: 10, arsonist_effective_level: 10,
  warrior_attack_uptime: 1, ranged_firing_uptime: 1, shock_uptime: 0, pack_targets: 1,
  enemy_armour: 364, enemy_cold_resistance: 30, enemy_fire_resistance: 30, enemy_lightning_resistance: 30,
}
const timing = minionActionTiming(unit.damage_profile, unit.supports)
const hits = calculateArmyHits([unit], 10, assumptions, {})
assert.deepEqual(hits.map(hit => hit.component), skill.delivery.components)
const components = hits.map(hit => ({
  name: hit.component,
  damage: [hit.nonCritical, hit.critical].reduce((sum, pass) => sum + pass.rate * Object.values(pass.mitigated).reduce((damage, [min, max]) => damage + (min + max) / 2, 0), 0) / timing.rate,
  arrivalSeconds: 0,
}))
const frostActor = { intervalSeconds: 1 / timing.rate, firstActionSeconds: 0, components }
const frostEncounter = { windowSeconds: 10, targetLife: 1_000_000, retargetSeconds: 0 }
const frostResult = projectResponsiveness([frostActor], frostEncounter)
const evaluatorDps = calculateArmyDamage([unit], 10, assumptions, {}).singleTarget
assert.ok(Math.abs(frostResult.sustainedDps - evaluatorDps) < 1e-10, 'Shared evaluator and temporal projection must agree on sustained DPS')

console.log(JSON.stringify({
  evidence: 'Theoretical scenarios, not observed game calibration',
  conventions: {
    window: '[0, windowSeconds)',
    targets: 'Sequential identical single targets, all actors fully available and in range',
    timing: 'First action, component arrival offsets and retarget delay are assumed. Starts at the same time lock the current target before hits resolve. Components keep that target. Fixed clocks skip starts during retarget delay.',
    damage: 'Synthetic damage is post-defense. Delivered damage is emitted component damage before Life caps, including arrivals on dead assigned targets. Useful damage is capped by remaining Life. Waste is the difference. Unknown Life leaves these latter metrics unavailable.',
    randomness: 'Deterministic mean hits do not estimate stochastic kill time or overkill',
  },
  scenarios,
  frostMage: {
    evidence: 'Imported nominal cadence and shared calculator mean hits, hypothetical simultaneous arrivals at time zero',
    source: catalog.source, timingEvidence: minionDeliveryDetails(catalog, skill), unit, assumptions,
    actors: [frostActor], encounter: frostEncounter, result: frostResult, evaluatorDps,
    warning: 'Projectile and explosion share one cast. Their actual arrival offsets and first-hit windup remain unknown. This sourced example has different DPS from the synthetic 100-DPS profiles.',
  },
  recommendation: 'No universal speed preference. Faster actions can reduce waste and opening delay, larger first hits can kill sooner, and phased slower actors can match faster army hit cadence. Measure encounter timings before proposing scored responsiveness.',
}, null, 2))
