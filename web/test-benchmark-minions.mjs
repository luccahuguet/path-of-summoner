import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { benchmarkAnswer, benchmarkCases, benchmarkOptions, benchmarkSample } from './benchmark-minions.mjs'
import { compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { createDefaultPlanningJournal } from './src/minion-planning.ts'

const source = { minions: readFileSync(new URL('../data/minions.yml', import.meta.url), 'utf8') }
const journal = createDefaultPlanningJournal(), research = loadResolvedMinionCatalog()
const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./benchmark-minions.mjs', import.meta.url)), ...args], { encoding: 'utf8', timeout: 10000, maxBuffer: 2 ** 20 })
const records = output => output.trim().split('\n').map(line => JSON.parse(line))
const digest = value => createHash('sha256').update(value).digest('hex')

test('benchmark presets retain the full catalog and explicitly select their planning domain', () => {
  const before = structuredClone(research)
  for (const name of benchmarkCases) {
    const options = benchmarkOptions(name, research)
    assert.equal(options.metric, 'averageDps')
    assert.equal(options.case, 'default')
    assert.equal(options.overrides.effective_level, name.startsWith('level20-') ? 20 : 10)
    assert.equal(options.overrides.quality, 20)
    assert.equal(options.includeSupportVariants, name === 'variants')
    assert.equal(options.overrides.groups.hound.summoned, ['hound', 'level20-wolf-hound', 'level20-hound'].includes(name))
  }
  assert.equal(benchmarkOptions('current', research).overrides.spirit, 344)
  assert.deepEqual(benchmarkOptions('presence', research).overrides.groups.warrior.presence, { present: 0 })
  assert.deepEqual(benchmarkOptions('presence', research).overrides.groups['frost-mage'].presence, { present: .75, acting: .5 })
  assert.equal(benchmarkOptions('large', research).overrides.spirit, 500)
  assert.equal(benchmarkOptions('zero-spirit', research).overrides.spirit, 0)
  assert.ok(Object.values(benchmarkOptions('empty', research).overrides.groups).every(g => g.summoned === false))
  assert.deepEqual(Object.entries(benchmarkOptions('warrior-mage-lightning', research).overrides.groups).filter(([, g]) => g.summoned).map(([id]) => id).sort(), ['frost-mage', 'lightning-wraith', 'warrior'])
  assert.deepEqual(research, before)
  assert.throws(() => benchmarkOptions('missing', research), /Unknown benchmark case/)
})

test('late-game cases resolve distinct Warrior levels and complete explicit pool choices', () => {
  for (const [name, warriorLevel, wolf, hound] of [
    ['level20-wolf', 20, true, false],
    ['level20-no-wolf', 20, false, false],
    ['level20-wolf-warrior7', 7, true, false],
    ['level20-wolf-hound', 20, true, true],
    ['level20-hound', 20, false, true],
  ]) {
    const context = prepareMinionComparison(journal, research, benchmarkOptions(name, research))
    assert.equal(context.commonGemLevel, 20)
    assert.equal(context.gemLevelBonus, 0)
    assert.equal(context.target.level, 85)
    assert.equal(context.snapshot.resources.spirit.value, 500)
    assert.deepEqual(context.snapshot.resources.reservationModifiers.map(({ scope, percent }) => ({ scope, percent })), [{ scope: 'undead', percent: 0 }])
    assert.equal(context.snapshot.groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, warriorLevel)
    assert.equal(context.snapshot.groups.find(g => g.id === 'wolf-pack').actorsPerCount, 7)
    for (const group of context.snapshot.groups) {
      assert.equal(group.inputs.quality.value, 20)
      assert.equal(group.inputs.summoned.value, group.id === 'hound' ? hound : group.id === 'wolf-pack' ? wolf : !['rhoa-companion', 'vaal-guard', 'gargantuan-wasp', 'plague-harvester', 'powered-zealot', 'unearthed-runecaster', 'faridun-impaler', 'forgotten-stag'].includes(group.id))
    }
    assert.ok(context.snapshot.groups.filter(g => !['hound', 'wolf-pack'].includes(g.id)).every(g => g.eligible))
  }
})

test('semantic baselines retain context and complete ranked rows independently of private traversal', () => {
  const result = compareMinionOptions(journal, research, benchmarkOptions('warrior-mage', research))
  assert.ok(result.rows.length >= 2, 'Semantic baseline fixture must produce multiple nonempty rows')
  const answer = benchmarkAnswer(result)
  const changed = structuredClone(result)
  changed.statistics.elapsedMs += 1000
  changed.statistics.prunedBranches++
  changed.scenarios = []
  assert.equal(benchmarkAnswer(changed).semanticSha256, answer.semanticSha256)
  assert.notEqual(benchmarkAnswer(changed).resultSha256, answer.resultSha256)
  assert.deepEqual(answer.semantics.rows, result.rows)
  assert.deepEqual(answer.semantics.snapshot, result.snapshot)
  const reordered = { ...result, assumptions: Object.fromEntries(Object.entries(result.assumptions).reverse()) }
  assert.equal(benchmarkAnswer(reordered).semanticSha256, answer.semanticSha256)
  for (const edit of [r => r.reference.damage++, r => r.rows.reverse(), r => r.rows[0].candidate.id += 'changed', r => r.rows[0].candidate.assumptions[0].source = 'changed', r => r.assumptions.shock_uptime = .25]) {
    const changed = structuredClone(result)
    edit(changed)
    assert.notEqual(benchmarkAnswer(changed).semanticSha256, answer.semanticSha256)
  }
})

test('fresh and warmed CLI samples match the shared engine and record reproducible inputs', () => {
  const options = benchmarkOptions('bounded', research)
  const expected = benchmarkAnswer(compareMinionOptions(journal, research, options))
  for (const warmup of ['0', '1']) {
    const run = cli('--runs', '2', '--warmup', warmup)
    assert.equal(run.error, undefined)
    assert.equal(run.status, 0, run.stderr)
    const samples = records(run.stdout)
    assert.deepEqual(samples.map(s => s.run), [1, 2])
    assert.notEqual(samples[0].pid, samples[1].pid, 'Each sample has a fresh process')
    for (const sample of samples) {
      assert.equal(sample.status, 'complete')
      assert.equal(sample.measurement, warmup === '0' ? 'cold-process' : 'warmed-process')
      assert.deepEqual(sample.options, options)
      assert.equal(sample.inputs.journalSha256, digest(JSON.stringify(createDefaultPlanningJournal())))
      assert.equal(sample.inputs.researchSha256, digest(source.minions))
      assert.equal(sample.inputs.catalogSha256, digest(JSON.stringify(research.planning_catalog)))
      assert.deepEqual(sample.inputs.source, research.planning_catalog.source)
      assert.equal(sample.environment.node, process.version)
      assert.match(sample.codeSha256['src/minion-search.ts'], /^[a-f0-9]{64}$/)
      assert.equal(sample.codeSha256['src/minion-delivery.ts'], digest(readFileSync(new URL('./src/minion-delivery.ts', import.meta.url))))
      assert.ok(sample.elapsedMs > 0 && sample.wallMs >= sample.elapsedMs)
      assert.equal(sample.schemaVersion, 2)
      assert.deepEqual(Object.keys(sample.phaseMs), ['preparing', 'searching', 'ranking'])
      assert.ok(Object.values(sample.phaseMs).every(ms => ms >= 0))
      const phaseTotal = Object.values(sample.phaseMs).reduce((sum, ms) => sum + ms, 0)
      assert.ok(phaseTotal > 0 && phaseTotal <= sample.elapsedMs)
      assert.ok(sample.memory.processMaxRssBytes >= sample.memory.after.rss)
      assert.ok(sample.cpuMicroseconds.user > 0)
      assert.deepEqual({ ...sample.answer, statistics: { ...sample.answer.statistics, elapsedMs: 0 } }, { ...expected, statistics: { ...expected.statistics, elapsedMs: 0 } })
      assert.equal(sample.partialProgress, undefined)
    }
  }
  assert.equal(readFileSync(new URL('../data/minions.yml', import.meta.url), 'utf8'), source.minions)
})

test('watchdog kills a diagnostic child and never reports a completed answer', () => {
  const run = cli('--case', 'current', '--timeout-ms', '1')
  assert.equal(run.error, undefined)
  assert.equal(run.status, 124, run.stderr)
  const [sample] = records(run.stdout)
  assert.equal(sample.status, 'timeout')
  assert.equal(sample.signal, 'SIGKILL')
  assert.equal(sample.answer, undefined)
  assert.equal(sample.elapsedMs, undefined)
  assert.equal(sample.memory, undefined)
  assert.equal(sample.phaseMs, undefined)
  assert.equal(sample.partialProgress, null)
  assert.throws(() => process.kill(sample.pid, 0), { code: 'ESRCH' })
})

test('benchmark validation and child errors have distinct failure outcomes', async () => {
  const help = cli('--help')
  assert.equal(help.status, 0)
  for (const name of benchmarkCases) assert.ok(help.stdout.includes(name))
  for (const args of [['--case', 'missing'], ['--runs', '0'], ['--runs', '1.5'], ['--warmup=-1'], ['--timeout-ms', '0'], ['--timeout-ms', '2147483648']]) {
    const run = cli(...args)
    assert.equal(run.status, 1)
    assert.equal(run.stdout, '')
    assert.match(run.stderr, /Unknown benchmark case|must be an integer|Node timer range/)
  }
  const sample = await benchmarkSample({ journal, research, options: { metric: 'invalid' }, warmupRuns: 0 }, 5000)
  assert.equal(sample.status, 'error')
  assert.equal(sample.exitCode, 1)
  assert.match(sample.error, /Ranking metric/)
  assert.equal(sample.answer, undefined)
})
