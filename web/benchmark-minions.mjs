import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { cpus, release, totalmem } from 'node:os'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { compareMinionOptions } from './src/minion-comparison.ts'
import { createDefaultPlanningJournal } from './src/minion-planning.ts'

export const benchmarkCases = ['bounded', 'current', 'variants', 'presence', 'hound', 'large', 'warrior-mage', 'warrior-mage-lightning', 'empty', 'zero-spirit', 'level20-wolf', 'level20-no-wolf', 'level20-wolf-warrior7', 'level20-wolf-hound', 'level20-hound']
const sha256 = value => createHash('sha256').update(value).digest('hex')

const optInAfterBaseline = ['rhoa-companion', 'vaal-guard', 'gargantuan-wasp', 'plague-harvester', 'powered-zealot', 'unearthed-runecaster', 'faridun-impaler', 'forgotten-stag']
export function benchmarkOptions(name, research) {
  if (!benchmarkCases.includes(name)) throw new Error(`Unknown benchmark case: ${name}`)
  if (name.startsWith('level20-')) {
    // Opt-in Rhoa Companion, Vaal Guard, Gargantuan Wasp, Plague Harvester, Powered Zealot, Unearthed Runecaster, Faridun Impaler and Forgotten Stag stay off so these historical level-20 domains remain comparable.
    const groups = Object.fromEntries(research.planning_catalog.skills.map(skill => [skill.id, { summoned: !optInAfterBaseline.includes(skill.id) && (skill.id !== 'hound' || ['level20-wolf-hound', 'level20-hound'].includes(name)) && (skill.id !== 'wolf-pack' || !['level20-no-wolf', 'level20-hound'].includes(name)) }]))
    groups.warrior.effective_level = name === 'level20-wolf-warrior7' ? 7 : 20
    return { metric: 'averageDps', case: 'default', includeSupportVariants: false,
      overrides: { spirit: 500, effective_level: 20, gem_level_bonus: 0, quality: 20, bones_of_ullr_efficiency_percent: 0, target: { level: 85 }, groups },
    }
  }
  const groups = { hound: { summoned: name === 'hound' } }
  if (name === 'presence') Object.assign(groups, { warrior: { presence: { present: 0 } }, 'frost-mage': { presence: { present: .75, acting: .5 } }, 'frost-wraith': { presence: { present: 1, acting: 0 } }, 'lightning-wraith': { presence: { present: .5, acting: .25 } } })
  const selected = name === 'empty' ? [] : ['bounded', 'warrior-mage'].includes(name) ? ['warrior', 'frost-mage'] : name === 'warrior-mage-lightning' ? ['warrior', 'frost-mage', 'lightning-wraith'] : null
  if (selected) for (const skill of research.planning_catalog.skills) groups[skill.id] = { summoned: selected.includes(skill.id) }
  const spirit = ['empty', 'zero-spirit'].includes(name) ? 0 : name === 'bounded' ? 40 : name === 'large' ? 500 : name.startsWith('warrior-mage') ? 100 : 344
  return { metric: 'averageDps', case: 'default', includeSupportVariants: name === 'variants', overrides: { spirit, effective_level: 10, quality: 20, groups } }
}

export function benchmarkAnswer(result) {
  // Ranking traversal can change without changing the declared context or answer.
  const { statistics, scenarios, ...semantics } = result
  return {
    completion: result.completion, reference: result.reference, statistics: result.statistics,
    // Includes full evidence, scenario diagnostics and work counters, excluding only timing.
    resultSha256: sha256(JSON.stringify(result, (key, value) => key === 'elapsedMs' ? undefined : value)),
    semantics, semanticSha256: sha256(JSON.stringify(semantics, (_key, value) =>
      value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)),
    topTen: result.rows.map(({ candidate, utilitySupports, ...scores }) => ({
      id: candidate.id, allocations: candidate.allocations, metrics: candidate.metrics,
      resources: candidate.resources, scenario: candidate.scenario, utilitySupports, ...scores,
    })),
  }
}

export function benchmarkSample(request, timeoutMs) {
  return new Promise(resolve => {
    const started = performance.now()
    const child = fork(fileURLToPath(import.meta.url), [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], serialization: 'advanced' })
    let response, partialProgress = null, partialMemory = null, failure, stderr = '', timedOut = false
    const watchdog = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, timeoutMs)
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-10000) })
    child.on('error', error => { failure = error.message })
    child.on('message', message => {
      if (message.progress) { partialProgress = message.progress; partialMemory = message.memory }
      else { response = message; clearTimeout(watchdog) }
    })
    child.on('close', (code, signal) => {
      clearTimeout(watchdog)
      const status = timedOut ? 'timeout' : failure || response?.error || code !== 0 || !response?.answer ? 'error' : 'complete'
      resolve({ status, pid: child.pid, exitCode: code, signal, timeoutMs, wallMs: performance.now() - started,
        ...(status === 'complete' ? response : { partialProgress, partialMemory, ...(status === 'error' ? { error: failure ?? response?.error ?? (stderr || 'Child exited without a result') } : {}) }),
        ...(stderr ? { stderr } : {}),
      })
    })
    child.send(request, error => { if (error) failure = error.message })
  })
}

