// Diagnostic only: fixed clocks and mean hits do not describe observed minion AI.
export interface ResponsivenessActor {
  intervalSeconds: number
  firstActionSeconds: number | null
  components: { damage: number, arrivalSeconds: number | null }[]
}

export interface ResponsivenessEncounter {
  windowSeconds: number
  targetLife: number | null
  retargetSeconds: number
}

export function projectResponsiveness(actors: ResponsivenessActor[], encounter: ResponsivenessEncounter) {
  const nonnegative = (value: number, name: string) => {
    if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be finite and nonnegative`)
  }
  const positive = (value: number, name: string) => {
    nonnegative(value, name)
    if (value === 0) throw new Error(`${name} must be positive`)
  }
  const { windowSeconds, targetLife, retargetSeconds } = encounter
  positive(windowSeconds, 'Window')
  if (targetLife !== null) positive(targetLife, 'Target Life')
  nonnegative(retargetSeconds, 'Retarget delay')
  if (!actors.length) throw new Error('At least one actor is required')
  for (const actor of actors) {
    positive(actor.intervalSeconds, 'Action interval')
    if (actor.firstActionSeconds !== null) nonnegative(actor.firstActionSeconds, 'First action time')
    if (!actor.components.length) throw new Error('At least one hit component is required')
    for (const component of actor.components) {
      nonnegative(component.damage, 'Post-defense damage')
      if (component.arrivalSeconds !== null) nonnegative(component.arrivalSeconds, 'Component arrival offset')
    }
  }
  const sustainedDps = actors.reduce((sum, actor) => {
    const damage = actor.components.reduce((total, hit) => total + hit.damage, 0)
    const rate = Number.isFinite(damage) ? damage / actor.intervalSeconds
      : actor.components.reduce((total, hit) => total + hit.damage / actor.intervalSeconds, 0)
    return sum + rate
  }, 0)
  if (!Number.isFinite(sustainedDps)) throw new Error('Sustained DPS must be finite')
  if (actors.some(actor => actor.firstActionSeconds === null || actor.components.some(hit => hit.arrivalSeconds === null))) {
    return { available: false as const, sustainedDps, reason: 'First action or component arrival is unknown' }
  }

  const events: { seconds: number, action: number, damage: number | null }[] = []
  // shortcut: bounded fixed examples only, use a different tool for large temporal simulations.
  const addEvent = (seconds: number, action: number, damage: number | null) => {
    if (events.length === 100_000) throw new Error('Diagnostic exceeds 100000 scheduled events')
    events.push({ seconds, action, damage })
  }
  let actions = 0
  for (const actor of actors) {
    const first = actor.firstActionSeconds!
    for (let index = 0; ; index++) {
      const seconds = first + index * actor.intervalSeconds
      if (seconds >= windowSeconds) break
      const action = actions++
      addEvent(seconds, action, null)
      for (const hit of actor.components) {
        const arrival = seconds + hit.arrivalSeconds!
        if (arrival < windowSeconds) addEvent(arrival, action, hit.damage)
      }
    }
  }
  // All simultaneous starts lock a target before any hit resolves. Sort keeps component order.
  events.sort((a, b) => a.seconds - b.seconds || Number(a.damage !== null) - Number(b.damage !== null))
  const assignedTargets: (number | undefined)[] = []
  let target = 0
  let life = targetLife ?? Infinity
  let lifeCorrection = 0
  let readyAt = 0
  let deliveredDamage = 0
  let usefulDamage = 0
  let skippedActions = 0
  let firstHitSeconds: number | null = null
  let firstKillSeconds: number | null = null
  for (const event of events) {
    if (event.damage === null) {
      if (event.seconds >= readyAt) assignedTargets[event.action] = target
      else skippedActions++
      continue
    }
    const assigned = assignedTargets[event.action]
    if (assigned === undefined) continue
    deliveredDamage += event.damage
    if (event.damage > 0) firstHitSeconds ??= event.seconds
    if (assigned !== target) continue
    usefulDamage += Math.min(life, event.damage)
    // Compensate subtraction drift without granting a kill tolerance.
    const damage = event.damage + lifeCorrection
    const remaining = life - damage
    lifeCorrection = targetLife === null ? 0 : (remaining - life) + damage
    life = remaining
    if (life <= 0) {
      firstKillSeconds ??= event.seconds
      target++
      life = targetLife!
      lifeCorrection = 0
      readyAt = event.seconds + retargetSeconds
    }
  }
  if (!Number.isFinite(deliveredDamage)) throw new Error('Window damage must be finite')
  return {
    available: true as const, sustainedDps, deliveredDamage, firstHitSeconds, firstKillSeconds, skippedActions,
    usefulDamage: targetLife === null ? null : usefulDamage,
    wastedDamage: targetLife === null ? null : deliveredDamage - usefulDamage,
    kills: targetLife === null ? null : target,
  }
}