async function main() {
  const { values } = parseArgs({ options: {
    help: { type: 'boolean', short: 'h' }, case: { type: 'string', default: 'bounded' },
    runs: { type: 'string', default: '1' }, warmup: { type: 'string', default: '0' }, 'timeout-ms': { type: 'string', default: '15000' },
  } })
  if (values.help) {
    console.log(`Usage: node benchmark-minions.mjs [--case NAME] [--runs N] [--warmup N] [--timeout-ms N]
Cases: ${benchmarkCases.join(', ')}
Default: bounded, 1 fresh-process sample, no warmup, 15000 ms watchdog.
Warmups run the same case in each sample's child before measuring; the watchdog covers the whole child lifetime until its result.
Output: one JSON record per sample. Exit 0: complete; 124: timeout; 1: error.
For CPU profiles, use node --cpu-prof --cpu-prof-dir=/absolute/path/outside/repo benchmark-minions.mjs --case warrior-mage.
Only normally exiting processes flush CPU profiles; timed-out profiles are not promised.`)
    return
  }
  const integer = (name, minimum) => {
    const value = Number(values[name])
    if (!/^\d+$/.test(values[name]) || !Number.isSafeInteger(value) || value < minimum) throw new Error(`--${name} must be an integer >= ${minimum}`)
    return value
  }
  const runs = integer('runs', 1), warmupRuns = integer('warmup', 0), timeoutMs = integer('timeout-ms', 1)
  if (timeoutMs > 2147483647) throw new Error('--timeout-ms exceeds the Node timer range')
  const journal = createDefaultPlanningJournal(), journalText = JSON.stringify(journal)
  const researchText = readFileSync(new URL('../data/minions.yml', import.meta.url), 'utf8')
  const research = loadResolvedMinionCatalog(), options = benchmarkOptions(values.case, research)
  const processors = cpus()
  const metadata = {
    schemaVersion: 2, benchmarkCase: values.case, warmupRuns, measurement: warmupRuns ? 'warmed-process' : 'cold-process', options,
    inputs: { journalSha256: sha256(journalText), researchSha256: sha256(researchText), catalogSha256: sha256(JSON.stringify(research.planning_catalog)), source: research.planning_catalog.source, catalogVersion: research.planning_catalog.version },
    codeSha256: Object.fromEntries(['benchmark-minions.mjs', ...['budget', 'delivery', 'planning', 'search', 'muster', 'comparison'].map(name => `src/minion-${name}.ts`)].map(name => [name, sha256(readFileSync(new URL(name, import.meta.url)))])),
    environment: { node: process.version, v8: process.versions.v8, platform: process.platform, arch: process.arch, release: release(), cpu: processors[0]?.model ?? null, logicalCpus: processors.length, totalMemoryBytes: totalmem(), execArgv: process.execArgv },
    progressEnabled: true,
  }
  for (let run = 1; run <= runs; run++) {
    const sample = await benchmarkSample({ journal, research, options, warmupRuns }, timeoutMs)
    console.log(JSON.stringify({ ...metadata, run, recordedAt: new Date().toISOString(), ...sample }))
    if (sample.status === 'error') process.exitCode = 1
    else if (sample.status === 'timeout' && process.exitCode !== 1) process.exitCode = 124
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.send) process.once('message', ({ journal, research, options, warmupRuns }) => {
    let phase = 'warmup', warmupRun = 0
    let stageStart
    const phaseMs = {}
    const progress = value => {
      if (phase === 'measuring' && stageStart?.stage !== value.stage) {
        if (stageStart) phaseMs[stageStart.stage] = value.elapsedMs - stageStart.elapsedMs
        stageStart = value
      }
      process.send({ progress: { phase, warmupRun, ...value }, memory: process.memoryUsage() })
    }
    let response
    try {
      for (warmupRun = 1; warmupRun <= warmupRuns; warmupRun++) compareMinionOptions(journal, research, options, progress)
      phase = 'measuring'; warmupRun = 0
      const before = process.memoryUsage(), cpu = process.cpuUsage(), started = performance.now()
      const result = compareMinionOptions(journal, research, options, progress)
      const elapsedMs = performance.now() - started, after = process.memoryUsage(), cpuMicroseconds = process.cpuUsage(cpu)
      response = { elapsedMs, phaseMs, memory: { before, after, processMaxRssBytes: process.resourceUsage().maxRSS * 1024 }, cpuMicroseconds, answer: benchmarkAnswer(result) }
    } catch (error) { response = { error: error instanceof Error ? error.message : String(error) }; process.exitCode = 1 }
    process.send(response, () => process.disconnect())
  })
  else main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
