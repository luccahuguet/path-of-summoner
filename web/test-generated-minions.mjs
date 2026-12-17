import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { on, once } from 'node:events'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import test, { after } from 'node:test'
import { renderToString } from 'solid-js/web'
import { createServer } from 'vite'
import solid from 'vite-plugin-solid'
import ts from 'typescript'
import { parse } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { yamlJsonPlugin } from './vite.config.ts'
import { attributionLine, attributionSummary, attributionTags, compareCustomArmy, compareMinionOptions, fitBreakdownLine, prepareMinionComparison } from './src/minion-comparison.ts'
import { campaignTarget, rankingObjectives } from './src/minion-budget.ts'
import { comparePowerLevels, summarizePowerLevel } from './src/area-power.ts'
import { estimateAreaCadence } from './src/cadence-kill-time.ts'
import { defaultPublicJournal, formatSpiritBreakpoints, nextSpiritBreakpoints, normalizeMinionPlanning, reservationSummary, reservationGroupSummary } from './src/minion-planning.ts'
import { clericCoverageWarning, minionActionSummary, minionDeliveryDetails, ravenousSwarmCoverageWarning, rhoaCoverageWarning } from './src/minion-delivery.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { buildWrongNumberIssueUrl, DEFAULT_ISSUES_URL, formatBrowserContext, maxIssueUrlLength, readConfiguredIssuesUrl, REPO_URL, resolveIssuesUrl, shareLinkTrimmedNote, traceTrimmedNote, traceTrimmedWithoutShareNote, WRONG_NUMBER_ISSUE_TEMPLATE } from './src/issue-link.ts'
import { compactTraceLines } from './src/minion-trace.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'
import { encodeXmlToPobCode, importPobCode } from './src/pob-code.ts'
import { createTestJournal } from './test-fixtures.mjs'

const researchPath = new URL('../data/minions.yml', import.meta.url)
const source = { research: readFileSync(researchPath, 'utf8') }
const journal = createTestJournal(), research = loadResolvedMinionCatalog()
// Keep ten distinct compositions affordable; small exhaustive domains are covered by comparison tests.
const overrides = {
  spirit: 40, effective_level: 10,
  groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id,
    s.id === 'warrior' ? { effective_level: 7, base_spirit: [2, 2] } : s.id === 'frost-mage' ? { base_spirit: [2, 2] } : { summoned: s.id === 'hound' },
  ])),
}
const stable = value => JSON.parse(JSON.stringify(value, (key, v) => key === 'elapsedMs' ? undefined : v))
const render = view => renderToString(view).replace(/<!--[\s\S]*?-->/g, '')

// Exercise the browser entrypoint with native structured-clone messages; no DOM library or second calculator.
async function runWorker(request, onProgress) {
  const worker = new Worker(`
    const { parentPort } = require('node:worker_threads');
    globalThis.self = globalThis;
    globalThis.postMessage = data => parentPort.postMessage(data);
    import(${JSON.stringify(new URL('./src/minion-comparison.worker.ts', import.meta.url).href)}).then(() => {
      parentPort.on('message', data => self.onmessage({ data }));
      parentPort.postMessage('ready');
    });
  `, { eval: true })
  try {
    await once(worker, 'message')
    const messages = on(worker, 'message')
    worker.postMessage(request)
    for await (const [data] of messages) {
      if ('progress' in data) onProgress?.(data.progress, data)
      else return data
    }
  } finally { await worker.terminate() }
}

const sharedViews = new Map()
let sharedRendererDir, sharedRendererPath
const activeRoots = new Set()
after(async () => {
  for (const promise of sharedViews.values()) await (await promise).server.close()
  sharedViews.clear()
  if (sharedRendererDir) rmSync(sharedRendererDir, { recursive: true, force: true })
})

async function views(_t, renderer) {
  const key = renderer ?? 'ssr'
  if (!sharedViews.has(key)) {
    sharedViews.set(key, (async () => {
      const alias = renderer ? [
        { find: /^solid-js$/, replacement: fileURLToPath(new URL('./node_modules/solid-js/dist/solid.js', import.meta.url)) },
        { find: /^solid-js\/store$/, replacement: fileURLToPath(new URL('./node_modules/solid-js/store/dist/store.js', import.meta.url)) },
      ] : []
      const server = await createServer({ root: fileURLToPath(new URL('.', import.meta.url)), configFile: false, plugins: [solid(renderer ? { solid: { generate: 'universal', moduleName: renderer } } : { ssr: true }), yamlJsonPlugin()], resolve: { alias }, server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'silent' })
      const generated = await server.ssrLoadModule('/src/GeneratedMinions.tsx')
      return { server, ...generated, MinionOptions: (await server.ssrLoadModule('/src/MinionOptions.tsx')).default, App: (await server.ssrLoadModule('/src/App.tsx')).default }
    })())
  }
  return sharedViews.get(key)
}

function getSharedRenderer() {
  if (!sharedRendererPath) {
    sharedRendererDir = mkdtempSync(join(tmpdir(), 'poe2-solid-'))
    sharedRendererPath = join(sharedRendererDir, 'renderer.mjs')
    // Solid's installed renderer targets objects: actual reactive controls/handlers, no DOM emulator.
    writeFileSync(sharedRendererPath, `
      import { createRenderer } from ${JSON.stringify(fileURLToPath(new URL('./node_modules/solid-js/universal/dist/universal.js', import.meta.url)))};
      export const nodes = [];
      function detach(parent, node) { parent.children.splice(parent.children.indexOf(node), 1); node.parent = undefined }
      export const { render, createElement, createTextNode, insertNode, setProp, insert, spread, mergeProps, effect, memo, createComponent, use } = createRenderer({
        createElement: type => { const node = { type, children: [], props: {}, validity: { badInput: false } }; nodes.push(node); return node },
        createTextNode: text => ({ text }), isTextNode: node => 'text' in node, replaceText: (node, text) => node.text = text,
        insertNode(parent, node, anchor) { if (node === anchor) return; if (node.parent) detach(node.parent, node); parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, node); node.parent = parent },
        removeNode: detach, setProperty: (node, name, value) => node.props[name] = value,
        getParentNode: node => node.parent, getFirstChild: node => node.children[0], getNextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1]
      });
    `)
  }
  return sharedRendererPath
}

async function clientView(t, WorkerClass = class { postMessage() {} terminate() {} }, selectedCase = 'default', extraProps = {}, component = view => view.default({ metric: 'averageDps', case: selectedCase, compareFeedbackMinMs: 0, stabilityDelayMs: null, ...extraProps })) {
  const renderer = getSharedRenderer()
  const originalWorker = globalThis.Worker
  globalThis.Worker = WorkerClass
  t.after(() => { if (originalWorker === undefined) delete globalThis.Worker; else globalThis.Worker = originalWorker })
  const view = await views(t, renderer)
  const target = await view.server.ssrLoadModule(renderer)
  const data = await view.server.ssrLoadModule('/src/data.ts')
  const root = target.createElement('root')
  activeRoots.add(root)
  const rawDispose = target.render(() => component(view), root)
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    rawDispose()
  }
  t.after(() => {
    dispose()
    activeRoots.delete(root)
    if (activeRoots.size === 0) {
      target.nodes.length = 0
    } else {
      let write = 0
      for (let i = 0; i < target.nodes.length; i++) {
        let cur = target.nodes[i]
        while (cur.parent) cur = cur.parent
        if (activeRoots.has(cur)) target.nodes[write++] = target.nodes[i]
      }
      target.nodes.length = write
    }
  })
  const nodes = () => target.nodes.filter(node => { while (node.parent) node = node.parent; return node === root })
  return { data, dispose, nodes, savedInputsKey: view.savedInputsKey, stepsOpenKey: view.stepsOpenKey, autoCompareDelayMs: view.autoCompareDelayMs, downloadRevokeDelayMs: view.downloadRevokeDelayMs, control: name => nodes().find(node => node.props?.name === name) }
}
const text = node => node.text ?? (node.children ?? []).map(text).join('')
const sceptreRadio = (view, value) => view.nodes().find(node => node.props?.name === 'sceptre-type' && node.props?.value === value)
const selectSceptreOption = (view, value) => sceptreRadio(view, value).props.onChange({ currentTarget: { checked: true, value } })
const valueOf = node => node.props.type === 'number' ? node.value === '' ? '' : Number(node.value) : node.props.value
// Node 22.12+/24.x strict assert Myers diff allocates off-heap Int32Array copies and hard-codes customInspect: false,
// so DOM-node comparisons assert on booleans instead of passing mock renderer nodes to assert.equal/deepEqual.
const assertAbsent = (value, message) => assert.ok(value === undefined, message)
const assertSameNode = (actual, expected, message) => assert.ok(actual === expected, message)
const inputEvent = value => ({ currentTarget: { value: String(value), valueAsNumber: String(value).trim() === '' ? NaN : Number(value), validity: { badInput: false } } })
const savedInputsKey = 'path-of-summoner:inputs:v1'
const savedInputsVersionKey = 'path-of-summoner:inputs-version'
const stepsOpenKey = 'path-of-summoner:steps-open:v1'
const defaultBudget = { spirit: 220, free_warriors_from_sceptre: 2, bones_of_ullr_efficiency_percent: 0, gem_level_bonus: 1, groups: { warrior: { effective_level: 8 } } }
const defaultInputs = { effective_level: 7, ...defaultBudget, warrior_follows_common_level: true }
function browserStorage(t, initial = {}) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const items = new Map(Object.entries(initial))
  const storage = { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, String(value)), removeItem: key => items.delete(key) }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else delete globalThis.localStorage })
  return { items, storage }
}

// Address bar and clipboard stand-ins: replaceState rewrites the mocked location like a browser.
function browserAddress(t, search = '', hash = '') {
  const descriptors = Object.fromEntries(['location', 'history'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const clipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')
  const location = { origin: 'https://summoner.example', pathname: '/', search, hash }
  const replaced = [], copied = []
  const history = { replaceState(state, _title, url) {
    assert.equal(state, null)
    replaced.push(url)
    const next = new URL(url, location.origin)
    Object.assign(location, { pathname: next.pathname, search: next.search, hash: next.hash })
  } }
  Object.defineProperty(globalThis, 'location', { configurable: true, value: location })
  Object.defineProperty(globalThis, 'history', { configurable: true, value: history })
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: async value => { copied.push(value) } } })
  t.after(() => {
    for (const [key, descriptor] of Object.entries(descriptors)) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]
    if (clipboard) Object.defineProperty(globalThis.navigator, 'clipboard', clipboard); else delete globalThis.navigator.clipboard
  })
  return { location, replaced, copied }
}

async function reloadSavedInputs(t, view, items, inputs, WorkerClass) {
  view.dispose()
  items.set(savedInputsKey, JSON.stringify(inputs))
  return clientView(t, WorkerClass)
}

test('live search progress keeps the worker running, shows time estimates, and cleans up on restart or finish', async t => {
  let clock = 0
  t.mock.method(performance, 'now', () => clock)
  t.mock.timers.enable({ apis: ['setInterval'] })
  const workers = []
  const view = await clientView(t, class {
    constructor() { this.terminated = false; workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() { this.terminated = true }
  })
  const bar = () => view.nodes().find(node => node.type === 'progress')
  const panel = () => view.nodes().find(node => node.props?.class === 'search-progress')
  const busy = () => view.nodes().find(node => node.props?.['aria-busy'] !== undefined).props['aria-busy']
  const trigger = spirit => {
    view.control('spirit').props.onInput(inputEvent(String(spirit)))
    view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  }
  assert.equal(bar().props['attr:value'], undefined, 'Startup has no value attribute and is indeterminate')
  assert.equal(bar().props['aria-label'], 'Minion search progress')
  clock = 3000
  t.mock.timers.tick(1000)
  assert.match(text(panel()), /Elapsed3s/)
  assert.match(text(panel()), /Estimated totalEstimating/)
  const worker = workers.at(-1)
  worker.onmessage({ data: { progress: { stage: 'searching', fraction: .2, completedCandidates: 1000, totalCandidates: null, elapsedMs: 3000, estimatedTotalMs: 20000 } } })
  assert.equal(worker.terminated, false, 'Progress is not a terminal response')
  assert.equal(busy(), true)
  assert.equal(bar().props['attr:value'], .2)
  assert.match(text(panel()), /Checking options20%/)
  assert.match(text(panel()), /Estimated total20sRemaining~17s/)
  assert.match(text(panel()), /1,000 options checked/)
  clock = 8000
  t.mock.timers.tick(1000)
  worker.onmessage({ data: { progress: { stage: 'ranking', fraction: .7, completedCandidates: 400, totalCandidates: 1000, elapsedMs: 8000, estimatedTotalMs: 20000 } } })
  assert.match(text(panel()), /Ranking options70%/)
  assert.match(text(panel()), /400 \/ 1,000 options ranked/)
  assert.match(text(panel()), /Remaining~12s/)
  trigger(0)
  assert.equal(worker.terminated, true)
  assert.equal(worker.onmessage, null)
  assert.equal(bar().props['attr:value'], undefined)
  assert.match(text(panel()), /Elapsed0s/)
  clock = 12000
  t.mock.timers.tick(1000)
  const restarted = workers.at(-1)
  restarted.onmessage({ data: { result: compareMinionOptions(restarted.request.journal, restarted.request.research, restarted.request.options) } })
  assert.equal(restarted.terminated, false, 'Completed worker stays warm for reuse')
  assert.equal(restarted.onmessage, null, 'Completed worker clears handlers while idle')
  assert.equal(busy(), false)
  assert.equal(bar().props['attr:value'], 1)
  assert.match(text(panel()), /Search complete100%Elapsed4s/)
  clock = 20000
  t.mock.timers.tick(1000)
  assert.match(text(panel()), /Elapsed4s/, 'The completed timer is stopped')
  trigger(1)
  assert.equal(workers.at(-1), restarted, 'New search after completion reuses the warm worker')
  workers.at(-1).onerror()
  assert.equal(restarted.terminated, true, 'Worker error terminates and discards the warm worker')
  assert.match(text(panel()), /Search stopped0%/)
  assert.equal(bar().props['attr:value'], 0, 'Failed startup does not leave an indeterminate progress bar')
  assert.equal(busy(), false)
  trigger(2)
  const closing = workers.at(-1), beforeClose = text(panel())
  assert.notEqual(closing, restarted, 'Search after worker error spawns a fresh worker')
  view.dispose()
  assert.equal(closing.terminated, true)
  assert.equal(closing.onmessage, null)
  clock = 30000
  t.mock.timers.tick(1000)
  assert.equal(text(panel()), beforeClose, 'Closing an active search stops its elapsed timer')
})

test('Cancel stops startup or live progress and Search again restarts the same applied inputs', async t => {
  let clock = 0
  t.mock.method(performance, 'now', () => clock)
  t.mock.timers.enable({ apis: ['setInterval'] })
  const saved = { spirit: 0, effective_level: 10 }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const workers = []
  const view = await clientView(t, class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() { this.terminated = true }
  })
  const control = view.control('search-control')
  const panel = () => view.nodes().find(node => node.props?.class === 'search-progress')
  const busy = () => view.nodes().find(node => node.props?.['aria-busy'] !== undefined).props['aria-busy']
  const bar = () => view.nodes().find(node => node.type === 'progress')
  const stopped = worker => {
    assert.equal(worker.terminated, true)
    assert.equal(worker.onmessage, null)
    assert.equal(worker.onerror, null)
    assert.equal(worker.onmessageerror, null)
    assert.equal(busy(), false)
    assert.match(text(panel()), /Search cancelled/)
    assert.equal(text(control), 'Search again')
    assertSameNode(view.control('search-control'), control, 'The keyboard-focused control keeps its identity')
  }
  assert.equal(text(control), 'Cancel search')
  assert.equal(control.props.type, 'button')
  view.control('spirit').props.onInput(inputEvent('1'))
  const initial = workers.at(-1)
  clock = 1000
  control.props.onClick()
  stopped(initial)
  assert.equal(bar().props['attr:value'], 0, 'Cancelling startup leaves a stopped, determinate bar')
  const stoppedPanel = text(panel())
  clock = 10000
  t.mock.timers.tick(1000)
  assert.equal(text(panel()), stoppedPanel, 'Cancellation stops elapsed time')
  control.props.onClick()
  const restarted = workers.at(-1)
  assert.notEqual(restarted, initial)
  const { requestId: initialId, ...initialPayload } = initial.request
  const { requestId: restartedId, ...restartedPayload } = restarted.request
  assert.ok(restartedId > initialId, 'Restart increments requestId')
  assert.deepEqual(restartedPayload, initialPayload, 'Restart uses applied inputs rather than the unsaved draft')
  assert.equal(text(control), 'Cancel search')
  assert.equal(busy(), true)
  assert.equal(bar().props['attr:value'], undefined)
  restarted.onmessage({ data: { progress: { stage: 'ranking', fraction: .7, completedCandidates: 400, totalCandidates: 1000, elapsedMs: 3000, estimatedTotalMs: 20000 } } })
  clock = 15000
  control.props.onClick()
  stopped(restarted)
  assert.equal(bar().props['attr:value'], .7)
  assert.match(text(panel()), /70%Elapsed5s/)
  assert.doesNotMatch(text(panel()), /Search complete|Remaining|Estimated total/)
  assert.equal(valueOf(view.control('spirit')), 1, 'Cancellation preserves the draft')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)), saved, 'Cancellation preserves saved inputs')
  control.props.onClick()
  const completed = workers.at(-1)
  completed.onmessage({ data: { result: compareMinionOptions(completed.request.journal, completed.request.research, completed.request.options) } })
  assert.match(text(panel()), /Search complete100%/)
  assertAbsent(view.control('search-control'), 'Completion removes the cancel action')
})

test('the actual worker streams monotone progress before its unchanged terminal result', async () => {
  const progress = []
  const { result } = await runWorker({ journal, research, options: { overrides } }, update => progress.push(update))
  assert.deepEqual(stable(result), stable(compareMinionOptions(journal, research, { overrides })))
  assert.equal(progress[0].stage, 'preparing')
  assert.ok(progress.some(update => update.stage === 'searching'))
  assert.ok(progress.some(update => update.stage === 'ranking'))
  assert.equal(progress.at(-1).stage, 'complete')
  assert.equal(progress.at(-1).fraction, 1)
  assert.equal(progress.at(-1).totalCandidates, result.statistics.rankedCandidates)
  assert.ok(progress.every((update, i) => update.fraction >= (progress[i - 1]?.fraction ?? 0)))
})

test('support variants toggle reruns the worker while preserving applied and saved planning inputs', async t => {
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(overrides) })
  const workers = []
  const view = await clientView(t, class {
    constructor() { this.terminated = false; this.requests = []; workers.push(this) }
    postMessage(request) { this.request = request; this.requests.push(request) }
    terminate() { this.terminated = true }
  })
  // A frozen clock keeps the Spirit edit below an unapplied draft while real worker runs take time.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const toggle = view.control('support-variants')
  const composition = row => JSON.stringify(row.candidate.allocations.map(a => [a.group, a.count]).sort())
  const initial = workers.at(-1)
  const initialOverrides = structuredClone(initial.request.options.overrides)
  assert.equal(toggle.props.checked, false)
  assert.equal(toggle.props.role, 'switch')
  assert.equal(initial.request.options.includeSupportVariants, false)
  const grouped = await runWorker(initial.request)
  assert.ok(grouped.result, grouped.error)
  assert.equal(grouped.result.rows.length, 10)
  assert.equal(new Set(grouped.result.rows.map(composition)).size, 10)
  initial.onmessage({ data: grouped })
  assert.equal(initial.terminated, false)
  assert.equal(initial.onmessage, null)
  assert.match(text(view.nodes().find(node => node.props?.class === 'generated-status')), /best supports per composition/)
  view.control('spirit').props.onInput(inputEvent('9'))
  toggle.props.onChange({ currentTarget: { checked: true } })
  const expanded = workers.at(-1)
  assert.equal(expanded, initial, 'Switching support variants reuses the idle warm worker')
  assert.equal(workers.length, 1)
  assert.equal(expanded.requests.length, 2)
  assert.equal(expanded.request.options.includeSupportVariants, true)
  assert.deepEqual(expanded.request.options.overrides, initialOverrides)
  assertAbsent(view.control('copy-combination'), 'Changing mode clears earlier results')
  const variants = await runWorker(expanded.request)
  assert.ok(variants.result, variants.error)
  assert.deepEqual(variants.result.reference, grouped.result.reference)
  assert.ok(new Set(variants.result.rows.map(composition)).size < variants.result.rows.length)
  expanded.onmessage({ data: variants })
  assert.match(text(view.nodes().find(node => node.props?.class === 'generated-status')), /support variants included/)
  toggle.props.onChange({ currentTarget: { checked: false } })
  assert.equal(expanded.requests.length, 2, 'Returning to a cached mode reuses the cached result without another worker run')
  assert.match(text(view.nodes().find(node => node.props?.class === 'generated-status')), /best supports per composition/)
  assertSameNode(view.control('support-variants'), toggle, 'Keyboard focus keeps the same control')
  assert.equal(valueOf(view.control('spirit')), 9, 'Switching views preserves the unsaved draft')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)), overrides)
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('public web shell uses neutral defaultPublicJournal, renders three steps with pool open, and exports only minions from data.ts', async t => {
  const workers = []
  const view = await clientView(t, class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() {}
  })
  assert.deepEqual(Object.keys(view.data), ['minions'], 'Public data module exports only minions')
  assert.deepEqual(view.data.minions, research, 'Compiled data.minions matches parsed data/minions.yml')
  const ready = workers.at(-1)
  assert.deepEqual(ready.request.journal, defaultPublicJournal, 'Worker receives neutral defaultPublicJournal')
  const result = compareMinionOptions(ready.request.journal, ready.request.research, ready.request.options)
  assert.equal(result.snapshot.resources.spirit.value, 220)
  assert.equal(result.snapshot.resources.freeWarriorsFromSceptre.value, 2)
  assert.equal(result.snapshot.resources.reservationModifiers[0].percent, 0)
  assert.ok(result.snapshot.groups.every(g => g.inputs.quality.value === 0))
  assert.equal(result.snapshot.groups.find(g => g.id === 'hound').eligible, false)
  assert.equal(result.snapshot.groups.find(g => g.id === 'hound').inputs.summoned.value, false)
  const panel = () => view.nodes().find(node => node.props?.class === 'search-progress')
  ready.onmessage({ data: { result } })
  assert.match(text(panel()), /Search complete100%/)
  const stepHeadings = view.nodes().filter(node => node.type === 'h2').map(node => text(node))
  assert.deepEqual(stepHeadings, ['0. Choose your ascendancy', '1. Your Spirit', '2. Your unlocked minions and options', '3. Your best lineups'])
  const spiritHelper = view.nodes().find(node => node.type === 'details' && node.props?.class?.includes('spirit-helper'))
  const advanced = view.nodes().find(node => node.type === 'details' && node.props?.class?.includes('generated-advanced'))
  const overridesSummary = view.nodes().find(node => node.type === 'details' && node.props?.['aria-label'] === 'Current overrides')
  const pool = view.nodes().find(node => node.type === 'details' && node.props?.['aria-labelledby'] === 'minion-pool-title')
  assert.equal(spiritHelper.props.open, undefined, 'Spirit helper starts collapsed')
  assert.equal(pool.props.open, true, 'Minion pool starts open on first load')
  assert.equal(advanced.props.open, undefined, 'Advanced assumptions starts collapsed')
  assert.equal(overridesSummary.props.open, undefined, 'Current overrides starts collapsed')
  const budgetBars = view.nodes().filter(node => node.props?.class === 'spirit-budget-bar')
  assert.equal(budgetBars.length, result.rows.length, 'Every lineup card renders a Spirit budget bar')
  for (let i = 0; i < result.rows.length; i++) {
    const bar = budgetBars[i]
    const spirit = result.rows[i].candidate.resources.spirit
    assert.equal(bar.props['data-spirit-used'], spirit.max)
    assert.equal(bar.props['data-spirit-total'], 220)
    assert.equal(bar.props['data-spirit-remaining'], spirit.remaining)
    assert.match(text(bar), new RegExp(`${spirit.max} / 220 Spirit${spirit.remaining} remaining`))
  }
})

test('Save inputs persists and applies the draft, restores on remount, and Reset clears it', async t => {
  const { items } = browserStorage(t)
  const legacy = { spirit: 350, effective_level: 10, quality: 7, groups: { 'frost-mage': { base_level: 9, quality: 0 }, hound: { summoned: false } }, purchases: { 'Bind Spectre': 1 } }
  const saved = { ...defaultBudget, free_warriors_from_sceptre: 2, spirit: 350, effective_level: 10, gem_level_bonus: 0, quality: 7, warrior_follows_common_level: false, warrior_sceptre_level: 10, groups: { 'frost-mage': {}, hound: { summoned: false, unlocked: true } } }
  const before = JSON.stringify({ journal, research })
  await t.test('save and later edits', async t => {
    const saved = { ...defaultInputs, spirit: 350, effective_level: 10, quality: 7, groups: { warrior: { effective_level: 11 } } }
    const requests = []
    const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
    const form = view.nodes().find(node => node.type === 'form')
    const submit = save => form.props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
    view.control('spirit').props.onInput(inputEvent('349'))
    submit(false)
    assert.equal(items.size, 0, 'Compare stays temporary')
    view.control('spirit').props.onInput(inputEvent('350'))
    view.control('effective-level').props.onInput(inputEvent('10'))
    view.control('quality').props.onInput(inputEvent('7'))
    assert.equal(view.control('save-inputs').props.type, 'submit', 'Saving uses native form validation')
    assert.equal(items.size, 0, 'Editing only changes the draft')
    const compared = requests.length
    submit(true)
    assert.deepEqual(JSON.parse(items.get(savedInputsKey)), saved)
    assert.equal(items.get(savedInputsVersionKey), '4')
    assert.deepEqual(requests.at(-1).options.overrides, saved)
    assert.equal(requests.length, compared + 1, 'Save applies the draft without needing Compare first')
    submit(true)
    assert.equal(requests.length, compared + 1, 'Saving already applied inputs does not restart the expensive search')
    const saveStatus = () => view.nodes().find(node => node.props?.class === 'setup-sidebar-status')
    assert.equal(saveStatus().props.role, 'status')
    assert.equal(text(saveStatus()), 'Saved')
    view.control('spirit').props.onInput(inputEvent('351'))
    assert.equal(text(saveStatus()), 'Inputs changed')
    submit(false)
    assert.equal(requests.at(-1).options.overrides.spirit, 351)
    assert.equal(JSON.parse(items.get(savedInputsKey)).spirit, 350)
    view.control('effective-level').props.onInput(inputEvent('0'))
    const applied = requests.length
    submit(true)
    assert.match(text(view.nodes().find(node => node.props?.role === 'alert')), /Invalid .*shared effective level/)
    assert.equal(requests.length, applied, 'Invalid saves retain previous applied inputs')
    assert.deepEqual(JSON.parse(items.get(savedInputsKey)), saved, 'Invalid saves preserve the earlier saved configuration')
  })
  await t.test('reload and reset', async t => {
    items.delete(savedInputsVersionKey)
    items.set(savedInputsKey, JSON.stringify(legacy))
    const requests = []
    const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
    for (const request of requests) assert.deepEqual(request.options.overrides, saved, 'Restore runs before the first comparison request')
    assert.equal(valueOf(view.control('spirit')), 350)
    assert.equal(valueOf(view.control('effective-level')), 10)
    assert.equal(valueOf(view.control('quality')), 7)
    assertAbsent(view.control('strength'))
    assertAbsent(view.control('dexterity'))
    assertAbsent(view.control('frost-mage-base-level'))
    assert.ok(view.control('hound-presence'), 'Legacy save restores Hound available and unchecked')
    assert.equal(view.control('hound-presence').props.checked, false)
    view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
    assert.equal(items.has(savedInputsKey), false)
    assert.equal(items.has(savedInputsVersionKey), false)
    assert.equal(valueOf(view.control('effective-level')), 7)
    assert.equal(valueOf(view.control('quality')), 0)
    assert.deepEqual(requests.at(-1).options.overrides, defaultInputs)
  })
  await t.test('visit after reset', async t => {
    const requests = []
    const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
    assert.equal(valueOf(view.control('effective-level')), 7)
    assert.deepEqual(requests.at(-1).options.overrides, defaultInputs)
  })
  assert.equal(JSON.stringify({ journal, research }), before)
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('support gem limits save, restore, clear, export and agree across worker, Copy and CLI', async t => {
  const saved = { spirit: 100, effective_level: 7, max_support_gems: 4, require_full_supports: true, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'frost-mage'].includes(s.id) }])) }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const edit = value => view.control('max-support-gems').props.onInput(inputEvent(value))
  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  assert.equal(valueOf(view.control('max-support-gems')), 4)
  assert.equal(view.control('max-support-gems').props.step, '1')
  assert.equal(view.control('max-support-gems').props.min, '0')
  assert.equal(requests.at(-1).options.overrides.max_support_gems, 4)
  assert.match(text(view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')), /Support gem limit4/)
  const response = await runWorker(requests.at(-1))
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(defaultPublicJournal, research, requests.at(-1).options)))
  assert.ok(result.rows.some(row => row.candidate.allocations.length === 1))
  assert.ok(result.rows.every(row => row.candidate.allocations.every(a => a.supports.length === 4)))
  assert.ok(result.rows.every(row => row.candidate.allocations.reduce((n, a) => n + a.supports.length, 0) <= 4))
  workers.at(-1).onmessage({ data: response })
  const writes = [], previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.match(writes[0], /4 support gems/)
  assert.match(writes[0], /Support gem limit: 4 · 4 supports per skill/)
  assert.doesNotMatch(writes[0], /;/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-support-budget-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(requests.at(-1).options.overrides))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /Support gem limit: 4 · 4 supports per skill/)
  for (const [i, row] of result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ') || 'none'}`))
  assert.equal(view.control('require-full-supports').props.checked, true)
  view.control('require-full-supports').props.onChange({ currentTarget: { checked: false } })
  submit(false)
  const partial = await runWorker(requests.at(-1))
  assert.ok(partial.result, partial.error)
  assert.ok(partial.result.rows.some(row => row.candidate.allocations.length === 2))
  assert.ok(partial.result.rows.every(row => row.candidate.allocations.reduce((n, a) => n + a.supports.length, 0) <= 4))
  assert.equal(partial.result.snapshot.resources.requireFullSupports, false)
  edit('5')
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).max_support_gems, 5)
  assert.equal(JSON.parse(items.get(savedInputsKey)).require_full_supports, false)
  const blobs = []
  t.mock.method(URL, 'createObjectURL', blob => { blobs.push(blob); return 'blob:planning' })
  t.mock.method(URL, 'revokeObjectURL', () => {})
  const previousDocument = globalThis.document
  globalThis.document = { createElement: () => ({ click() {} }) }
  t.after(() => { if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument })
  for (const format of ['json', 'yaml']) {
    await view.control(`export-planning-${format}`).props.onClick()
    assert.equal(blobs.at(-1).type, format === 'json' ? 'application/json' : 'application/yaml')
    assert.equal(parse(await blobs.at(-1).text()).max_support_gems, 5)
    assert.equal(parse(await blobs.at(-1).text()).require_full_supports, false)
  }
  const savedText = items.get(savedInputsKey), applied = requests.length
  edit('1.5')
  submit(true)
  assert.equal(requests.length, applied)
  assert.equal(items.get(savedInputsKey), savedText)
  assert.match(text(view.nodes().find(n => n.props?.role === 'alert')), /nonnegative whole number/)
  view = await clientView(t, WorkerClass)
  assert.equal(valueOf(view.control('max-support-gems')), 5)
  assert.equal(view.control('require-full-supports').props.checked, false)
  edit('0')
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).max_support_gems, 0)
  view = await clientView(t, WorkerClass)
  assert.equal(valueOf(view.control('max-support-gems')), 0)
  assert.equal(view.control('require-full-supports').props.checked, false)
  const unsupported = await runWorker(requests.at(-1))
  assert.ok(unsupported.result, unsupported.error)
  assert.ok(unsupported.result.rows.some(row => row.candidate.allocations.length === 2))
  assert.ok(unsupported.result.rows.every(row => row.candidate.allocations.every(a => a.supports.length === 0)))
  edit('')
  submit(true)
  assert.equal(requests.at(-1).options.overrides.max_support_gems, undefined, 'Blank clears the saved limit')
  assert.equal(JSON.parse(items.get(savedInputsKey)).max_support_gems, undefined)
  assert.equal(prepareMinionComparison(journal, research, requests.at(-1).options).snapshot.resources.maxSupportGems, null)
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(valueOf(view.control('max-support-gems')), '')
  assert.equal(view.control('require-full-supports').props.checked, false)
  assert.equal(items.has(savedInputsKey), false)
})

test('saved Spirit takes priority without changing fixed default hints, including zero and reset', async t => {
  const { items } = browserStorage(t)
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const edit = value => view.control('spirit').props.onInput(inputEvent(value))
  const submit = save => view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const assertDefault = () => {
    assert.equal(view.control('spirit').props.placeholder, '220')
    assert.equal(view.control('gem-level-bonus').props.placeholder, '1')
    assert.match(text(view.control('spirit').parent), /Your character's total Spirit available for minions\./)
  }
  assertDefault()
  assert.equal(requests.at(-1).options.overrides.spirit, 220)
  edit('')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.spirit, 220, 'Blank uses the planning default without a saved value')
  edit('344')
  view.control('gem-level-bonus').props.onInput(inputEvent('2'))
  submit(true)
  assertDefault()
  edit('350')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.spirit, 350)
  assertDefault()
  edit('')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.spirit, 344, 'Blank Compare uses the saved input before the fixed default')
  assert.equal(prepareMinionComparison(journal, research, requests.at(-1).options).snapshot.resources.spirit.value, 344)
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).spirit, 344, 'Saving a blank field keeps its saved default')
  assert.equal(valueOf(view.control('spirit')), 344)
  view.dispose()
  view = await clientView(t, WorkerClass)
  assertDefault()
  assert.equal(valueOf(view.control('spirit')), 344)
  edit('0')
  submit(true)
  assertDefault()
  edit('')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.spirit, 0, 'Saved zero takes priority over the fixed default')
  view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
  assertDefault()
  assert.equal(items.has(savedInputsKey), false)
  assert.deepEqual(requests.at(-1).options.overrides, defaultInputs)
})

test('a calm hint appears only above 1,000 Total Spirit and never blocks the search', async t => {
  browserStorage(t)
  const requests = []
  const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
  const hint = () => view.nodes().find(node => node.props?.class === 'spirit-high-hint')
  const edit = value => view.control('spirit').props.onInput(inputEvent(value))
  assertAbsent(hint(), 'Default Spirit shows no hint')
  for (const value of ['1000', '999', '0', '']) {
    edit(value)
    assertAbsent(hint(), `Spirit ${value || 'blank'} shows no hint`)
  }
  for (const value of ['1001', '1500', '2000']) {
    edit(value)
    const node = hint()
    assert.ok(node, `Spirit ${value} shows the hint`)
    assert.equal(node.type, 'small')
    assertSameNode(node.parent, view.control('spirit').parent, 'The hint sits inside the Total Spirit field')
    assert.equal(node.props.role, undefined, 'The hint is not an alert')
    assert.equal(text(node), 'High Spirit budgets above 1,000 can take longer to search. Narrowing the minion pool or pinning key minions keeps searches fast.')
    assert.ok(!text(node).includes(';'))
  }
  assert.equal(view.nodes().some(node => node.props?.role === 'alert'), false, 'High Spirit raises no error alert')
  view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  assert.equal(requests.at(-1).options.overrides.spirit, 2000, 'High Spirit stays searchable')
  edit('1000')
  assertAbsent(hint(), 'Returning to 1,000 hides the hint')
})

test('optional Bones of Ullr efficiency applies, saves, restores and resets with readable values', async t => {
  const { items } = browserStorage(t)
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const field = () => view.control('bones-of-ullr-efficiency')
  const slider = () => view.control('bones-of-ullr-slider')
  const edit = value => field().props.onInput(inputEvent(value))
  const slide = value => slider().props.onInput(inputEvent(value))
  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  assert.equal(field().props.required, undefined)
  assert.equal(valueOf(field()), '')
  assert.equal(field().props.placeholder, '0')
  assert.equal(valueOf(slider()), 0)
  assert.equal(slider().props.min, '0')
  assert.equal(slider().props.max, '30')
  assert.equal(slider().props.step, '1')
  assert.equal(field().props.step, '1')
  assert.equal(field().props.inputmode, 'numeric')
  assert.equal(requests.at(-1).options.overrides.bones_of_ullr_efficiency_percent, 0)
  slide('30')
  assert.equal(valueOf(field()), 30)
  edit('22')
  assert.equal(valueOf(slider()), 22)
  slide('0')
  assert.equal(requests.at(-1).options.overrides.bones_of_ullr_efficiency_percent, 0, 'Edits do not change the applied inputs')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.bones_of_ullr_efficiency_percent, 0)
  assert.equal(items.has(savedInputsKey), false)
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).bones_of_ullr_efficiency_percent, 0)
  assert.equal(field().props.placeholder, '0')
  assert.match(text(view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')), /Bones of Ullr efficiency0%/)
  edit('')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.bones_of_ullr_efficiency_percent, 0, 'Blank uses saved zero')
  for (const value of ['-1', '25.5', '0.1', 'NaN', 'Infinity']) {
    edit(value)
    const before = requests.length
    submit(true)
    assert.equal(requests.length, before)
    assert.equal(JSON.parse(items.get(savedInputsKey)).bones_of_ullr_efficiency_percent, 0, 'Invalid or fractional input preserves the save')
    if (value === '25.5') {
      assertAbsent(slider(), 'Fractional draft hides whole-number slider instead of rounding')
      assert.match(text(view.nodes().find(n => n.props?.role === 'alert')), /Bones of Ullr efficiency must be a nonnegative whole number/)
    }
  }
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(valueOf(field()), 0)
  assert.equal(field().props.placeholder, '0')
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(valueOf(field()), '')
  assert.equal(valueOf(slider()), 0)
  assert.equal(field().props.placeholder, '0')
  assert.equal(items.has(savedInputsKey), false)
  edit('25')
  submit(true)
  assert.equal(valueOf(field()), 25)
  assert.equal(valueOf(slider()), 25)
  assert.equal(field().props.placeholder, '0')
  assert.equal(normalizeMinionPlanning(journal, research, requests.at(-1).options.overrides).resources.reservationModifiers[0].percent, 25)
  view.dispose()
  items.delete(savedInputsVersionKey)
  items.set(savedInputsKey, JSON.stringify({ bones_of_ullr_efficiency_percent: 25 }))
  view = await clientView(t, WorkerClass)
  assert.equal(field().props.placeholder, '0')
  assert.match(text(field().parent.parent), /Optional Undead Spirit reservation efficiency \(20–30% roll\)\. Leave at 0% if unequipped\./)
  assert.equal(requests.at(-1).options.overrides.spirit, 100, 'Older saves use the default for missing Spirit')
  edit('')
  assert.equal(valueOf(slider()), 25, 'A blank field keeps the slider on the saved efficiency')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.bones_of_ullr_efficiency_percent, 25, 'Blank uses saved nonzero efficiency')
  // Whole numbers above 30% remain editable without clamping, hiding the 0-30 slider.
  edit('35')
  assert.equal(valueOf(field()), 35)
  assertAbsent(slider(), 'Values above 30% hide the 0-30 slider without clamping')
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).bones_of_ullr_efficiency_percent, 35)
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(valueOf(field()), 35)
  assertAbsent(slider())
  // Old fractional saved inputs are rejected cleanly via the standard restore error (not silently rounded).
  view.dispose()
  items.set(savedInputsKey, JSON.stringify({ bones_of_ullr_efficiency_percent: 25.5 }))
  view = await clientView(t, WorkerClass)
  assert.match(text(view.nodes().find(n => n.props?.role === 'alert')), /Saved inputs could not be restored: Bones of Ullr efficiency must be a nonnegative whole number/)
  assert.ok(view.control('clear-saved-inputs'), 'Rejected fractional saved input offers Clear saved inputs')
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('reservation checkboxes and multiple custom rows preserve drafts, saves, exports, restore and validation', async t => {
  const { items, storage } = browserStorage(t)
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const edit = (name, value, event = 'onInput') => view.control(name).props[event](inputEvent(value))
  const check = (id, checked) => view.control(`reservation-passive-${id}`).props.onChange({ currentTarget: { checked } })
  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  assertAbsent(view.control('reservation-passive-52971'))
  for (const id of [33240, 10315]) { assert.equal(view.control(`reservation-passive-${id}`).props.checked, false); check(id, true) }
  view.control('add-reservation-modifier').props.onClick()
  const sourceControl = view.control('reservation-custom-1-name')
  edit('reservation-custom-1-name', 'Rune source')
  assertSameNode(view.control('reservation-custom-1-name'), sourceControl, 'Typing preserves the focused row control')
  edit('reservation-custom-1-percent', '-2.25')
  edit('reservation-custom-1-scope', 'group', 'onChange')
  edit('reservation-custom-1-group', 'wolf-pack', 'onChange')
  view.control('add-reservation-modifier').props.onClick()
  edit('reservation-custom-2-name', 'Rune source')
  edit('reservation-custom-2-percent', '5.5')
  edit('effective-level', '8')
  edit('quality', '21')
  view.control('wolf-pack-presence').props.onChange({ currentTarget: { checked: true } })
  assert.equal(requests.length, 1, 'Reservation edits stay drafts')
  submit(false)
  assert.equal(items.has(savedInputsKey), false, 'Compare does not save')
  const applied = structuredClone(requests.at(-1).options.overrides)
  assert.deepEqual(applied.reservation_efficiency, { passives: [33240, 10315], custom: [
    { id: 'custom-1', name: 'Rune source', percent: -2.25, scope: 'group', group: 'wolf-pack' },
    { id: 'custom-2', name: 'Rune source', percent: 5.5, scope: 'minion', group: undefined },
  ].map(row => JSON.parse(JSON.stringify(row))) })
  const response = await runWorker(requests.at(-1))
  workers.at(-1).onmessage({ data: response })
  assert.ok(response.result.rows.length)
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  let copied
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async contents => { copied = contents } } })
  t.after(() => { if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard); else delete navigator.clipboard })
  await view.control('copy-combination').props.onClick()
  for (const line of reservationSummary(response.result.snapshot)) assert.ok(copied.includes(line), line)
  for (const allocation of response.result.rows[0].candidate.allocations) {
    const g = response.result.snapshot.groups.find(g => g.id === allocation.group)
    assert.ok(copied.includes(`${reservationGroupSummary(response.result.snapshot, g).match(/: ([\d.-]+)%/)[1]}% efficiency`))
  }
  assert.doesNotMatch(copied, /;/)
  submit(true)
  const saved = items.get(savedInputsKey)
  assert.deepEqual(JSON.parse(saved).reservation_efficiency, applied.reservation_efficiency)
  const currentText = text(view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides'))
  assert.match(currentText, /Lord of Horrors: 12%/)
  assert.match(currentText, /Easy Going: 25%.*Companion skills/)
  assert.match(currentText, /Rune source: -2.25%.*wolf-pack/)
  const blobs = [], downloads = []
  t.mock.method(URL, 'createObjectURL', blob => { blobs.push(blob); return 'blob:planning' })
  t.mock.method(URL, 'revokeObjectURL', () => {})
  const previousDocument = globalThis.document
  globalThis.document = { createElement: () => { const link = { click: () => downloads.push(link.download) }; return link } }
  t.after(() => { if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument })
  for (const format of ['json', 'yaml']) {
    await view.control(`export-planning-${format}`).props.onClick()
    assert.equal(blobs.at(-1).type, format === 'json' ? 'application/json' : 'application/yaml')
    assert.deepEqual(parse(await blobs.at(-1).text()), JSON.parse(saved))
  }
  assert.deepEqual(downloads, ['minion-planning.json', 'minion-planning.yaml'])
  edit('effective-level', '')
  const exportsBefore = blobs.length, requestsBefore = requests.length
  for (const format of ['json', 'yaml']) await view.control(`export-planning-${format}`).props.onClick()
  assert.equal(blobs.length, exportsBefore, 'A cleared required level cannot be exported with an implicit default')
  assert.match(text(view.nodes().find(n => n.props?.role === 'alert')), /Gem level is required/)
  assert.equal(requests.length, requestsBefore, 'Rejected exports keep the applied inputs')
  assert.equal(items.get(savedInputsKey), saved, 'Rejected exports keep the save')
  edit('effective-level', '8')
  edit('reservation-custom-1-percent', '-1000')
  const before = requests.length
  submit(true)
  assert.equal(requests.length, before)
  assert.equal(items.get(savedInputsKey), saved)
  assert.match(text(view.nodes().find(n => n.props?.role === 'alert')), /greater than -100/)
  view = await reloadSavedInputs(t, view, items, JSON.parse(saved), WorkerClass)
  check(10315, false)
  view.control('remove-reservation-custom-1').props.onClick()
  assertAbsent(view.control('reservation-custom-1-name'))
  assert.equal(view.control('reservation-custom-2-percent').value, '5.5')
  const originalSave = storage.setItem
  storage.setItem = () => { throw new Error('Storage failed') }
  submit(true)
  assert.equal(items.get(savedInputsKey), saved)
  assert.match(text(view.nodes().find(n => n.props?.role === 'alert')), /could not save/)
  storage.setItem = originalSave
  submit(true)
  const reduced = JSON.parse(items.get(savedInputsKey))
  assert.deepEqual(reduced.reservation_efficiency.passives, [33240])
  assert.equal(reduced.reservation_efficiency.custom.length, 1)
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(view.control('reservation-custom-2-percent').value, '5.5')
  assert.equal(view.control('reservation-passive-10315').props.checked, false)
  const reorder = { ...reduced, reservation_efficiency: { ...applied.reservation_efficiency, custom: [...applied.reservation_efficiency.custom].reverse() } }
  view = await reloadSavedInputs(t, view, items, reorder, WorkerClass)
  submit(false)
  assert.deepEqual(requests.at(-1).options.overrides.reservation_efficiency.custom, reorder.reservation_efficiency.custom)
  // Legacy saved inputs that ticked retired node 52971 (The Soul Meridian) load cleanly with 0% efficiency and a removable notice.
  const legacySaved = { ...reduced, reservation_efficiency: { passives: [33240, 52971] } }
  view = await reloadSavedInputs(t, view, items, legacySaved, WorkerClass)
  assertAbsent(view.nodes().find(n => n.props?.role === 'alert'), 'Legacy Soul Meridian save restores without an error')
  assert.match(text(view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')), /The Soul Meridian: 0% for modeled minions/)
  const legacyResponse = await runWorker(requests.at(-1))
  workers.at(-1).onmessage({ data: legacyResponse })
  assert.equal(legacyResponse.result.snapshot.resources.reservationModifiers.filter(m => m.id.startsWith('passive:')).length, 1)
  assert.ok(view.nodes().some(n => n.props?.class === 'generated-limit' && /The Soul Meridian \(node 52971\).*0%/.test(text(n))), 'Retired Soul Meridian notice renders visibly')
  view.control('remove-retired-passive-52971').props.onClick()
  assertAbsent(view.control('remove-retired-passive-52971'))
  submit(true)
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).reservation_efficiency, { passives: [33240] })
  // Legacy share link with retired node 52971 loads cleanly without error, gives minions 0% and surfaces the notice.
  view.dispose()
  view = await clientView(t, WorkerClass, 'default', { share: decodeShareUrl('?v=1&passives=52971', research) })
  assertAbsent(view.nodes().find(n => n.props?.role === 'alert'), 'Legacy Soul Meridian share link loads without an error')
  const shareResponse = await runWorker(requests.at(-1))
  workers.at(-1).onmessage({ data: shareResponse })
  assert.equal(shareResponse.result.snapshot.resources.reservationModifiers.filter(m => m.id.startsWith('passive:')).length, 0)
  assert.ok(view.nodes().some(n => n.props?.class === 'generated-limit' && /The Soul Meridian \(node 52971\).*0%/.test(text(n))), 'Retired Soul Meridian notice renders on legacy share link')
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(items.has(savedInputsKey), false)
  assertAbsent(view.control('reservation-custom-2-percent'))
  for (const id of [33240, 10315, 41753, 2745, 46171, 49107, 54562, 44699]) assert.equal(view.control(`reservation-passive-${id}`).props.checked, false)
  assert.equal(requests.at(-1).options.overrides.reservation_efficiency, undefined)
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('Step 1 Bones of Ullr & gear reservation drawer groups 1.0.0 Notables and Small nodes with Save, Clear, Copy and Reset', async t => {
  const { items } = browserStorage(t)
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const descendants = node => (node?.children ?? []).flatMap(child => [child, ...descendants(child)])
  const gearDrawer = view.nodes().find(n => n.type === 'details' && n.props?.class === 'gear-reservation army-guidance')
  assert.ok(gearDrawer, 'Step 1 gear-reservation drawer exists')
  const groups = descendants(gearDrawer).filter(n => n.type === 'fieldset' && n.props?.class === 'reservation-passive-group')
  assert.deepEqual(groups.map(g => text(g.children.find(c => c.type === 'legend'))), ['Passive tree notables', 'Passive tree small nodes'])
  const notableNames = descendants(groups[0]).filter(n => n.type === 'input').map(n => n.props.name)
  const smallNames = descendants(groups[1]).filter(n => n.type === 'input').map(n => n.props.name)
  assert.deepEqual(notableNames, ['reservation-passive-33240', 'reservation-passive-10315', 'reservation-passive-41753', 'reservation-passive-2745'])
  assert.deepEqual(smallNames, ['reservation-passive-46171', 'reservation-passive-49107', 'reservation-passive-54562', 'reservation-passive-44699'])

  const newIds = [41753, 2745, 46171, 49107, 54562, 44699]
  for (const id of newIds) view.control(`reservation-passive-${id}`).props.onChange({ currentTarget: { checked: true } })
  assert.match(text(gearDrawer.children.find(c => c.type === 'summary')), /Bones of Ullr & gear reservation · 6 passives/)

  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  submit(true)
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).reservation_efficiency, { passives: newIds })

  const response = await runWorker(requests.at(-1))
  workers.at(-1).onmessage({ data: response })
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  let copied = ''
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async contents => { copied = contents } } })
  t.after(() => { if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard); else delete navigator.clipboard })
  await view.control('copy-combination').props.onClick()
  for (const label of ['Evocational Practitioner', 'The Noble Wolf', 'Spirit Reservation Efficiency (46171)', 'Spirit Reservation Efficiency (49107)', 'Spirit Reservation Efficiency (54562)', 'Companion Reservation (44699)']) {
    assert.ok(copied.includes(label), `Copy output includes ${label}`)
  }
  assert.doesNotMatch(copied, /;/)

  view = await reloadSavedInputs(t, view, items, JSON.parse(items.get(savedInputsKey)), WorkerClass)
  for (const id of newIds) assert.equal(view.control(`reservation-passive-${id}`).props.checked, true, `Saved passive ${id} restores checked`)

  view.control('clear-reservation-passives').props.onClick()
  for (const id of newIds) assert.equal(view.control(`reservation-passive-${id}`).props.checked, false, `Clear passives unchecks ${id}`)
  assertAbsent(view.control('clear-reservation-passives'))
})

test('one collapsed input summary preserves readable drafts and saved status through edits, save and reset', async t => {
  const initial = { effective_level: 10, spirit: 344, quality: 0,
    combat: { ranged_firing_uptime: .75, uptime_basis: 'conditional', freeze_window: 4.5, enemy_cold_resistance: -12.5 },
    target: { level: 38, life: 100000.5 },
    groups: { hound: { summoned: false }, warrior: { base_spirit: [22, 25] }, 'frost-mage': { presence: { present: .8, acting: .6, evidence: { source: 'Declared fixture', patch: 'fixture patch', confidence: 'low', note: 'Assumed encounter fractions.' } } } },
  }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(initial) })
  const view = await clientView(t)
  const summary = view.nodes().find(n => n.type === 'details' && n.props?.['aria-label'] === 'Current overrides')
  const pairs = () => Object.fromEntries(summary.children.find(n => n.type === 'dl')?.children.filter(n => n.type === 'div').map(n => [text(n.children.find(c => c.type === 'dt')), text(n.children.find(c => c.type === 'dd'))]) ?? [])
  const savedStatus = () => view.nodes().find(n => n.props?.class === 'setup-sidebar-status' && n.props.role === 'status' && n.props['aria-live'] === 'polite')
  const current = pairs()
  assert.equal(summary.props.open, undefined, 'The summary starts collapsed')
  assert.equal(text(summary.children.find(n => n.type === 'summary')), 'Current overrides')
  assert.equal(view.nodes().some(n => n.props?.['aria-label'] === 'Saved values'), false, 'Saved inputs do not duplicate the draft summary')
  assert.equal(text(savedStatus()), 'Saved')
  for (const [label, value] of Object.entries({
    'Gem level': '10', '+ Minion skill levels': '0', 'Total Spirit': '344', 'Free Warriors from sceptre': '2', 'Common gem quality': '0%',
    'Ranged uptime': '75%', 'Firing basis': 'While able to act', 'Freeze usefulness window': '4.5 seconds',
    'Effective Cold resistance': '-12.5%', 'Enemy level': '38', 'Target Life': '100000.5',
    'Infernal Hound · Available': 'No', 'Skeletal Warrior · Base Spirit reservation': '22–25',
    'Skeletal Frost Mage · Present': '80%', 'Skeletal Frost Mage · Able to act': '60%',
    'Skeletal Frost Mage · Presence Source': 'Declared fixture',
  })) assert.equal(current[label], value, label)
  assert.equal(view.nodes().some(n => n.type === 'pre'), false, 'Input summaries do not expose JSON')
  assert.doesNotMatch(text(view.nodes().find(n => n.type === 'form')), /journal/)
  view.control('spirit').props.onInput(inputEvent(''))
  assert.equal(pairs()['Total Spirit'], '344', 'Blank Spirit uses the saved default')
  view.control('spirit').props.onInput(inputEvent('350'))
  assert.equal(pairs()['Total Spirit'], '350')
  assert.equal(JSON.parse(items.get(savedInputsKey)).spirit, 344, 'Edits retain the saved values until Save')
  assert.equal(text(savedStatus()), 'Inputs changed')
  let statusInsideDetails = false
  for (let current = savedStatus().parent; current; current = current.parent) if (current.type === 'details') statusInsideDetails = true
  assert.equal(statusInsideDetails, false, 'Save status stays outside collapsed disclosures')
  view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  assert.equal(pairs()['Total Spirit'], '350')
  assert.equal(JSON.parse(items.get(savedInputsKey)).spirit, 350)
  assert.equal(text(savedStatus()), 'Saved')
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(items.has(savedInputsKey), false)
  assert.equal(pairs()['Gem level'], '7')
  assert.equal(text(savedStatus()), 'Default setup')
})

test('bad saved data and denied storage preserve defaults or earlier saved inputs', async t => {
  for (const stored of ['{', 'null', JSON.stringify({ groups: { 'frost-mage': { preserve_utility: true } } })]) await t.test(stored, async t => {
    const { items } = browserStorage(t, { [savedInputsKey]: stored })
    const requests = []
    const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
    assert.deepEqual(requests.at(-1).options.overrides, defaultInputs)
    assert.equal(valueOf(view.control('effective-level')), 7)
    assert.match(text(view.nodes().find(node => node.props?.role === 'alert')), /Saved inputs could not be restored/)
    assert.equal(items.get(savedInputsKey), stored, 'A failed restore never deletes saved data')
  })
  await t.test('failed write and reset', async t => {
    const { items, storage } = browserStorage(t, { [savedInputsKey]: '{"effective_level":9}' })
    const requests = []
    const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
    view.control('effective-level').props.onInput(inputEvent('10'))
    storage.setItem = () => { throw new Error('Storage quota exceeded') }
    const form = view.nodes().find(node => node.type === 'form')
    const applied = requests.length
    form.props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
    assert.match(text(view.nodes().find(node => node.props?.role === 'alert')), /browser could not save/)
    assert.equal(items.get(savedInputsKey), '{"effective_level":9}')
    assert.equal(requests.length, applied)
    form.props.onSubmit({ preventDefault() {} })
    assert.equal(requests.at(-1).options.overrides.effective_level, 10, 'Compare remains usable when saving fails')
    storage.removeItem = () => { throw new Error('Storage denied') }
    view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
    assert.match(text(view.nodes().find(node => node.props?.role === 'alert')), /could not be cleared/)
    assert.equal(valueOf(view.control('effective-level')), 10)
    assert.equal(items.get(savedInputsKey), '{"effective_level":9}')
  })
  await t.test('blocked storage access', async t => {
    browserStorage(t)
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Storage denied') } })
    const requests = []
    const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
    assert.match(text(view.nodes().find(node => node.props?.role === 'alert')), /Saved inputs could not be restored/)
    view.control('effective-level').props.onInput(inputEvent('10'))
    view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} })
    assert.deepEqual(requests.at(-1).options.overrides, { ...defaultInputs, effective_level: 10, groups: { warrior: { effective_level: 11 } } })
  })
})


test('Hound pool inclusion preserves saved values, draft/apply, refresh and reset', async t => {
  const saved = { effective_level: 10, quality: 15, groups: { hound: { summoned: true } } }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const requests = []
  const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
  const toggle = view.control('hound-presence')
  const form = view.nodes().find(node => node.type === 'form')
  const save = () => form.props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  assert.equal(toggle.type, 'input')
  assert.equal(toggle.props.type, 'checkbox')
  assert.equal(toggle.props['aria-label'], 'Allow Infernal Hound')
  assert.equal(toggle.props.form, 'minion-planning')
  assert.equal(toggle.props.checked, true, 'Saved Yes is restored')
  assert.equal(normalizeMinionPlanning(journal, research, { ...saved, groups: { hound: { unlocked: true, summoned: true } } }).groups.find(g => g.id === 'hound').eligible, true, 'Supplied level, quality and unlock complete the native Hound model')
  const before = requests.length
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  toggle.props.onChange({ currentTarget: { checked: false } })
  assert.equal(toggle.props.checked, false)
  assert.equal(requests.length, before, 'Toggling only edits the draft')
  form.props.onSubmit({ preventDefault() {} })
  assert.deepEqual(requests.at(-1).options.overrides, { ...defaultBudget, spirit: 100, effective_level: 10, gem_level_bonus: 0, quality: 15, warrior_follows_common_level: false, warrior_sceptre_level: 10, groups: { hound: { unlocked: true, summoned: false } } })
  assert.equal(JSON.parse(items.get(savedInputsKey)).groups.hound.summoned, true, 'Compare stays temporary')
  save()
  assert.equal(JSON.parse(items.get(savedInputsKey)).groups.hound.summoned, false, 'No is saved as an explicit boolean')
  toggle.props.onChange({ currentTarget: { checked: true } })
  save()
  assert.equal(JSON.parse(items.get(savedInputsKey)).groups.hound.summoned, true, 'Yes is saved as an explicit boolean')
  assertSameNode(toggle, view.control('hound-presence'))
  assert.equal(toggle.props.checked, true)
  view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
  assert.equal(items.has(savedInputsKey), false)
  assert.equal(toggle.props.checked, false, 'Reset returns Hound to locked default')
  assert.deepEqual(requests.at(-1).options.overrides, defaultInputs)
})

test('older saved inputs allow added ordinary minions and preserve explicit pool choices', async t => {
  const { items } = browserStorage(t)
  for (const [id, level] of [['sniper', 7], ['storm-mage', 11], ['brute', 13]]) {
    items.set(savedInputsKey, JSON.stringify({ ...defaultBudget, effective_level: level, groups: { warrior: { summoned: false } } }))
    let view = await clientView(t)
    assert.equal(view.control(`${id}-presence`).props.checked, true)
    assert.equal(view.control('warrior-presence').props.checked, false)
    if (level >= 8) assert.equal(view.control('wolf-pack-presence').props.checked, false, 'Older saves do not opt into Wolf Pack')
    view.control(`${id}-presence`).props.onChange({ currentTarget: { checked: false } })
    view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
    assert.equal(JSON.parse(items.get(savedInputsKey)).groups[id].summoned, false)
    assert.equal(JSON.parse(items.get(savedInputsKey)).groups.warrior.summoned, false)
    view.dispose()
    view = await clientView(t)
    assert.equal(view.control(`${id}-presence`).props.checked, false)
    view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
    view.control('effective-level').props.onInput(inputEvent(String(level)))
    assert.equal(view.control(`${id}-presence`).props.checked, true)
    view.dispose()
  }
})

test('collapsible minion pool filters eligibility and preserves inclusion choices through levels, saves and restore', async t => {
  const { items } = browserStorage(t)
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const pool = () => view.nodes().find(node => node.props?.['aria-labelledby'] === 'minion-pool-title')
  const include = (id, checked) => view.control(`${id}-presence`).props.onChange({ currentTarget: { checked } })
  const level = value => view.control('effective-level').props.onInput(inputEvent(value))
  const submit = save => view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : 'compare' } })
  assert.equal(pool().type, 'details')
  assert.equal(pool().props.open, true, 'The pool starts open on first load')
  assert.equal(text(pool().children.find(node => node.type === 'summary')), 'Minion pool')
  assert.equal(pool().parent.parent.props['aria-labelledby'], 'step-options-title', 'The pool lives inside Step 2 outside collapsed disclosures')
  const legends = () => pool().children.find(node => node.props?.class === 'minion-pool-columns').children.map(node => text(node.children.find(child => child.type === 'legend')))
  assert.equal(legends()[0], 'Minions')
  assert.match(legends()[1], /^Bind Spectre.*Lv 8 auto/)
  const bindLocation = id => view.nodes().find(node => node.props?.['data-bind-location'] === id)
  assert.equal(text(bindLocation('frost-wraith')), 'Bind in Act 1 · Cemetery of the Eternals')
  assert.equal(bindLocation('frost-wraith').props.id, 'frost-wraith-bind-location')
  assert.equal(view.control('frost-wraith-presence').props['aria-describedby'], 'frost-wraith-bind-location')
  assertAbsent(bindLocation('powered-zealot'))
  assertAbsent(view.control('powered-zealot-presence'))
  assertAbsent(bindLocation('forgotten-stag'))
  assertAbsent(view.control('forgotten-stag-presence'))
  assert.match(text(pool().parent), /Powered Zealot is hidden while we fix its Spark damage model\./)
  assert.match(text(pool().parent), /Forgotten Stag is hidden while we model its Corrupted Blood spread\./)
  assert.equal(view.nodes().filter(node => node.props?.['data-bind-location']).length, 7)
  assertAbsent(bindLocation('frost-mage'))
  assert.equal(view.control('frost-mage-presence').props['aria-describedby'], undefined)
  assert.equal(view.control('frost-wraith-presence').props.checked, true)
  assert.equal(view.control('lightning-wraith-presence').props.checked, true)
  assertAbsent(view.control('reaver-presence'), 'Level 7 hides the locked Reaver')
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  assert.equal(view.control('reaver-presence').props.disabled, true)
  assert.equal(view.control('reaver-presence').props.checked, false)
  assert.equal(view.control('reaver-presence').props['aria-describedby'], 'reaver-requirements')
  assert.match(text(view.control('reaver-presence').parent), /Requires common gem level 9/)
  const before = requests.length
  include('frost-wraith', false)
  include('lightning-wraith', false)
  assert.equal(requests.length, before, 'Pool edits stay drafts')
  assert.equal(items.has(savedInputsKey), false)
  level('9')
  assert.equal(view.control('reaver-presence').props.disabled, false)
  assert.equal(view.control('reaver-presence').props.checked, true)
  assert.equal(view.control('frost-wraith-presence').props.checked, false, 'Level edits retain an excluded species')
  submit(true)
  const saved = JSON.parse(items.get(savedInputsKey))
  assert.equal(saved.groups['frost-wraith'].summoned, false)
  assert.equal(saved.groups['lightning-wraith'].summoned, false)
  const result = compareMinionOptions(journal, research, { overrides: { ...requests.at(-1).options.overrides, spirit: 100 } })
  assert.ok(result.rows.some(row => row.candidate.allocations.length > 0), 'The remaining minion pool still produces armies')
  assert.ok(result.rows.every(row => row.candidate.allocations.every(allocation => !['frost-wraith', 'lightning-wraith'].includes(allocation.group))), 'Excluded Spectres never enter search results')
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(view.control('frost-wraith-presence').props.checked, false)
  assert.equal(view.control('lightning-wraith-presence').props.checked, false)
  level('5')
  assertAbsent(view.control('frost-wraith-presence'))
  assert.match(text(pool()), /No available Spectres/)
  assertAbsent(bindLocation('frost-wraith'))
  level('7')
  assert.equal(view.control('frost-wraith-presence').props.checked, false)
  include('frost-wraith', true)
  submit(false)
  assert.equal(requests.at(-1).options.overrides.groups['frost-wraith'].summoned, true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).groups['frost-wraith'].summoned, false, 'Compare preserves the saved pool')
  include('frost-wraith', false)
  include('lightning-wraith', true)
  assert.equal(view.control('frost-wraith-presence').props.checked, false)
  assert.equal(view.control('lightning-wraith-presence').props.checked, true)
  view.control('gem-level-bonus').props.onInput(inputEvent('2'))
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  assert.equal(view.control('reaver-presence').props.disabled, true, 'Bonuses do not unlock species or skills')
  level('20')
  assert.equal(view.control('frost-wraith-presence').props.disabled, false, 'Lv 20 + 2 = effective Lv 22 is within 1–40 coverage')
  view.control('gem-level-bonus').props.onInput(inputEvent('21'))
  assert.equal(view.control('frost-wraith-presence').props.disabled, true)
  assert.equal(view.control('frost-wraith-presence').props['aria-describedby'], 'frost-wraith-requirements frost-wraith-bind-location')
  assert.match(text(view.control('frost-wraith-presence').parent), /supported effective level 1–40/)
  level('')
  assert.match(text(pool()), /Enter valid planning inputs/)
  view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
  assert.equal(view.control('frost-wraith-presence').props.checked, true)
  assert.equal(view.control('lightning-wraith-presence').props.checked, true)
  assert.equal(items.has(savedInputsKey), false)
  view.dispose()
  items.set(savedInputsKey, JSON.stringify({ effective_level: 20, gem_level_bonus: 21 }))
  view = await clientView(t, WorkerClass, 'conservative')
  assert.equal(view.control('frost-wraith-presence').props.disabled, false, 'The pool follows the conservative level-7 Spectre policy')
  assert.equal(view.control('lightning-wraith-presence').props.checked, true)
  assertAbsent(view.control('reaver-presence'), 'Other combat levels remain outside 1–40 model coverage')
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('planning controls preserve identities and neutral defaults without per-skill gem or attribute controls', async t => {
  const view = await clientView(t)
  assertAbsent(view.control('hound-presence'), 'Infernal Hound starts locked and hidden for non-Infernalist characters')
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  const names = ['spirit', 'sceptre-type', 'effective-level', 'quality', 'hound-presence', 'uptime-basis', ...research.planning_catalog.skills.filter(s => s.model_levels !== null && !s.disabled_reason).flatMap(s => [`${s.id}-present`, `${s.id}-acting`])]
  const before = names.map(view.control)
  assert.ok(before.every(Boolean))
  assert.equal(view.control('hound-presence').props.checked, false, 'Hound defaults to locked false')
  assert.equal(view.control('hound-presence').props.disabled, false, 'Show unavailable allows manually unlocking Infernal Hound')
  assert.equal(view.control('spirit').props.placeholder, '220')
  assert.equal(sceptreRadio(view, 'other').props.type, 'radio')
  assert.equal(sceptreRadio(view, 'other').props.checked, false)
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true)
  assert.equal(sceptreRadio(view, 'stoic').props.checked, false)
  assert.equal(valueOf(view.control('quality')), 0)
  assertAbsent(view.control('strength'))
  assertAbsent(view.control('frost-mage-quality'))
  assertAbsent(view.control('frost-mage-base-level'))
  assertAbsent(view.control('hound-quality'), 'Hound uses common quality')
  assertAbsent(view.control('frost-wraith-quality'))
  view.control('spirit').props.onInput(inputEvent('150'))
  selectSceptreOption(view, 'rattling')
  selectSceptreOption(view, 'other')
  view.control('hound-presence').props.onChange({ currentTarget: { checked: true } })
  assert.ok(before.every((node, i) => node === view.control(names[i])))
  assert.equal(view.control('hound-presence').props.checked, true)
})

test('common quality slider shares numeric drafts, marks corruption range and preserves saved quality', async t => {
  const { items } = browserStorage(t)
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const form = view.nodes().find(node => node.type === 'form')
  const edit = value => view.control('quality').props.onInput(inputEvent(value))
  const slide = value => view.control('gem-quality-slider').props.onInput(inputEvent(value))
  const corruptionLabel = () => view.nodes().find(node => node.props?.class === 'gem-corruption-label')
  const submit = () => form.props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  const snapshot = () => normalizeMinionPlanning(journal, research, requests.at(-1).options.overrides)
  assert.equal(valueOf(view.control('quality')), 0)
  assert.equal(valueOf(view.control('gem-quality-slider')), 0)
  assert.equal(view.control('gem-quality-slider').props.min, '0')
  assert.equal(view.control('gem-quality-slider').props.max, '23')
  assert.equal(view.control('gem-quality-slider').props.step, '1')
  assertAbsent(corruptionLabel())
  assert.ok(snapshot().groups.every(g => g.inputs.quality.value === 0))
  const before = requests.length
  slide('20')
  assert.equal(valueOf(view.control('quality')), 20)
  assert.equal(requests.length, before, 'Editing stays a draft')
  submit()
  assert.equal(JSON.parse(items.get(savedInputsKey)).quality, 20)
  assert.ok(snapshot().groups.every(g => g.inputs.quality.value === 20 && g.inputs.quality.kind === 'assumed'))
  for (const value of ['-1', '7.5', '20.5']) {
    edit(value)
    assert.equal(valueOf(view.control('quality')), Number(value), 'Invalid drafts remain visible for correction')
    assertAbsent(view.control('gem-quality-slider'), 'The slider must not round or clamp an invalid draft')
    assertAbsent(corruptionLabel(), 'Fractional quality must not receive a corruption label')
    submit()
    assert.equal(JSON.parse(items.get(savedInputsKey)).quality, 20, 'Invalid quality cannot replace saved inputs')
    assert.equal(requests.length, before + 1)
    assert.match(text(view.nodes().find(node => node.props?.role === 'alert')), /common gem quality/)
  }
  edit('')
  submit()
  assert.ok(snapshot().groups.every(g => g.inputs.quality.value === 0), 'Blank restores the shared default')
  assert.equal(valueOf(view.control('quality')), 0)
  assert.equal(valueOf(view.control('gem-quality-slider')), 0)
  for (const quality of [21, 22, 23]) {
    slide(String(quality))
    assert.equal(valueOf(view.control('quality')), quality)
    assert.match(text(corruptionLabel()), /Corrupt \/ bonus/)
    assert.equal(view.control('gem-quality-slider').parent.props.classList['is-corrupted'], true)
    submit()
    assert.ok(snapshot().groups.every(g => g.inputs.quality.value === quality))
  }
  edit('35')
  assertAbsent(view.control('gem-quality-slider'), 'Higher bonus quality is not clamped to the slider')
  assertAbsent(corruptionLabel(), 'Quality above the supported corruption range is not labeled corrupted')
  submit()
  assert.equal(JSON.parse(items.get(savedInputsKey)).quality, 35)
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(valueOf(view.control('quality')), 35)
  assertAbsent(view.control('gem-quality-slider'))
  view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
  assert.equal(valueOf(view.control('quality')), 0)
  assert.equal(valueOf(view.control('gem-quality-slider')), 0)
  assertAbsent(corruptionLabel())
})

test('Warrior effective level is controlled from the Minion pool, saved and preserved across legacy saves', async t => {
  const { items } = browserStorage(t)
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const edit = (name, value) => view.control(name).props.onInput(inputEvent(String(value)))
  const click = name => view.control(name).props.onClick()
  const submit = (save = false) => view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const level = () => prepareMinionComparison(journal, research, requests.at(-1).options).snapshot.groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value
  const warriorControl = () => view.nodes().find(n => n.props?.['data-level-control'] === 'warrior')
  const warriorReadout = () => text(warriorControl())
  assertAbsent(view.control('warrior-follow-common'), 'Old Warrior follow checkbox is removed')
  assertAbsent(view.control('warrior-level-slider'), 'Old Warrior slider is removed')
  assertAbsent(view.control('warrior-level'), 'Old Warrior number input is removed')
  assert.ok(view.control('warrior-level-custom'), 'Fresh setups show Warrior on auto by default')
  assert.match(warriorReadout(), /Lv 8 auto/)
  assertAbsent(view.control('warrior-level-reset'))
  assertAbsent(view.control('reset-all-levels'))

  // Increase Warrior from 7 to 12 via pool stepper (sets sceptre printed level 12).
  for (let i = 0; i < 5; i++) click('warrior-level-increase')
  edit('effective-level', 15)
  edit('gem-level-bonus', 4)
  assert.match(warriorReadout(), /Sceptre Lv 12/)
  assertAbsent(view.control('warrior-level-custom'))
  assert.ok(view.control('warrior-level-reset'))
  assert.ok(view.control('reset-all-levels'))
  assert.equal(level(), 8, 'Edits stay drafts until applied')
  submit(true)
  assert.equal(level(), 16, 'The shared + Minion skill levels adds on top of Warrior sceptre level (12 + 4 = 16)')
  assert.equal(JSON.parse(items.get(savedInputsKey)).warrior_follows_common_level, false)
  assert.equal(JSON.parse(items.get(savedInputsKey)).warrior_sceptre_level, 12)
  assert.equal(JSON.parse(items.get(savedInputsKey)).groups?.warrior?.effective_level, undefined)

  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.match(warriorReadout(), /Sceptre Lv 12/)
  assert.ok(view.control('warrior-level-reset'))

  // Legacy saves without warrior_follows_common_level (pre-v2, no version marker) retain their former calculated Warrior level once via one-time migration.
  items.delete(savedInputsVersionKey)
  view = await reloadSavedInputs(t, view, items, { effective_level: 8, gem_level_bonus: 4, groups: { warrior: { summoned: false, presence: { present: .8 }, base_spirit: [3, 3] } } }, WorkerClass)
  assert.match(warriorReadout(), /Sceptre Lv 8/, 'Legacy restore migrates final 12 with +4 bonus once to Sceptre Lv 8')
  assert.equal(level(), 12, 'Migrated legacy Warrior retains exact effective level 12 on restore')
  edit('effective-level', 9)
  edit('gem-level-bonus', 2)
  submit()
  assert.equal(level(), 10, 'Subsequent bonus edit updates migrated Sceptre Lv 8 + 2 = 10')
  assert.equal(requests.at(-1).options.overrides.warrior_sceptre_level, 8)
  assert.deepEqual(requests.at(-1).options.overrides.groups.warrior, { summoned: false, presence: { present: .8 }, base_spirit: [3, 3] })

  // Step down to Sceptre Lv 1 and verify decrease disables at 1 (effective 1 + 2 = 3).
  for (let i = 0; i < 7; i++) click('warrior-level-decrease')
  assert.match(warriorReadout(), /Sceptre Lv 1/)
  assert.equal(view.control('warrior-level-decrease').props.disabled, true)
  submit(true)
  assert.equal(level(), 3)

  // Unrepresentable legacy final save (pre-v2, effective_level 1 <= gem_level_bonus 2) stays final Lv 1 and never silently gains levels.
  items.delete(savedInputsVersionKey)
  view = await reloadSavedInputs(t, view, items, { effective_level: 7, gem_level_bonus: 2, warrior_follows_common_level: false, groups: { warrior: { effective_level: 1 } } }, WorkerClass)
  assert.match(warriorReadout(), /Lv 1/)
  assert.doesNotMatch(warriorReadout(), /Sceptre/)
  assert.equal(level(), 1, 'Legacy final Warrior Lv 1 with +2 bonus never silently bumps to Lv 3')

  // Legacy saves with unsupported positive level 41 still load cleanly and can be stepped back into range or reset.
  view = await reloadSavedInputs(t, view, items, { effective_level: 7, warrior_follows_common_level: false, groups: { warrior: { effective_level: 41 } } }, WorkerClass)
  assert.ok(prepareMinionComparison(journal, research, requests.at(-1).options).snapshot.groups.find(g => g.id === 'warrior').missing.includes('supported effective level 1–40'))
  assert.ok(view.control('reset-all-levels'), 'Reset all levels is available for legacy unsupported level')
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  assert.match(warriorReadout(), /Lv 41/)
  assert.equal(view.control('warrior-level-increase').props.disabled, true)
  click('warrior-level-decrease')
  assert.match(warriorReadout(), /Sceptre Lv 20/)

  view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
  assert.ok(view.control('warrior-level-custom'))
  assert.match(warriorReadout(), /Lv 8 auto/)
  assert.equal(level(), 8)
  assert.equal(items.has(savedInputsKey), false)
})

test('Warrior auto/custom pool control persists, exports, restores and agrees with worker and CLI levels', async t => {
  const saved = { spirit: 50, free_warriors_from_sceptre: 2, effective_level: 10, gem_level_bonus: 3, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, s.id === 'warrior' ? { effective_level: 8, presence: { present: .8 } } : { summoned: false }])) }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const edit = (name, value) => view.control(name).props.onInput(inputEvent(value))
  const click = name => view.control(name).props.onClick()
  const submit = () => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  const warriorReadout = () => text(view.nodes().find(n => n.props?.['data-level-control'] === 'warrior'))

  assertAbsent(view.control('warrior-level-custom'), 'Existing saves without follow flag remain manual/custom')
  assert.match(warriorReadout(), /Sceptre Lv 5/, 'Legacy final Lv 8 with +3 bonus migrates once to Sceptre Lv 5 (effective Lv 8)')
  click('warrior-level-reset')
  assert.ok(view.control('warrior-level-custom'), 'Reset puts Warrior back on auto')
  assert.match(warriorReadout(), /Lv 13 auto/)
  edit('effective-level', 11)
  assert.match(warriorReadout(), /Lv 14 auto/)
  edit('gem-level-bonus-slider', 2)
  assert.match(warriorReadout(), /Lv 13 auto/)
  assert.equal(requests.length, 1, 'Pool level edits remain drafts')

  // Clicking the auto label locks the current sceptre base level (13 - 2 = 11) as custom, keeping effective Lv 13.
  click('warrior-level-custom')
  edit('effective-level', 10)
  assert.match(warriorReadout(), /Sceptre Lv 11/, 'Locking custom retains Sceptre Lv 11 (effective 11 + 2 = 13)')
  assert.ok(view.control('warrior-level-reset'))
  click('warrior-level-reset')
  submit()
  let inputs = JSON.parse(items.get(savedInputsKey))
  assert.equal(inputs.warrior_follows_common_level, true)
  assert.deepEqual(inputs.groups.warrior, { effective_level: 12, presence: { present: .8 } })

  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.ok(view.control('warrior-level-custom'))
  assert.match(warriorReadout(), /Lv 12 auto/)
  const summary = view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')
  assert.match(text(summary), /Skeletal Warrior · Effective level12/)

  const blobs = []
  t.mock.method(URL, 'createObjectURL', blob => { blobs.push(blob); return 'blob:follow-test' })
  t.mock.method(URL, 'revokeObjectURL', () => {})
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({ click() {} }) } })
  t.after(() => { if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument); else delete globalThis.document })
  for (const format of ['json', 'yaml']) {
    await view.control(`export-planning-${format}`).props.onClick()
    assert.equal(blobs.at(-1).type, format === 'json' ? 'application/json' : 'application/yaml')
    assert.deepEqual(parse(await blobs.at(-1).text()), inputs)
  }

  view = await reloadSavedInputs(t, view, items, { ...inputs, effective_level: 8, groups: { ...inputs.groups, warrior: { ...inputs.groups.warrior, effective_level: 1 } } }, WorkerClass)
  assert.match(warriorReadout(), /Lv 10 auto/, 'A saved stale absolute level cannot override follow mode')
  submit()
  inputs = JSON.parse(items.get(savedInputsKey))
  const request = requests.at(-1), response = await runWorker(request)
  assert.ok(response.result, response.error)
  const warrior = response.result.rows[0].candidate.units.find(u => u.damage_profile === 'warrior')
  assert.equal(warrior.effective_level, 10)
  assert.equal(warrior.free_count, 2)
  assert.ok(warrior.count > warrior.free_count)
  const manual = compareMinionOptions(journal, research, { ...request.options, overrides: { ...inputs, warrior_follows_common_level: false } })
  assert.deepEqual(response.result.reference, manual.reference)
  assert.deepEqual(response.result.rows.map(r => r.candidate.metrics), manual.rows.map(r => r.candidate.metrics))
  workers.at(-1).onmessage({ data: response })
  const writes = [], previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.match(writes[0], /Skeletal Warrior · level 10/)
  assert.doesNotMatch(writes[0], /;/)

  const directory = mkdtempSync(join(tmpdir(), 'poe2-follow-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify({ ...inputs, groups: { ...inputs.groups, warrior: { ...inputs.groups.warrior, effective_level: 1 } } }))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /warrior\.effectiveLevel=10/)
  for (const [i, row] of response.result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ') || 'none'}`))

  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.ok(view.control('warrior-level-custom'))
  assert.match(warriorReadout(), /Lv 8 auto/)
  assert.equal(items.has(savedInputsKey), false)
  edit('effective-level', 10)
  edit('gem-level-bonus', 3)
  assert.match(warriorReadout(), /Lv 13 auto/, 'Reset restores following both shared controls')
})

test('reverted Warrior defaults keep unchanged searches and saved status', async t => {
  browserStorage(t)
  const requests = []
  const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
  const click = name => view.control(name).props.onClick()
  const save = () => view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  const pending = () => view.nodes().some(node => node.props?.class === 'floating-action-bar')
  assert.equal(view.nodes().some(node => node.type === 'p' && text(node) === 'Compare or Save inputs to apply the current overrides.'), false, 'Old stale-results notice is replaced by the floating action bar')
  for (const visit of ['fresh visit', 'after reset']) {
    click('warrior-level-custom')
    save()
    const before = requests.length
    click('warrior-level-increase')
    assert.equal(pending(), true)
    click('warrior-level-decrease')
    assert.equal(pending(), false, `${visit}: returning to the saved custom level clears the notice`)
    save()
    assert.equal(requests.length, before, `${visit}: saving equal values keeps the current search`)
    if (visit === 'fresh visit') view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
  }
})

test('common engraving slider and numeric entry share drafts, preserve saved values and reset inputs', async t => {
  const { items } = browserStorage(t)
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const edit = (name, value) => view.control(name).props.onInput(inputEvent(String(value)))
  const submit = () => view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  const level = id => normalizeMinionPlanning(journal, research, requests.at(-1).options.overrides).groups.find(g => g.id === id).inputs.effectiveLevel.value
  const settings = view.nodes().find(node => node.type === 'details' && node.children.some(child => child.type === 'summary' && text(child) === 'Per-skill settings'))
  assertAbsent(settings, 'No settings disclosure when all modeled qualities are known')
  for (const skill of research.planning_catalog.skills.filter(s => s.id !== 'warrior')) assertAbsent(view.control(`${skill.id}-level`), 'Only weapon Warriors have a separate level control')
  for (const skill of research.planning_catalog.skills) assertAbsent(view.control(`${skill.id}-utility`), 'Support choices are automatic')
  assert.equal(view.control('gem-level-slider').props.type, 'range')
  assert.equal(view.control('gem-level-slider').props.min, '1')
  assert.equal(view.control('gem-level-slider').props.max, '20')
  assert.equal(view.control('gem-level-slider').props.step, '1')
  assert.equal(valueOf(view.control('gem-level-slider')), 7)
  edit('gem-level-slider', 8)
  assert.equal(valueOf(view.control('effective-level')), 8)
  assert.deepEqual(requests.at(-1).options.overrides, defaultInputs, 'Editing is a draft until Compare')
  submit()
  assert.equal(level('frost-mage'), 9)
  assert.equal(level('warrior'), 9)
  edit('effective-level', 9)
  assert.equal(valueOf(view.control('gem-level-slider')), 9)
  submit()
  assert.equal(level('warrior'), 10)
  assert.equal(level('frost-mage'), 10)
  edit('gem-level-bonus', 0)
  edit('effective-level', 10)
  submit()
  const levelTen = normalizeMinionPlanning(journal, research, requests.at(-1).options.overrides)
  assert.equal(level('frost-mage'), 10)
  assert.equal(levelTen.groups.find(g => g.id === 'frost-mage').eligible, true)
  assert.deepEqual(levelTen.groups.find(g => g.id === 'frost-mage').inputs.baseSpirit.value, [43, 43])
  edit('effective-level', '')
  submit()
  assert.equal(level('frost-mage'), 10, 'Blank is rejected and leaves the applied level unchanged')
  assert.equal(level('warrior'), 10)
  assert.match(text(view.nodes().find(node => node.props?.role === 'alert')), /Gem level is required/)
  assert.equal(view.control('effective-level').props.required, true)
  view = await reloadSavedInputs(t, view, items, { effective_level: 8, groups: { warrior: { effective_level: 9, quality: 10 } } }, WorkerClass)
  assert.equal(valueOf(view.control('effective-level')), 8)
  submit()
  assert.equal(level('warrior'), 9)
  assert.equal(level('frost-mage'), 8)
  edit('effective-level', 10)
  assert.equal(level('warrior'), 9, 'A common-level edit stays a draft until Compare')
  submit()
  assert.equal(level('warrior'), 9)
  assert.equal(level('frost-mage'), 10)
  assert.equal(requests.at(-1).options.overrides.warrior_sceptre_level, 9, 'Restore drops legacy quality and common edits preserve the migrated Warrior sceptre level')
  assert.equal(requests.at(-1).options.overrides.groups?.warrior, undefined)
  const outsideCoverage = { effective_level: 20, gem_level_bonus: 21, groups: { warrior: { effective_level: 7 }, 'frost-mage': { effective_level: 8 } } }
  view = await reloadSavedInputs(t, view, items, outsideCoverage, WorkerClass)
  const common = view.control('effective-level')
  assert.equal(common.props.max, '20', 'Common engraving level input is strictly bounded to 1–20')
  assert.equal(view.control('sidebar-gem-level')?.props.max, '20', 'Sidebar engraving level input is strictly bounded to 1–20')
  submit()
  assert.deepEqual(requests.at(-1).options.overrides, { ...defaultBudget, spirit: 100, effective_level: 20, gem_level_bonus: 21, groups: { warrior: { effective_level: 7 }, 'frost-mage': { effective_level: 8 }, hound: { unlocked: true } } })
  assert.equal(level('frost-mage'), 8)
  const snapshot = normalizeMinionPlanning(journal, research, outsideCoverage)
  assert.ok(snapshot.groups.find(g => g.id === 'lightning-wraith').missing.includes('supported effective level 1–40'))
  assert.equal(valueOf(view.control('gem-level-bonus')), 21, 'A saved bonus beyond the slider is preserved')
  assertAbsent(view.control('gem-level-bonus-slider'), 'The bonus slider cannot misrepresent an out-of-range saved bonus')
  submit()
  assert.equal(requests.at(-1).options.overrides.gem_level_bonus, 21)
  edit('gem-level-bonus', 0)
  edit('effective-level', 20)
  assert.equal(valueOf(view.control('gem-level-slider')), 20)
  edit('gem-level-slider', 1)
  assert.equal(valueOf(view.control('effective-level')), 1)
  edit('gem-level-slider', 20)
  assert.equal(valueOf(view.control('effective-level')), 20)
  const previous = requests.length
  for (const value of [0, -1, 1.5, 21]) {
    edit('effective-level', value)
    assert.equal(valueOf(view.control('effective-level')), value, 'Invalid drafts remain visible for correction')
    assertAbsent(view.control('gem-level-slider'), 'The slider must not round or clamp an invalid draft')
    submit()
    assert.equal(requests.length, previous, 'Invalid drafts retain the prior applied inputs')
    assert.match(text(view.nodes().find(node => node.props?.role === 'alert')), /Invalid .*shared effective level/)
  }
  view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
  assert.equal(valueOf(view.control('effective-level')), 7)
  assert.equal(valueOf(view.control('gem-level-slider')), 7)
  assert.deepEqual(requests.at(-1).options.overrides, defaultInputs)
  assert.equal(level('frost-mage'), 8)
  edit('effective-level', 10)
  submit()
  assert.deepEqual(requests.at(-1).options.overrides, { ...defaultInputs, effective_level: 10, groups: { warrior: { effective_level: 11 } } })
  assert.deepEqual(requests.at(-1).journal, defaultPublicJournal)
  const warrior = normalizeMinionPlanning(requests.at(-1).journal, research, requests.at(-1).options.overrides).groups.find(g => g.id === 'warrior')
  assert.equal(warrior.inputs.effectiveLevel.value, 11)
  assert.equal(warrior.eligible, true)
})

test('shared gem bonus saves, restores, uses saved defaults and never unlocks Reavers', async t => {
  const saved = { effective_level: 7, gem_level_bonus: 2 }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const slider = () => view.control('gem-level-bonus-slider')
  const edit = value => view.control('gem-level-bonus').props.onInput(inputEvent(value))
  const slide = value => slider().props.onInput(inputEvent(value))
  const submit = (save = false) => view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : 'compare' } })
  const snapshot = () => prepareMinionComparison(journal, research, requests.at(-1).options).snapshot
  assert.equal(valueOf(view.control('gem-level-bonus')), 2)
  assert.equal(slider().props.min, '0')
  assert.equal(slider().props.max, '10')
  assert.equal(slider().props.step, '1')
  assert.equal(valueOf(slider()), 2)
  assert.ok(snapshot().groups.every(g => g.inputs.effectiveLevel.value === 9))
  assert.equal(snapshot().groups.find(g => g.id === 'reaver').eligible, false)
  slide('3')
  assert.equal(valueOf(view.control('gem-level-bonus')), 3)
  assert.equal(requests.at(-1).options.overrides.gem_level_bonus, 2, 'Bonus edits stay drafts until Compare')
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).gem_level_bonus, 3)
  assert.ok(snapshot().groups.filter(g => g.id !== 'warrior').every(g => g.inputs.effectiveLevel.value === 10))
  assert.equal(snapshot().groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, 10, 'Migrated Warrior sceptre level 7 + new bonus 3 scores as 10')
  assert.equal(snapshot().groups.find(g => g.id === 'reaver').eligible, false)
  edit('')
  assert.equal(valueOf(slider()), 3, 'A blank field keeps the slider on the saved bonus')
  submit()
  assert.equal(requests.at(-1).options.overrides.gem_level_bonus, 3, 'Blank uses the saved bonus')
  edit('-1')
  const before = requests.length
  submit(true)
  assert.equal(requests.length, before)
  assert.equal(JSON.parse(items.get(savedInputsKey)).gem_level_bonus, 3)
  assert.match(text(view.nodes().find(node => node.props?.role === 'alert')), /gem level bonus/)
  edit('1')
  assert.equal(valueOf(slider()), 1, 'Numeric edits update the slider')
  slide('0')
  submit(true)
  edit('')
  submit()
  assert.equal(requests.at(-1).options.overrides.gem_level_bonus, 0, 'Saved zero wins over other defaults')
  slide('10')
  assert.equal(valueOf(view.control('gem-level-bonus')), 10)
  submit()
  assert.equal(requests.at(-1).options.overrides.gem_level_bonus, 10)
  assert.ok(snapshot().groups.filter(g => g.id !== 'warrior').every(g => g.inputs.effectiveLevel.value === 17), 'Slider values do not clamp effective combat levels to modeled coverage')
  assert.equal(snapshot().groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, 17, 'Migrated Warrior sceptre level 7 + bonus 10 scores as 17')
  edit('11')
  assert.equal(valueOf(view.control('gem-level-bonus')), 11)
  assertAbsent(slider(), 'A custom bonus beyond the slider stays numeric without clamping')
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).gem_level_bonus, 11)
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(valueOf(view.control('gem-level-bonus')), 11)
  assertAbsent(slider())
  edit('')
  assertAbsent(slider(), 'Blank retains an out-of-range saved bonus')
  submit()
  assert.equal(requests.at(-1).options.overrides.gem_level_bonus, 11)
  view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
  assert.equal(valueOf(slider()), 1)
  assert.equal(requests.at(-1).options.overrides.gem_level_bonus, 1)
  assert.equal(items.has(savedInputsKey), false)
})


test('failed worker requests stop immediately and search restarts discard old worker handlers', async t => {
  const workers = []
  const view = await clientView(t, class {
    constructor() { this.terminated = false; workers.push(this) }
    postMessage(request) { this.request = request; throw new Error('Request could not be cloned') }
    terminate() { this.terminated = true }
  })
  assert.equal(workers.length, 1)
  assert.equal(workers[0].terminated, true)
  assert.match(text(view.nodes().find(node => node.props?.role === 'alert')), /Request could not be cloned/)
  const old = workers[0]
  view.control('spirit').props.onInput(inputEvent('101'))
  view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  assert.equal(workers.length, 2)
  assert.equal(workers[1].request.options.overrides.spirit, 101)
  assert.equal(workers[1].terminated, true)
  assert.equal(old.onmessage, null)
  assert.equal(old.onerror, null)
  assert.equal(old.onmessageerror, null)
  view.dispose()
  assert.equal(workers[1].onmessage, null)
  assert.equal(workers[1].onerror, null)
  assert.equal(workers[1].onmessageerror, null)
})

test('worker completion handles every response/failure and restarts clear earlier results', async t => {
  const workers = []
  const view = await clientView(t, class {
    constructor() { this.terminated = false; workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() { this.terminated = true }
  })
  const status = () => view.nodes().find(node => node.props?.['aria-busy'] !== undefined)
  const alert = () => view.nodes().find(node => node.props?.role === 'alert')
  let nextSpirit = 101
  const trigger = (spirit = nextSpirit++) => {
    view.control('spirit').props.onInput(inputEvent(String(spirit)))
    view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  }
  const failures = [
    [worker => worker.onmessage({ data: { error: 'No feasible request' } }), /No feasible request/],
    [worker => worker.onerror(), /The comparison worker failed/],
    [worker => worker.onmessageerror(), /The comparison result could not be read/],
  ]
  for (const [complete, message] of failures) {
    const worker = workers.at(-1)
    assert.equal(status().props['aria-busy'], true)
    complete(worker)
    assert.equal(status().props['aria-busy'], false)
    assert.equal(worker.terminated, true)
    assert.match(text(alert()), message)
    trigger()
    assertAbsent(alert())
    assert.equal(worker.onmessage, null)
  }
  trigger(40)
  const worker = workers.at(-1)
  worker.onmessage({ data: { result: compareMinionOptions(worker.request.journal, worker.request.research, worker.request.options) } })
  assert.equal(worker.terminated, false, 'Completed worker stays warm for reuse')
  assert.equal(worker.onmessage, null, 'Idle warm worker clears active handlers')
  assert.equal(status().props['aria-busy'], false)
  assert.ok(view.nodes().some(node => node.props?.['data-candidate-id']))
  trigger(45)
  assert.equal(workers.at(-1), worker, 'Restart after completion reuses the warm worker')
  assert.equal(status().props['aria-busy'], true)
  assert.equal(view.nodes().some(node => node.props?.['data-candidate-id']), false)
  view.dispose()
  assert.equal(worker.terminated, true)
  assert.equal(worker.onmessage, null)
})

test('saved inputs cannot restore removed support locks', async t => {
  const { items } = browserStorage(t)
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  for (const [field, value] of [['preserve_utility', true], ['required_supports', ['Muster']], ['forbidden_supports', ['Cold Attunement']]]) {
    const planning = { groups: { 'frost-mage': { [field]: value } } }
    view = await reloadSavedInputs(t, view, items, planning, WorkerClass)
    assert.match(text(view.nodes().find(node => node.props?.role === 'alert')), /Unsupported group frost-mage field/)
    assert.deepEqual(requests.at(-1).options.overrides, defaultInputs)
  }
})

test('minion tints ignore transparent and dark pixels, reuse image samples, and never sample support icons', async t => {
  let worker
  const view = await clientView(t, class {
    constructor() { worker = this }
    postMessage() {}
    terminate() {}
  })
  worker.onmessage({ data: { result: compareMinionOptions(journal, research, { overrides }) } })
  const images = view.nodes().filter(node => node.type === 'img')
  const sample = images.find(node => node.props.onLoad)
  assert.ok(sample)
  assert.ok(images.some(node => !node.props.onLoad), 'Support icons have no minion-tint handler')
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  let samples = 0
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({
    getContext: () => ({
      drawImage() { samples++ },
      getImageData: () => ({ data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 255]) }),
    }),
  }) } })
  t.after(() => { if (documentDescriptor) Object.defineProperty(globalThis, 'document', documentDescriptor); else delete globalThis.document })
  const colors = []
  const image = { src: '/icon-tint-fixture.webp', closest: selector => {
    assert.equal(selector, '[data-minion]')
    return { style: { setProperty: (key, value) => colors.push([key, value]) } }
  } }
  sample.props.onLoad({ currentTarget: image })
  sample.props.onLoad({ currentTarget: image })
  assert.equal(samples, 1)
  assert.deepEqual(colors, [['--card-tint', 'rgb(255 0 0)'], ['--card-tint', 'rgb(255 0 0)']])
})

test('worker, rendered proposals and CLI agree for all encounter/case contexts without journal writes', async t => {
  const view = await views(t)
  const before = JSON.stringify({ journal, research, overrides })
  for (const [metric, selectedCase] of [['averageDps', 'default'], ['singleTarget', 'conservative'], ['multipleMobs', 'reducedUptime'], ['averageDps', 'rangedDowntime'], ['singleTarget', 'equalUptime']]) {
    const options = { metric, case: selectedCase, overrides: { ...overrides, groups: { ...overrides.groups, warrior: { ...overrides.groups.warrior, presence: selectedCase === 'default' ? { present: 0 } : { present: .8, acting: .6 } }, hound: { ...overrides.groups.hound, presence: { present: .8, acting: .5 } } }, combat: { freeze_threshold: 2093.5, freeze_window: 4.5, pack_formation: selectedCase === 'default' ? 'compact' : 'spread', pierce_followthrough: true, unknown_pack_coverage: 'all' }, target: { life: 100000.5 } } }
    const response = await runWorker({ journal, research, options })
    assert.ok(response.result, response.error)
    const result = response.result
    assert.deepEqual(stable(result), stable(compareMinionOptions(journal, research, options)))
    assert.equal(result.rows.length, 10)
    assert.ok(result.snapshot.groups.every(g => g.inputs.supportSockets.value === 4))
    for (const row of result.rows) {
      assert.ok(row.candidate.allocations.every(a => a.supports.length <= 4))
    }
    assert.ok(result.rows.some(row => row.candidate.allocations.some(a => a.group === 'hound')), 'Common quality completes the explicitly enabled Hound')
    const html = render(() => view.GeneratedResults({ result }))
    assert.match(html, /Reach &(?:amp;)? action timing/)
    assert.match(html, /Raw actor range is a weapon field/)
    assert.match(html, /Firing distance and travel remain unscored/)
    for (const { skill } of result.snapshot.groups) for (const entry of minionDeliveryDetails(result.snapshot.catalog, skill)) {
      assert.ok(html.includes(entry.text))
      assert.ok(html.includes(`href="${entry.source}"`))
    }
    for (const row of result.rows) for (const a of row.candidate.allocations) assert.ok(html.includes(minionActionSummary(result.snapshot.groups.find(g => g.id === a.group).skill, a.supports)))
    const iconPaths = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map(m => m[1])
    assert.equal(iconPaths.length, result.rows.reduce((n, row) => n + row.candidate.units.length + row.candidate.allocations.reduce((n, a) => n + 1 + a.supports.length, 0), 0), 'Minions and filled support slots have icons; empty slots do not')
    for (const path of new Set(iconPaths)) {
      assert.match(path, /^\/icons\/[a-z-]+\.webp$/)
      assert.equal(readFileSync(new URL(`./public${path}`, import.meta.url)).toString('ascii', 8, 12), 'WEBP', 'Icons are bundled locally')
    }
    assert.match(html, /exact support search/)
    assert.match(html, /Raw minion HP pool/)
    assert.match(html, /Available minion HP pool/)
    assert.match(html, /DPS \/ Durability scores/)
    assert.doesNotMatch(html, /class="army-code"/)
    assert.match(html, /<span class="army-score-label">Score<\/span>/)
    assert.doesNotMatch(html, /"present":\s*[\d.]+|"acting":\s*[\d.]+|frost-mage\.presence:|warrior\.presence:/)
    assert.match(html, /Omitted presence assumes 100%\. Omitted ability follows presence/)
    assert.match(html, selectedCase === 'default' ? /present 0%, able to act 0%/ : /present 80%, able to act 60%/)
    assert.match(html, /Configured reviving types retain Muster credit while dead/)
    assert.doesNotMatch(html, /no Muster type|Zero-present groups provide no type bonus|positive-present/)
    for (const row of result.rows) {
      assert.equal(row.capacity.available, row.candidate.metrics.durability)
      assert.ok(row.capacity.raw >= row.capacity.available)
    }
    assert.match(html, /First Freeze · one target/)
    assert.match(html, /Freeze threshold 2093\.5 for boss and pack ·/, 'Show the actual calibration without rounding it, shared by boss and pack when supplied')
    assert.match(html, /not Freeze uptime/)
    assert.match(html, /4\.5s declared window/)
    assert.match(html, /Life limits the window to estimated kill time/)
    assert.match(html, /Life 100000\.5/)
    assert.match(html, /First Freeze · average pack target/)
    assert.match(html, /Timely control/)
    assert.match(html, /Patch 1\.0\.0/)
    assert.match(html, /low confidence/)
    assert.match(html, /high confidence/)
    assert.match(html, /Details for theorycrafters/)
    assert.doesNotMatch(html, /Assumptions &(?:amp;)? evidence/)
    assert.match(html, /Source ↗/)
    assert.match(html, /Numeric supports determine ranking\. Utility fills spare slots afterward\. Its benefits are unscored\./)
    if (result.rows.some(row => row.utilitySupports.length)) assert.match(html, /Utility suggestions \(unscored\)/)
    assert.equal((html.match(/data-candidate-id=/g) ?? []).length, 10)
    assert.equal(new Set([...html.matchAll(/data-candidate-id="([^"]+)"/g)].map(m => m[1])).size, 10)
    const supportLists = [...html.matchAll(/<ul class="generated-supports" aria-label="([^"]+)"[^>]*>([\s\S]*?)<\/ul>/g)]
    assert.equal(supportLists.length, result.rows.reduce((n, row) => n + row.candidate.allocations.length, 0))
    assert.ok(supportLists.every(([, , slots]) => (slots.match(/<li[ >]/g) ?? []).length === 4), 'Warriors and all other groups show four slots')
    let offset = 0
    for (const row of result.rows) {
      for (const [, label, slots] of supportLists.slice(offset, offset + row.candidate.allocations.length)) {
        const allocation = row.candidate.allocations.find(a => `${result.snapshot.groups.find(g => g.id === a.group).skill.name} proposed supports` === label)
        const displayed = [...slots.matchAll(/<li([^>]*)>([\s\S]*?)<\/li>/g)].map(([, attributes, contents]) => ({ attributes, name: contents.replace(/<[^>]*>/g, '') }))
        assert.deepEqual(displayed.filter(s => s.name !== 'Empty slot').map(s => s.name).sort(), [...allocation.supports].sort(), 'Alignment preserves every proposed support')
        for (const slot of displayed) assert.equal(slot.attributes.match(/data-attribute="([^"]+)"/)?.[1], result.snapshot.catalog.supports.find(s => s.name === slot.name)?.attribute, 'Support colors follow the displayed support; empty slots stay neutral')
      }
      offset += row.candidate.allocations.length
    }
    assert.equal(supportLists.reduce((n, [, , slots]) => n + (slots.match(/Empty slot/g) ?? []).length, 0), result.rows.reduce((n, row) => n + row.candidate.allocations.reduce((n, a) => n + 4 - a.supports.length, 0), 0))
    for (const row of result.rows) {
      assert.ok(html.includes(`data-score="${row.fitScore}"`))
      assert.ok(html.includes(`aria-label="Score ${Math.round(row.fitScore * 10) / 10} out of 100"`), 'Only presentation rounds the ordering score')
      assert.ok(html.includes(new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(row.candidate.metrics.damage[metric])))
      for (const allocation of row.candidate.allocations) for (const support of allocation.supports) assert.ok(html.includes(support))
    }
    assert.match(html, /Feeding Frenzy II/)
    if (result.rows.some(row => row.candidate.allocations.some(a => a.supports.includes('Muster')))) assert.match(html, /Muster \+14%/)
    assert.doesNotMatch(html, /Retained utility:|Dropped utility:/)
    assert.doesNotMatch(html, /Gem cuts|Gem coverage|Historical baseline/)
    assert.doesNotMatch(html, /Outside the modeled roster:/)
    assert.match(html, /Hound burning\/ignite aura/)
    assert.doesNotMatch(html, /Changes from|No numeric deltas:/)
    assert.equal((html.match(/name="copy-combination"/g) ?? []).length, result.rows.length)
    assert.doesNotMatch(html, /Every build/)
  }
  const directory = mkdtempSync(join(tmpdir(), 'poe2-ui-planning-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  // The CLI starts from the neutral default journal, so pass the fixture's free Warriors explicitly.
  const cliOverrides = { ...overrides, free_warriors_from_sceptre: journal.current_minions.free_warriors_from_sceptre, bones_of_ullr_efficiency_percent: 25, reservation_efficiency: { passives: [33240, 52971, 10315], custom: [{ id: 'rune', name: 'Declared rune', scope: 'group', group: 'frost-mage', percent: 5.25 }] }, groups: { ...overrides.groups, warrior: { ...overrides.groups.warrior, presence: { present: 0 } }, hound: { ...overrides.groups.hound, unlocked: true, presence: { present: .5, acting: .25 } } }, combat: { uptime_basis: 'encounter', warrior_attack_uptime: 0, freeze_window: 4.5 }, target: { life: 100000.5 } }
  writeFileSync(path, JSON.stringify(cliOverrides))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  const { result } = await runWorker({ journal, research, options: { overrides: cliOverrides } })
  assert.equal(result.snapshot.resources.reservationModifiers[0].percent, 25)
  assert.match(cli, /Bones of Ullr: 25% undead reservation efficiency/)
  for (const line of reservationSummary(result.snapshot)) assert.ok(cli.includes(line))
  for (const g of result.snapshot.groups) assert.ok(cli.includes(reservationGroupSummary(result.snapshot, g)))
  assert.match(cli, /Reach and action timing metadata: patch 1\.0\.0,/)
  for (const { skill } of result.snapshot.groups) for (const entry of minionDeliveryDetails(result.snapshot.catalog, skill)) assert.ok(cli.includes(`${entry.label}: ${entry.text}`))
  for (const row of result.rows) for (const a of row.candidate.allocations) assert.ok(cli.includes(minionActionSummary(result.snapshot.groups.find(g => g.id === a.group).skill, a.supports)))
  assert.match(render(() => view.GeneratedResults({ result })), /Bones of Ullr: 25% undead reservation efficiency/)
  assert.match(cli, /Firing basis: encounter/)
  assert.match(cli, /hound 0\.5 \/ 0\.25/)
  assert.match(cli, /warrior 0 \/ 0/)
  if (result.rows.some(row => row.candidate.allocations.some(a => a.supports.includes('Muster')))) {
    assert.match(cli, /configured Undead reviving type, including selected Undead types with zero living presence/)
  }
  assert.doesNotMatch(cli, /no Muster type|positive-present/)
  assert.match(cli, /Raw capacity/)
  assert.match(cli, /Available capacity/)
  assert.match(cli, /4\.5s declared window/)
  assert.match(cli, /Life 100000\.5/)
  assert.match(cli, /Pack Freeze \(s\/target\)/)
  assert.match(cli, /Control \/100/)
  assert.match(cli, /Raw Freeze maximum is diagnostic, not a control denominator/)
  for (const [i, row] of result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ')}`))
  assert.equal(JSON.stringify({ journal, research, overrides }), before)
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('minions with the most shared supports come first and align common prefixes without changing proposals', async t => {
  const view = await views(t)
  const expected = {
    'Skeletal Arsonist': ['Muster', 'Elemental Penetration', 'Feeding Frenzy II', 'Fire Attunement'],
    'Skeletal Frost Mage': ['Muster', 'Elemental Penetration', 'Feeding Frenzy II', 'Cold Attunement'],
    'Lightning Wraith': ['Muster', 'Elemental Penetration', 'Feeding Frenzy II', 'Lightning Attunement'],
    'Skeletal Warrior': ['Muster', 'Brutality II', 'Heavy Swing', 'Minion Mastery'],
  }
  const cases = [
    { spirit: 344, skillGems: 3, supportGems: 16, expected },
    { spirit: 500, skillGems: 3, supportGems: 16, expected },
  ]
  for (const { spirit, skillGems, supportGems, expected } of cases) {
    const result = compareMinionOptions(journal, research, { overrides: { effective_level: 10, spirit, groups: { sniper: { summoned: false } } } })
    result.rows = result.rows.slice(0, 1)
    const before = structuredClone(result)
    const html = render(() => view.GeneratedResults({ result }))
    const lists = [...html.matchAll(/<ul class="generated-supports" aria-label="([^"]+)"[^>]*>([\s\S]*?)<\/ul>/g)]
    const displayed = Object.fromEntries(lists.map(([, label, slots]) => [label.replace(' proposed supports', ''), [...slots.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map(([, contents]) => contents.replace(/<[^>]*>/g, ''))]))
    assert.deepEqual(displayed, expected)
    assert.deepEqual(Object.keys(displayed), Object.keys(expected), 'Strongest shared pair comes first')
    const heading = html.match(/<h4 class="army-mix">([\s\S]*?)<\/h4>/)[1]
    assert.deepEqual([...heading.matchAll(/data-minion="([^"]+)"/g)].map(([, name]) => name), Object.keys(expected), 'Header follows the expanded lineup order')
    const stats = html.match(/<dl class="generated-stats">([\s\S]*?)<\/dl>/)[1]
    assert.match(stats, new RegExp(`<dt class="sr-only">Skill gems</dt><dd><strong>${skillGems}</strong>`), 'One skill gem per skill, excluding sceptre-granted Warriors')
    assert.match(stats, new RegExp(`<dt class="sr-only">Support gems</dt><dd><strong>${supportGems}</strong>`), 'Repeated supports count once per skill, regardless of summoned copies')
    assert.ok(html.indexOf('<dl class="generated-stats">') > html.lastIndexOf('</details>'), 'Gem costs remain outside the collapsed details')
    assert.deepEqual(result, before, 'Presentation does not mutate supports, scores or candidate identity')
  }
})

test('each combination copies only essential lineup information with independent clipboard feedback', async t => {
  const result = compareMinionOptions(journal, research, { overrides: { ...overrides,
    support_gems_by_level: { 4: 'unlimited' },
    groups: { ...overrides.groups, warrior: { ...overrides.groups.warrior, presence: { present: 0 } } },
    target: { level: 38, armour: 250.5, cold_resistance: -25, fire_resistance: 0, lightning_resistance: 100, life: 100000.5 },
    combat: { warrior_attack_uptime: .75, ranged_firing_uptime: .8, lightning_firing_uptime: .8, shock_uptime: .3, pack_targets: 4, freeze_window: 4.5 },
  } })
  const before = structuredClone(result)
  const workers = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage() {} terminate() {} })
  workers.at(-1).onmessage({ data: { result } })
  const buttons = view.nodes().filter(node => node.props?.name === 'copy-combination')
  assert.equal(buttons.length, result.rows.length)
  const writes = [], pending = Promise.withResolvers()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText(value) { writes.push(value); return pending.promise } } } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
  const status = button => button.parent.children.find(node => node.props?.role === 'status')
  const operation = buttons[0].props.onClick()
  assert.equal(buttons[0].props.disabled, true)
  assert.equal(text(status(buttons[0])), 'Copying…')
  const row = result.rows[0], spirit = row.candidate.resources.spirit
  assert.match(writes[0], /^PoE2 minion combination #1 .* · default\n/)
  assert.ok(writes[0].includes(`Spirit: ${spirit.max} / ${result.snapshot.resources.spirit.value} (${spirit.remaining} spare)`))
  assert.ok(writes[0].includes(`Bones of Ullr: ${result.snapshot.resources.reservationModifiers[0].percent}% undead reservation efficiency`))
  const stats = view.nodes().find(node => node.props?.class === 'generated-stats')
  const gemCounts = stats.children.slice(-2).map(card => text(card.children.find(node => node.type === 'dd').children.find(node => node.type === 'strong')))
  assert.ok(writes[0].includes(`Gems: ${gemCounts[0]} skill gems · ${gemCounts[1]} support gems`), 'Copy includes the displayed setup costs')
  assert.ok(writes[0].includes(`Score: ${Math.round(row.fitScore * 10) / 10}/100`))
  assert.doesNotMatch(writes[0], /\bSafety\b/)
  assert.ok(writes[0].includes(`Average DPS: ${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(row.candidate.metrics.damage.averageDps)}`))
  assert.match(writes[0], /Target: Generic campaign boss \(assumption\).*enemy level 38 \(supplied\).*armour 250\.5.*Cold \/ Fire \/ Lightning -25% \/ 0% \/ 100% · Chaos 0%/)
  assert.match(writes[0], /Combat: 75% melee.*80% ranged.*80% Lightning Wraith firing.*30% assumed Shock.*4 pack targets/)
  assert.match(writes[0], /firing basis: conditional on ability to act/)
  assert.match(writes[0], /Capacity: .*full-count raw \/ .*available/)
  assert.match(writes[0], /present 100% · able to act 100%/)
  assert.match(writes[0], /Skeletal Warrior · level 7 · quality 0% · present 0% · able to act 0%/)
  assert.match(writes[0], /Configured reviving types retain Muster credit while dead/)
  assert.match(writes[0], /Muster: \+14% \(2 types\)/)
  assert.match(writes[0], /Life 100000\.5/)
  assert.ok(writes[0].includes(`Control: ${Math.round(row.controlScore)}/100 · 4.5s declared window`))
  assert.match(writes[0], /Life limits the window to estimated kill time/)
  assert.ok(writes[0].includes(`Muster: +${Math.round((row.candidate.scenario.multiplier - 1) * 100)}%`))
  assert.doesNotMatch(writes[0], /Full details|planningInputs|diagnostics|statistics|https?:|\{|\}/)
  assert.doesNotMatch(writes[0], /;/)
  for (const a of row.candidate.allocations) assert.ok(writes[0].includes(minionActionSummary(result.snapshot.groups.find(g => g.id === a.group).skill, a.supports)))
  // Per-minion share lines add about 110 characters each. Catalog or ID dumps would run to many thousands.
  assert.ok(writes[0].length < 2600, `A summary must not include the catalog or generated IDs (${writes[0].length})`)
  for (const unit of result.rows[0].candidate.units) {
    assert.ok(writes[0].includes(`${unit.count} × ${unit.name} · level ${unit.effective_level} · quality ${unit.quality}%`))
    for (const support of unit.supports) assert.ok(writes[0].includes(support))
  }
  const visible = view.nodes().filter(node => node.props?.class === 'generated-supports').slice(0, row.candidate.units.length)
  assert.deepEqual([...writes[0].matchAll(/^Supports: (.*)$/gm)].map(([, supports]) => supports), visible.map(list => list.children.filter(node => node.type === 'li').map(text).join(' | ')), 'Copied supports follow the visible slot order')
  assert.deepEqual([...writes[0].matchAll(/^\d+ × (.*?) · level/gm)].map(([, name]) => name), visible.map(list => list.props['aria-label'].replace(' proposed supports', '')), 'Copied minions follow the visible lineup order')
  pending.resolve()
  await operation
  assert.equal(buttons[0].props.disabled, false)
  assert.equal(text(status(buttons[0])), 'Copied to clipboard.')
  navigator.clipboard.writeText = async () => { throw new Error('Clipboard denied') }
  await buttons[1].props.onClick()
  assert.equal(text(status(buttons[1])), 'Copy failed. Please try again.')
  assert.equal(text(status(buttons[0])), 'Copied to clipboard.', 'Feedback belongs to its card')
  delete navigator.clipboard
  await buttons[1].props.onClick()
  assert.equal(buttons[1].props.disabled, false, 'Unavailable clipboard stays retryable')
  assert.deepEqual(result, before, 'Copying does not change the proposal or planning inputs')
})

test('per-minion attribution stays inside expanded lineup cards and agrees across worker, Copy and CLI', async t => {
  const planning = { spirit: 90, effective_level: 14, bones_of_ullr_efficiency_percent: 0, attributes: { strength: 50, dexterity: 50, intelligence: 80 }, combat: { shock_uptime: .5 },
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['frost-mage', 'lightning-wraith', 'warrior', 'cleric', 'hound'].includes(s.id) }])) }
  const options = { overrides: planning }
  const response = await runWorker({ journal: defaultPublicJournal, research, options })
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(defaultPublicJournal, research, options)))
  const line = (row, i) => attributionLine(row, i, result.metric)
  const all = result.rows.flatMap(row => row.unitBreakdowns)
  assert.ok(all.some(b => b.group === 'lightning-wraith' && b.enablesShock), 'A firing Lightning Wraith enables assumed Shock')
  assert.ok(all.some(b => b.group === 'cleric' && b.suppliesMusterType && b.damage.averageDps === 0), 'A zero-hit Cleric supplies a Muster type')
  assert.ok(all.filter(b => b.group === 'hound').every(b => !b.suppliesMusterType && !b.enablesShock), 'Infernal Hound never earns either tag')
  const workers = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage() {} terminate() {} })
  workers.at(-1).onmessage({ data: response })
  const ancestors = node => { const list = []; for (let parent = node.parent; parent; parent = parent.parent) list.push(parent); return list }
  const blocks = view.nodes().filter(node => node.props?.class === 'minion-attribution')
  assert.equal(blocks.length, result.rows.reduce((n, row) => n + row.candidate.allocations.length, 0), 'Every lineup minion gets one attribution block')
  for (const block of blocks) {
    const chain = ancestors(block)
    assert.ok(chain.some(node => node.props?.class === 'generated-lineup'), 'Attribution sits in the expanded lineup')
    assert.ok(chain.some(node => node.type === 'details'), 'Attribution sits inside the card disclosure')
    assert.ok(!chain.some(node => node.type === 'summary'), 'Attribution never enters the collapsed header')
  }
  assert.equal(view.nodes().filter(node => node.props?.class === 'army-budget').length, 0, 'Card headers omit duplicate Spirit budget block')
  for (const summary of view.nodes().filter(node => node.type === 'summary' && node.props?.class?.includes('army-heading'))) {
    assert.doesNotMatch(text(summary), /Boss DPS|Pack DPS|Enables assumed Shock|Muster type|capacity|spare/, 'Collapsed headers stay scannable and omit duplicate Spirit block')
  }
  const cards = view.nodes().filter(node => node.type === 'article' && node.props?.class?.includes('generated-card'))
  assert.equal(cards.length, result.rows.length)
  for (const [r, row] of result.rows.entries()) {
    const cardBlocks = blocks.filter(block => ancestors(block).includes(cards[r]))
    assert.deepEqual(cardBlocks.map(block => block.props['data-group']).sort(), row.candidate.allocations.map(a => a.group).sort())
    for (const block of cardBlocks) {
      const i = row.candidate.allocations.findIndex(a => a.group === block.props['data-group'])
      const tags = attributionTags(row.unitBreakdowns[i])
      assert.equal(text(block), attributionSummary(row, i, result.metric) + tags.join(''))
      assert.deepEqual(view.nodes().filter(node => node.props?.class === 'attribution-tag' && ancestors(node).includes(block)).map(text), tags)
      const fill = view.nodes().find(node => node.props?.class === 'attribution-fill' && ancestors(node).includes(block))
      assert.equal(fill.props.style.width, `${Math.round(row.unitBreakdowns[i].damageShare[result.metric] * 1000) / 10}%`)
      assert.doesNotMatch(text(block), /;/)
    }
  }
  const writes = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
  const buttons = view.nodes().filter(node => node.props?.name === 'copy-combination')
  for (const [r, row] of result.rows.entries()) {
    await buttons[r].props.onClick()
    const shares = [...writes.at(-1).matchAll(/^Share: (.*)$/gm)].map(([, share]) => share)
    assert.deepEqual([...shares].sort(), row.candidate.allocations.map((_, i) => line(row, i)).sort(), 'Copy carries one share line per minion')
    assert.doesNotMatch(writes.at(-1), /;/)
  }
  const directory = mkdtempSync(join(tmpdir(), 'poe2-attribution-planning-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(planning))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  for (const [r, row] of result.rows.entries()) for (const [i, a] of row.candidate.allocations.entries()) assert.ok(cli.includes(`#${r + 1} ${a.group} share: ${line(row, i)}\n`), `CLI share for #${r + 1} ${a.group}`)
})

test('bonus-only planning files keep the same effective levels through worker, rendering and CLI arguments', async t => {
  const view = await views(t)
  const overrides = { spirit: 59, gem_level_bonus: 2, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'frost-wraith' }])) }
  const options = { overrides, damageOverrides: { spectre_effective_level: 10 } }
  const response = await runWorker({ journal, research, options })
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(journal, research, { ...options, overrides: { ...overrides, effective_level: 7 } })))
  const units = result.rows.flatMap(row => row.candidate.units)
  assert.ok(units.length > 0)
  assert.ok(units.every(unit => unit.effective_level === 9))
  const html = render(() => view.GeneratedResults({ result }))
  assert.match(html, /Frost Wraith[\s\S]*effective level 9/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-bonus-planning-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(overrides))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '10', '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /frost-wraith\.effectiveLevel=9/)
  assert.doesNotMatch(cli, /frost-wraith\.effectiveLevel=10/)
  for (const [i, row] of result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ') || 'none'}`))
})

test('independent Warrior sceptre level agrees across saved browser inputs, worker, Copy and CLI', async t => {
  const saved = { spirit: 50, free_warriors_from_sceptre: 2, effective_level: 10, gem_level_bonus: 3, quality: 20, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, s.id === 'warrior' ? { effective_level: 8, summoned: true, presence: { present: 1 } } : { summoned: false }])) }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const workers = [], requests = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage(request) { requests.push(request) } terminate() {} })
  const warriorControl = view.nodes().find(n => n.props?.['data-level-control'] === 'warrior')
  assert.match(text(warriorControl), /Sceptre Lv 5/)
  assert.ok(view.control('warrior-level-reset'))
  const summary = () => view.nodes().find(node => node.props['aria-label'] === 'Current overrides')
  assert.match(text(summary()), /Warrior sceptre level5/)
  const applied = requests.length
  for (const value of ['11', '10']) view.control('effective-level').props.onInput(inputEvent(value))
  for (const value of ['4', '3']) view.control('gem-level-bonus-slider').props.onInput(inputEvent(value))
  const unapplied = view.nodes().some(node => node.props?.class === 'floating-action-bar')
  view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  assert.equal(requests.length, applied, 'Saving unchanged Warrior settings does not restart the search')
  assert.equal(unapplied, false, 'Reverting shared-level edits restores the applied draft')
  view.control('effective-level').props.onInput(inputEvent('11'))
  view.control('gem-level-bonus-slider').props.onInput(inputEvent('2'))
  view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  const request = requests.at(-1)
  const response = await runWorker(request)
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(defaultPublicJournal, research, request.options)))
  const warrior = result.rows[0].candidate.units.find(unit => unit.damage_profile === 'warrior')
  assert.equal(warrior.effective_level, 7, 'Sceptre Lv 5 + 2 bonus scores Warriors at effective Lv 7')
  assert.equal(warrior.free_count, 2)
  assert.ok(warrior.count > warrior.free_count, 'Both free and paid Warriors use the same effective level')
  workers.at(-1).onmessage({ data: response })
  const writes = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.match(writes[0], /Skeletal Warrior · level (?:7|8 \(base 7 \+ 1 from Minion Mastery\)) · quality 20%/)
  assert.match(writes[0], /Gem level 11 · \+ Minion skill levels: \+2/)
  assert.doesNotMatch(writes[0], /;/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-warrior-level-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, items.get(savedInputsKey))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /warrior\.effectiveLevel=7/)
  for (const [i, row] of result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ') || 'none'}`))
  assert.equal(JSON.parse(items.get(savedInputsKey)).warrior_sceptre_level, 5)
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('saved level-20 inputs agree across the worker, browser, Copy and CLI', async t => {
  const saved = { spirit: 30, effective_level: 20, quality: 20, bones_of_ullr_efficiency_percent: 0, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' }])) }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const workers = [], requests = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage(request) { requests.push(request) } terminate() {} })
  assert.equal(valueOf(view.control('effective-level')), 20)
  assert.equal(valueOf(view.control('gem-level-slider')), 20)
  assert.equal(view.control('sniper-presence').props.disabled, false)
  const request = requests.at(-1)
  const response = await runWorker(request)
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(defaultPublicJournal, research, request.options)))
  assert.equal(result.target.level, 81)
  assert.equal(result.target.levelSource, 'inferred default')
  assert.equal(result.assumptions.enemy_armour, 5081)
  assert.equal(result.assumptions.freeze_threshold, 1351620)
  assert.ok(result.rows.some(row => row.candidate.units.some(unit => unit.effective_level === 20)))
  workers.at(-1).onmessage({ data: response })
  const warning = view.nodes().find(node => node.type === 'p' && node.props.class === 'generated-limit' && text(node).includes('inferred default enemy level 81'))
  assert.ok(warning, 'The held inferred-default target warning is rendered in Inputs and model coverage')
  assert.equal(text(warning), result.diagnostics.find(d => d.code === 'assumed-enemy-level').message)
  assert.doesNotMatch(text(warning), /;/)
  const coverageDrawer = view.nodes().find(node => node.type === 'details' && node.props.class === 'results-coverage-drawer army-guidance')
  assert.ok(coverageDrawer && !coverageDrawer.props.open, 'Inputs and model coverage drawer starts collapsed')
  let inDrawer = false
  for (let parent = warning.parent; parent; parent = parent.parent) if (parent === coverageDrawer) inDrawer = true
  assert.equal(inDrawer, true, 'Non-blocking target warning sits inside Inputs and model coverage')
  const writes = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.match(writes[0], /Skeletal Sniper · level 21 \(base 20 \+ 1 from Minion Mastery\) · quality 20%/)
  assert.match(writes[0], /enemy level 81 \(inferred default\)/)
  assert.match(writes[0], /Boss Freeze threshold 1351620 · pack 225270 \(Normal monsters, Magic ×1\.26 and Rare ×2\.25 Poise unmodeled\)/)
  assert.doesNotMatch(writes[0], /;/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-level20-planning-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(request.options.overrides))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /sniper\.effectiveLevel=20/)
  assert.match(cli, /inferred default enemy level 81/)
  assert.match(cli, /enemy level 81 \(inferred default\)/)
  assert.match(cli, /Freeze calibration: Boss Freeze threshold 1351620 · pack 225270 /)
  for (const [i, row] of result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ') || 'none'}`))
  view.control('enemy-level').props.onInput(inputEvent('85'))
  view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  const calibrated = await runWorker(requests.at(-1))
  assert.ok(calibrated.result, calibrated.error)
  assert.equal(calibrated.result.target.level, 85)
  workers.at(-1).onmessage({ data: calibrated })
  assert.equal(view.nodes().some(node => node.type === 'p' && node.props.class === 'generated-limit' && text(node).includes('inferred default enemy level 81')), false, 'Supplying Enemy level clears the visible assumption notice')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)), saved, 'Restoring and copying never rewrite the saved file')
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('base Arc proposals agree across worker, browser, Copy and CLI with visible omissions', async t => {
  const saved = { spirit: 42, effective_level: 11, quality: 20, bones_of_ullr_efficiency_percent: 0, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'storm-mage' }])) }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const workers = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage(request) { this.request = request } terminate() {} })
  assert.equal(view.control('storm-mage-presence').props.checked, true)
  assert.equal(view.control('storm-mage-presence').props.disabled, false)
  const request = workers.at(-1).request
  const response = await runWorker(request)
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(defaultPublicJournal, research, request.options)))
  assert.ok(result.rows.some(row => row.candidate.allocations.some(a => a.group === 'storm-mage')))
  workers.at(-1).onmessage({ data: response })
  const warning = view.nodes().find(n => n.type === 'p' && n.props.class === 'generated-limit' && text(n).includes('Storm Mage estimates'))
  assert.ok(warning)
  assert.match(text(warning), /Shocked-target pulses.*Death Storm are unmodeled/)
  assert.equal(warning.parent?.parent?.props?.class, 'results-coverage-drawer army-guidance')
  const ssr = await views(t)
  const absent = compareMinionOptions(journal, research, { ...request.options, overrides: { ...saved, spirit: 0 } })
  assert.ok(absent.rows.every(row => row.candidate.allocations.every(a => a.group !== 'storm-mage')))
  assert.match(render(() => ssr.GeneratedResults({ result: absent })), /Storm Mage estimates include base Arc/, 'Unmodeled pulses can affect whether Storm Mage reaches the top ten')
  const defaultAllowed = compareMinionOptions(journal, research, { ...request.options, overrides: { ...saved, spirit: 0, groups: { ...saved.groups, 'storm-mage': {} } } })
  assert.match(render(() => ssr.GeneratedResults({ result: defaultAllowed })), /Storm Mage estimates include base Arc/, 'The ordinary default pool allows Storm Mage without an explicit summoned override')
  const disabled = structuredClone(absent)
  disabled.snapshot.eligibleGroups.find(g => g.id === 'storm-mage').inputs.summoned.value = false
  assert.doesNotMatch(render(() => ssr.GeneratedResults({ result: disabled })), /Storm Mage estimates include base Arc/)
  const unavailable = compareMinionOptions(journal, research, { ...request.options, overrides: { ...saved, spirit: 0, effective_level: 10 } })
  assert.doesNotMatch(render(() => ssr.GeneratedResults({ result: unavailable })), /Storm Mage estimates include base Arc/)
  assert.ok(view.nodes().some(n => n.type === 'img' && n.props.src === '/icons/skeletal-storm-mage.webp'))
  const writes = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.match(writes[0], /Skeletal Storm Mage · level 11 · quality 20%/)
  assert.ok(writes[0].split('\n').includes(text(warning)), 'Copy preserves the complete visible coverage warning')
  assert.match(writes[0], /Shocked-target pulses.*Death Storm are unmodeled/)
  assert.doesNotMatch(writes[0], /;/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-storm-planning-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(saved))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /storm-mage\.effectiveLevel=11/)
  assert.ok(cli.split('\n').includes(text(warning)), 'CLI preserves the complete visible coverage warning')
  assert.match(cli, /Storm Mage scores base Arc.*pulses.*unmodeled/)
  for (const [i, row] of result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ') || 'none'}`))
  writeFileSync(path, JSON.stringify({ ...saved, spirit: 0 }))
  const emptyCli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.ok(emptyCli.split('\n').includes(text(warning)), 'CLI retains the prominent limitation even when no Storm Mage fits')
  writeFileSync(path, JSON.stringify({ ...saved, spirit: 0, groups: { ...saved.groups, 'storm-mage': { summoned: false } } }))
  const disabledCli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.doesNotMatch(disabledCli, /Storm Mage estimates include base Arc/, 'Disabled Storm Mage keeps only the general catalog coverage diagnostic')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)), saved)
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('basic-only Brute proposals agree across worker, browser, Copy and CLI with visible omissions', async t => {
  const saved = { spirit: 51, effective_level: 13, quality: 20, bones_of_ullr_efficiency_percent: 0, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'brute' }])) }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const workers = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage(request) { this.request = request } terminate() {} })
  assert.equal(view.control('brute-presence').props.checked, true)
  assert.equal(view.control('brute-presence').props.disabled, false)
  assert.ok(view.nodes().some(n => n.type === 'small' && text(n) === 'Basic attacks only · Shattering Roar command and stun payoff not scored'))
  const request = workers.at(-1).request
  const response = await runWorker(request)
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(defaultPublicJournal, research, request.options)))
  assert.ok(result.rows.some(row => row.candidate.allocations.some(a => a.group === 'brute')))
  workers.at(-1).onmessage({ data: response })
  const warning = view.nodes().find(n => n.type === 'p' && n.props.class === 'generated-limit' && text(n).includes('Skeletal Brute estimates'))
  assert.ok(warning)
  assert.match(text(warning), /Bonebreaker strike\/shockwave.*Shattering Roar are unmodeled/)
  assert.equal(warning.parent?.parent?.props?.class, 'results-coverage-drawer army-guidance')
  assert.ok(view.nodes().some(n => n.type === 'img' && n.props.src === '/icons/skeletal-brute.webp'))
  const writes = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.match(writes[0], /Skeletal Brute · level 13 · quality 20%/)
  assert.ok(writes[0].split('\n').includes(text(warning)), 'Copy preserves the complete visible coverage warning')
  assert.doesNotMatch(writes[0], /;/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-brute-planning-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(saved))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /brute\.effectiveLevel=13/)
  assert.ok(cli.split('\n').includes(text(warning)), 'CLI preserves the complete visible coverage warning')
  for (const [i, row] of result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ') || 'none'}`))
  const ssr = await views(t)
  const absent = { ...result, rows: result.rows.filter(row => row.candidate.allocations.every(a => a.group !== 'brute')) }
  assert.match(render(() => ssr.GeneratedResults({ result: absent })), /Skeletal Brute estimates cover basic attacks only/, 'The omitted payoff can affect which minions reach the top ten')
  const disabled = structuredClone(absent)
  disabled.snapshot.eligibleGroups.find(g => g.id === 'brute').inputs.summoned.value = false
  assert.doesNotMatch(render(() => ssr.GeneratedResults({ result: disabled })), /Skeletal Brute estimates cover basic attacks only/)
  writeFileSync(path, JSON.stringify({ ...saved, spirit: 0 }))
  const emptyCli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(emptyCli, /Skeletal Brute estimates cover basic attacks only/, 'CLI retains the limitation even when no Brute fits')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)), saved)
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('Skeletal Cleric capacity-only proposals agree across worker, browser, Copy and CLI with visible omissions', async t => {
  const saved = { spirit: 52, effective_level: 13, quality: 20, bones_of_ullr_efficiency_percent: 0, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['cleric', 'reaver'].includes(s.id) }])) }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const workers = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage(request) { this.request = request } terminate() {} })
  assert.equal(view.control('cleric-presence').props.checked, true)
  assert.equal(view.control('cleric-presence').props.disabled, false)
  assert.ok(view.nodes().some(n => n.type === 'small' && text(n) === 'Muster + capacity only · healing and revival unmodeled'))
  const request = workers.at(-1).request
  const response = await runWorker(request)
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(defaultPublicJournal, research, request.options)))
  const clericRow = result.rows.find(row => row.candidate.allocations.some(a => a.group === 'cleric'))
  assert.ok(clericRow, 'A Cleric lineup ranks when it is the only way to add capacity and a second Undead type')
  assert.ok(clericRow.hitComponents.every(hit => hit.unit !== 'Skeletal Cleric'), 'Cleric adds no hit component')
  workers.at(-1).onmessage({ data: response })
  const warning = view.nodes().find(n => n.type === 'p' && n.props.class === 'generated-limit' && text(n) === clericCoverageWarning)
  assert.ok(warning)
  assert.equal(warning.parent?.parent?.props?.class, 'results-coverage-drawer army-guidance')
  assert.ok(view.nodes().some(n => n.type === 'img' && n.props.src === '/icons/skeletal-cleric.webp'))
  const writes = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
  // 52 Spirit at level 13: one Reaver (31) plus one Cleric (21) adds Cleric capacity and a second configured Undead type.
  // Reaver fills all four sockets with stronger attack supports, and Cleric drops zero-delta Muster in partial mode.
  assert.deepEqual(result.rows[0].candidate.allocations.map(a => [a.group, a.count]), [['cleric', 1], ['reaver', 1]])
  assert.deepEqual(result.rows[0].candidate.scenario.revivingTypes, ['cleric', 'reaver'])
  assert.deepEqual(result.rows[0].candidate.allocations[0].supports, ['Elemental Army', 'Last Gasp', 'Meat Shield II', 'Minion Mastery'])
  assert.ok(result.rows[0].candidate.allocations.every(a => !a.supports.includes('Muster')), 'No allocation carries zero-delta Muster in this partial-mode lineup')
  await view.control('copy-combination').props.onClick()
  assert.ok(writes[0].split('\n').includes(clericCoverageWarning), 'Copy carries the complete Cleric warning')
  assert.match(writes[0], /Skeletal Cleric · level 14 \(base 13 \+ 1 from Minion Mastery\) · quality 20%/)
  assert.match(writes[0], /No modeled hits\. Heal Buff and Skeleton resurrection unmodeled\./)
  assert.doesNotMatch(writes[0], /;/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-cleric-planning-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(saved))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /cleric\.effectiveLevel=13/)
  assert.ok(cli.split('\n').includes(clericCoverageWarning), 'CLI preserves the complete visible coverage warning')
  for (const [i, row] of result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ') || 'none'}`))
  const ssr = await views(t)
  const absent = { ...result, rows: result.rows.filter(row => row.candidate.allocations.every(a => a.group !== 'cleric')) }
  assert.ok(render(() => ssr.GeneratedResults({ result: absent })).includes(clericCoverageWarning), 'The warning stays visible when no Cleric ranks')
  const disabled = structuredClone(absent)
  disabled.snapshot.eligibleGroups.find(g => g.id === 'cleric').inputs.summoned.value = false
  assert.ok(!render(() => ssr.GeneratedResults({ result: disabled })).includes(clericCoverageWarning))
  writeFileSync(path, JSON.stringify({ ...saved, effective_level: 12 }))
  const lockedCli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.ok(!lockedCli.split('\n').includes(clericCoverageWarning), 'Locked Cleric below engraving 13 shows no Cleric warning')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)), saved)
})

test('opt-in Rhoa Companion proposals agree across worker, browser, Copy and CLI with visible omissions', async t => {
  const saved = { spirit: 100, effective_level: 14, quality: 20, bones_of_ullr_efficiency_percent: 0, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'rhoa-companion' }])) }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const workers = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage(request) { this.request = request } terminate() {} })
  assert.equal(view.control('rhoa-companion-presence').props.checked, true)
  assert.equal(view.control('rhoa-companion-presence').props.disabled, false)
  assert.ok(view.nodes().some(n => n.type === 'small' && text(n) === 'Opt-in unmounted attacks · riding unmodeled'))
  const request = workers.at(-1).request
  const response = await runWorker(request)
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(defaultPublicJournal, research, request.options)))
  assert.ok(result.rows.length)
  assert.ok(result.rows.every(row => row.candidate.allocations.every(a => a.group === 'rhoa-companion')))
  assert.deepEqual(result.rows[0].candidate.allocations.map(a => [a.group, a.count]), [['rhoa-companion', 1]])
  assert.deepEqual(result.rows[0].candidate.scenario.revivingTypes ?? [], [], 'A Beast Companion supplies no Muster type')
  workers.at(-1).onmessage({ data: response })
  const warning = view.nodes().find(n => n.type === 'p' && n.props.class === 'generated-limit' && text(n) === rhoaCoverageWarning)
  assert.ok(warning)
  assert.match(text(warning), /unmounted automatic beak attacks.*Riding and mounted benefits are unmodeled.*Default Companion limit is one Wolf Pack or one Rhoa/)
  assert.equal(warning.parent?.parent?.props?.class, 'results-coverage-drawer army-guidance')
  assert.ok(view.nodes().some(n => n.type === 'img' && n.props.src === '/icons/rhoa-companion.webp'))
  const writes = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.match(writes[0], /Rhoa Companion · level 14 · quality 20%/)
  assert.ok(writes[0].split('\n').includes(rhoaCoverageWarning), 'Copy preserves the complete visible coverage warning')
  assert.doesNotMatch(writes[0], /;/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-rhoa-planning-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(saved))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /rhoa-companion\.effectiveLevel=14/)
  assert.ok(cli.split('\n').includes(rhoaCoverageWarning), 'CLI preserves the complete visible coverage warning')
  for (const [i, row] of result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ') || 'none'}`))
  const ssr = await views(t)
  const absent = { ...result, rows: [] }
  assert.ok(render(() => ssr.GeneratedResults({ result: absent })).includes(rhoaCoverageWarning), 'The warning stays visible when no Rhoa ranks')
  const disabled = structuredClone(absent)
  disabled.snapshot.eligibleGroups.find(g => g.id === 'rhoa-companion').inputs.summoned.value = false
  assert.ok(!render(() => ssr.GeneratedResults({ result: disabled })).includes(rhoaCoverageWarning))
  writeFileSync(path, JSON.stringify({ ...saved, spirit: 0 }))
  const emptyCli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.ok(emptyCli.split('\n').includes(rhoaCoverageWarning), 'CLI retains the limitation even when no Rhoa fits')
  writeFileSync(path, JSON.stringify({ ...saved, effective_level: 13 }))
  const lockedCli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.ok(!lockedCli.split('\n').includes(rhoaCoverageWarning), 'Locked Rhoa below engraving 14 shows no Rhoa warning')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)), saved)
})

test('opt-in Wolf Pack proposals agree across worker, browser, Copy and CLI with visible omissions', async t => {
  const saved = { spirit: 60, effective_level: 8, quality: 20, bones_of_ullr_efficiency_percent: 0, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'wolf-pack' }])) }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const workers = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage(request) { this.request = request } terminate() {} })
  assert.equal(view.control('wolf-pack-presence').props.checked, true)
  assert.equal(view.control('wolf-pack-presence').props.disabled, false)
  assert.ok(view.nodes().some(n => n.type === 'small' && text(n).includes('5 wolves per pack · Companion')))
  assert.equal(text(view.nodes().find(n => n.props?.class === 'minion-cost-badge' && n.parent === view.control('wolf-pack-presence').parent.children.find(c => c.type === 'span'))), '60 Spirit · max 1', 'Wolf Pack shows its live cost once, in the badge')
  const request = workers.at(-1).request
  const response = await runWorker(request)
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(defaultPublicJournal, research, request.options)))
  assert.ok(result.rows.some(row => row.candidate.allocations.some(a => a.group === 'wolf-pack')))
  workers.at(-1).onmessage({ data: response })
  const warning = view.nodes().find(n => n.type === 'p' && n.props.class === 'generated-limit' && text(n).includes('Wolf Pack estimates'))
  assert.ok(warning)
  assert.match(text(warning), /Leap Slam, Pounce-generated wolves.*unmodeled/)
  assert.equal(warning.parent?.parent?.props?.class, 'results-coverage-drawer army-guidance')
  assert.ok(view.nodes().some(n => n.type === 'img' && n.props.src === '/icons/wolf-pack.webp'))
  const writes = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.match(writes[0], /Wolf Pack \(5 wolves\) · level (?:8|9 \(base 8 \+ 1 from Minion Mastery\)) · quality 20%/)
  assert.ok(writes[0].split('\n').includes(text(warning)), 'Copy preserves the complete visible coverage warning')
  assert.doesNotMatch(writes[0], /;/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-wolf-planning-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(saved))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /wolf-pack\.effectiveLevel=8/)
  assert.ok(cli.split('\n').includes(text(warning)), 'CLI preserves the complete visible coverage warning')
  for (const [i, row] of result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ') || 'none'}`))
  const ssr = await views(t)
  const absent = { ...result, rows: result.rows.filter(row => row.candidate.allocations.every(a => a.group !== 'wolf-pack')) }
  assert.match(render(() => ssr.GeneratedResults({ result: absent })), /Wolf Pack estimates cover basic attacks only/, 'The omitted payoff can affect which minions reach the top ten')
  const disabled = structuredClone(absent)
  disabled.snapshot.eligibleGroups.find(g => g.id === 'wolf-pack').inputs.summoned.value = false
  assert.doesNotMatch(render(() => ssr.GeneratedResults({ result: disabled })), /Wolf Pack estimates cover basic attacks only/)
  writeFileSync(path, JSON.stringify({ ...saved, spirit: 0 }))
  const emptyCli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(emptyCli, /Wolf Pack estimates cover basic attacks only/, 'CLI retains the limitation even when no Pack fits')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)), saved)
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('opt-in Ravenous Swarm proposals agree across worker, browser, Copy and CLI with visible omissions', async t => {
  const saved = { spirit: 30, effective_level: 9, quality: 20, bones_of_ullr_efficiency_percent: 0, free_warriors_from_sceptre: 0, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'ravenous-swarm' }])) }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const workers = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage(request) { this.request = request } terminate() {} })
  assert.equal(view.control('ravenous-swarm-presence').props.checked, true)
  assert.equal(view.control('ravenous-swarm-presence').props.disabled, false)
  assert.ok(view.nodes().some(n => n.type === 'small' && text(n) === '4 swarms per cast · Opt-in · hits + Poison + Armour Break · 0 HP pool'))
  assert.equal(text(view.nodes().find(n => n.props?.class === 'minion-cost-badge' && n.parent === view.control('ravenous-swarm-presence').parent.children.find(c => c.type === 'span'))), '30 Spirit · max 1')
  const request = workers.at(-1).request
  const response = await runWorker(request)
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(defaultPublicJournal, research, request.options)))
  assert.ok(result.rows.length)
  assert.deepEqual(result.rows[0].candidate.allocations.map(a => [a.group, a.count]), [['ravenous-swarm', 1]])
  assert.equal(result.rows[0].capacity.raw, 0)
  assert.equal(result.rows[0].capacity.available, 0)
  workers.at(-1).onmessage({ data: response })
  const warnings = view.nodes().filter(n => n.type === 'p' && n.props.class === 'generated-limit' && text(n) === ravenousSwarmCoverageWarning)
  assert.ok(warnings.length >= 2, 'Ravenous Swarm coverage warning renders in Inputs and model coverage AND inside the lineup card')
  assert.ok(view.nodes().some(n => n.type === 'img' && n.props.src === '/icons/ravenous-swarm.webp'))
  const writes = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.match(writes[0], /Ravenous Swarm \(4 swarms\) · level 10 \(base 9 \+ 1 from Minion Mastery\) · quality 20%/)
  assert.ok(writes[0].split('\n').includes(ravenousSwarmCoverageWarning), 'Copy preserves the complete visible coverage warning')
  assert.doesNotMatch(writes[0], /;/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-ravenous-planning-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(saved))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /ravenous-swarm\.effectiveLevel=9/)
  assert.ok(cli.split('\n').includes(ravenousSwarmCoverageWarning), 'CLI preserves the complete visible coverage warning')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)), saved)
})

test('ordinary Sniper proposals agree across the worker, rendered cards and CLI', async t => {
  const view = await views(t)
  const overrides = { spirit: 33, effective_level: 1, gem_level_bonus: 9, quality: 20, bones_of_ullr_efficiency_percent: 0, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' }])) }
  const { result, error } = await runWorker({ journal, research, options: { overrides } })
  assert.ok(result, error)
  assert.deepEqual(stable(result), stable(compareMinionOptions(journal, research, { overrides })))
  const row = result.rows.find(row => row.candidate.allocations.length)
  assert.ok(row)
  assert.deepEqual(row.candidate.allocations.map(a => [a.group, a.count]), [['sniper', 1]])
  assert.equal(row.candidate.resources.spirit.max, 33)
  assert.equal(row.candidate.units[0].effective_level, 10)
  assert.equal(row.candidate.units[0].quality, 20)
  const html = render(() => view.GeneratedResults({ result }))
  assert.match(html, /\/icons\/skeletal-sniper.webp/)
  assert.match(html, /Skeletal Sniper/)
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /;/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-sniper-planning-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(overrides))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /Common engraving level before bonuses: 1\. Shared gem level bonus: \+9/)
  for (const [i, entry] of result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${entry.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ')}`))
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('native Reaver/Hound proposals agree in the worker, rendered four-slot cards and CLI', async t => {
  const view = await views(t)
  // The CLI starts from the neutral default journal, so pass the fixture's Bones of Ullr efficiency explicitly.
  const overrides = { spirit: 30, effective_level: 9, gem_level_bonus: 1, quality: 0, bones_of_ullr_efficiency_percent: journal.reservation.bones_of_ullr_efficiency_percent, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, s.id === 'hound' ? { unlocked: true, summoned: true } : { summoned: s.id === 'reaver' }])) }
  const response = await runWorker({ journal, research, options: { overrides } })
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(journal, research, { overrides })))
  assert.ok(result.rows.some(row => row.candidate.revivingTypes.includes('reaver') && row.candidate.revivingTypes.includes('hound')))
  assert.ok(result.rows.every(row => row.candidate.allocations.every(a => a.count === 1 && a.supports.length <= 4)))
  const html = render(() => view.GeneratedResults({ result }))
  assert.match(html, /\/icons\/skeletal-reaver.webp/)
  assert.match(html, /\/icons\/infernal-hound.webp/)
  assert.match(html, /\/icons\/heavy-swing.webp/)
  assert.match(html, /Life unknown\. Kill-before-Freeze unmodeled/)
  const costCards = [...html.matchAll(/<dl class="generated-stats">([\s\S]*?)<\/dl>/g)]
  for (const [i, row] of result.rows.entries()) assert.match(costCards[i][1], new RegExp(`<dt class="sr-only">Skill gems</dt><dd><strong>${row.candidate.revivingTypes.includes('reaver') ? 1 : 0}</strong>`), 'Ascendancy-granted Hound needs no skill gem')
  for (const row of result.rows) {
    assert.equal(row.candidate.resources.spirit.max, row.candidate.revivingTypes.includes('reaver') ? 27 : 0)
    assert.ok(html.includes(`data-candidate-id="${row.candidate.id.replaceAll('"', '&quot;')}"`))
  }
  const directory = mkdtempSync(join(tmpdir(), 'poe2-companion-planning-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(overrides))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /Common engraving level before bonuses: 9\. Shared gem level bonus: \+1/)
  assert.match(html, /Gem level:[\s\S]*9 before bonuses\. \+ Minion skill levels: \+1/)
  for (const [i, row] of result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ')}`))
  const lockedOverrides = { ...overrides, effective_level: 7, gem_level_bonus: 2 }
  const locked = await runWorker({ journal, research, options: { overrides: lockedOverrides } })
  assert.ok(locked.result, locked.error)
  assert.deepEqual(stable(locked.result), stable(compareMinionOptions(journal, research, { overrides: lockedOverrides })))
  assert.ok(locked.result.rows.every(row => !row.candidate.revivingTypes.includes('reaver')))
  assert.ok(locked.result.rows.some(row => row.candidate.revivingTypes.includes('hound')))
  assert.match(render(() => view.GeneratedResults({ result: locked.result })), /Requires higher gem level:[^<]*Skeletal Reaver \(9\)/)
  writeFileSync(path, JSON.stringify(lockedOverrides))
  const lockedCli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(lockedCli, /Missing common gem level 9 to engrave Skeletal Reaver \(current: 7\)/)
  for (const [i, row] of locked.result.rows.entries()) assert.ok(lockedCli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ')}`))
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('Loyal Pack UI toggle, 3 Infernal Hounds, and Hound + Wolf Pack coexistence agree across worker, Copy and CLI', async t => {
  const saved = { spirit: 60, effective_level: 8, quality: 20, bones_of_ullr_efficiency_percent: 0, loyal_pack: true, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'hound' || s.id === 'wolf-pack' }])) }
  browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const workers = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage(request) { this.request = request } terminate() {} })
  assert.equal(view.control('hound-presence').props.checked, true)
  assert.equal(view.control('loyal-pack').props.checked, true)
  assert.ok(view.nodes().some(n => n.type === 'small' && text(n).includes('3 hounds (Loyal Pack)')))
  assert.ok(view.nodes().some(n => n.type === 'small' && text(n).includes('Companion · basic attacks only') && !text(n).includes('shares Companion slot with Hound')))
  const overridesPanel = view.nodes().find(n => n.type === 'details' && n.props['aria-label'] === 'Current overrides')
  assert.match(text(overridesPanel), /Loyal Pack \(\+2 Infernal Hounds\)Yes/)
  const request = workers.at(-1).request
  const response = await runWorker(request)
  assert.ok(response.result, response.error)
  const result = response.result
  assert.deepEqual(stable(result), stable(compareMinionOptions(defaultPublicJournal, research, request.options)))
  const combinedRow = result.rows.find(row => row.candidate.allocations.some(a => a.group === 'hound') && row.candidate.allocations.some(a => a.group === 'wolf-pack'))
  assert.ok(combinedRow, 'Hound and Wolf Pack coexist in ranked results')
  assert.equal(combinedRow.candidate.units.find(u => u.damage_profile === 'hound').actors_per_count, 3)
  assert.equal(combinedRow.candidate.units.reduce((n, u) => n + u.count * (u.actors_per_count ?? 1), 0), 8, '3 Infernal Hounds + 5 Wolves = 8 total minions')
  const loyalEvidence = combinedRow.candidate.assumptions.find(a => a.scope === 'Loyal Pack')
  assert.equal(loyalEvidence?.confidence, 'low')
  assert.match(loyalEvidence?.note ?? '', /unverified modeling assumptions/)
  workers.at(-1).onmessage({ data: response })
  assert.ok(view.nodes().some(n => n.type === 'span' && text(n).includes('Infernal Hound (3 hounds)')))
  assert.ok(!view.nodes().some(n => n.type === 'span' && text(n).includes('Infernal Hound (3 wolves)')))
  const writes = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.match(writes[0], /1 × Infernal Hound \(3 hounds\) · level (?:8|9 \(base 8 \+ 1 from Minion Mastery\)) · quality 20%/)
  assert.doesNotMatch(writes[0], /Infernal Hound.*wolves|;/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-loyal-pack-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify({ ...saved, groups: { ...saved.groups, hound: { unlocked: true, summoned: true } } }))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.match(cli, /Loyal Pack: allocated \(3 Infernal Hounds total/)
  assert.match(cli, /1 Infernal Hound \(3 hounds\)/)
  assert.doesNotMatch(cli, /Infernal Hound \(3 wolves\)/)
  const noHoundPath = join(directory, 'no-hound.json')
  writeFileSync(noHoundPath, JSON.stringify({ ...saved, groups: { ...saved.groups, hound: { summoned: false } } }))
  const noHoundCli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', noHoundPath], { encoding: 'utf8' })
  assert.doesNotMatch(noHoundCli, /Loyal Pack: allocated/)
  // Unchecking Hound hides the Loyal Pack sub-toggle and clears stale loyal_pack override.
  view.control('hound-presence').props.onChange({ currentTarget: { checked: false } })
  assertAbsent(view.control('loyal-pack'))
  assert.doesNotMatch(text(view.nodes().find(n => n.type === 'details' && n.props['aria-label'] === 'Current overrides')), /Loyal Pack/)
})

test('planning controls, public shell copy, patch badge, assumptions panel, and unavailable states', async t => {
  const view = await views(t)
  const controls = render(() => view.default({ metric: 'averageDps', case: 'default' }))
  assert.match(controls, /name="support-sockets"/)
  assert.doesNotMatch(controls, /name="(?:strength|dexterity|intelligence)"/)
  const defaultResultsHtml = render(() => view.GeneratedResults({ result: compareMinionOptions(defaultPublicJournal, research, {}) }))
  assert.match(defaultResultsHtml, /4 support sockets per active skill/)
  assert.match(defaultResultsHtml, /Optional Strength, Dexterity and Intelligence limits enforce the cumulative \+5 per socketed support rule/)
  assert.doesNotMatch(controls, /name="[^"]*-utility"|Keep utility|Allow replacements|Drop utility/)
  assert.doesNotMatch(controls, /name="hound-presence"/)
  assert.match(controls, /name="sceptre-type"/)
  assert.match(controls, /Rattling Sceptre/)
  assert.match(controls, /Stoic Sceptre/)
  assert.match(controls, /Other \/ no sceptre/)
  assert.match(controls, /name="quality"[^>]*value="0"/)
  assert.doesNotMatch(controls, /Per-skill settings|name="[^"]+-quality"/)
  assert.match(controls, /type="checkbox"[^>]*role="switch"/)
  assert.doesNotMatch(controls, /Use journal \(|Assume summoned|Exclude from planning/)
  assert.doesNotMatch(controls, /type="file"|Load CLI planning file/)
  assert.match(controls, /aria-busy="true"/)
  assert.match(controls, /Preparing search/)
  assert.match(controls, /<progress[^>]*aria-label="Minion search progress"/)
  const page = render(() => view.MinionOptions())
  assert.match(page, /1\.<\/span> Your Spirit/)
  assert.match(page, /2\.<\/span> Your unlocked minions and options/)
  assert.match(page, /3\.<\/span> Your best lineups/)
  assert.match(page, /Calculate Spirit from gear and campaign/)
  assert.match(page, /1\.0\.0 rate: 1 Spirit per 25 max Life\. Reserves 33% max Life\./)
  assert.match(page, /Enter your Spirit and the minion gems you have\. Summoner of Exile ranks the strongest minion lineups for that Spirit by damage, durability, and Freeze\./)
  assert.match(page, /Example: with 220 Spirit at gem level 7, it compares Frost Mages, Arsonists, Snipers, and supports to find your highest-scoring setup\./)
  assert.match(page, /Early campaign starting assumptions/)
  assert.ok(page.includes(`Patch ${research.planning_catalog.source.game_patch}`))
  assert.ok(page.includes(`Checked ${research.checked_on}`))
  assert.match(page, /Honest assumptions &(?:amp;)? model limits/)
  assert.equal((page.match(/Covenant of Beidat/g) ?? []).length, 1, 'Covenant line appears exactly once from catalog limits')
  assert.ok(page.includes("Covenant of Beidat sacrifices all your Undead minions on cast. Covenant of K&#39;Tash minion damage is unmodeled") || page.includes("Covenant of Beidat sacrifices all your Undead minions on cast. Covenant of K'Tash minion damage is unmodeled"))
  for (const limit of research.planning_catalog.limits) assert.ok(page.includes(limit.replaceAll('&', '&amp;').replaceAll("'", '&#39;')) || page.includes(limit), `Assumptions panel renders catalog limit: ${limit.slice(0, 40)}`)
  assert.doesNotMatch(page, /Hardcore \/ Campaign|Character observations|journal-error/)
  assert.doesNotMatch(page, /damage estimates using your|Bind Spectre quality is/)
  assert.doesNotMatch(page, /Researched lineups|running-army|data-army-id=|hellhound-title|journal-undo/)
  assert.doesNotMatch(page, /Historical baseline|Gem coverage|Gem cuts|Changes from|Available uncut gems|Base level for a planned cut/)
  assert.doesNotMatch(page, /Every build/)
  const appHtml = render(() => view.App())
  assert.match(appHtml, /<strong>Summoner<\/strong> of Exile/)
  assert.match(appHtml, /PoE2 Minion Calculator/)
  assert.match(appHtml, /Summoner of Exile <span aria-hidden="true">·<\/span> Data source <code>data\/minions\.yml<\/code>/)
  assert.match(appHtml, /formerly Path of Summoner/)
  assert.doesNotMatch(appHtml.replace(/formerly Path of Summoner/gi, ''), /Path of Summoner/i)
  assert.doesNotMatch(appHtml, /#leveling|#minions|Leveling plan|Hardcore|Character observations|data\/build\.yml|data\/progression\.yml/)
  const bad = await runWorker({ journal, research, options: { overrides: { groups: { 'frost-mage': { support_sockets: 6 } } } } })
  assert.match(bad.error, /Support sockets for frost-mage must be a whole number from 2 to 5/)
  assert.equal(bad.result, undefined)
  const unknown = structuredClone(journal)
  unknown.character.spirit = null
  const unavailable = await runWorker({ journal: unknown, research, options: {} })
  const empty = render(() => view.GeneratedResults({ result: unavailable.result }))
  assert.match(empty, /Supply total Spirit to compare options/)
  assert.doesNotMatch(empty, /data-candidate-id=/)
  const scarce = await runWorker({ journal, research, options: { overrides: { spirit: 0 } } })
  assert.ok(scarce.result.rows.some(row => row.candidate.allocations.some(a => a.group === 'warrior')), 'Free Warriors remain available without inherited support locks')
  assert.ok(scarce.result.rows.every(row => row.candidate.resources.spirit.max === 0))
  const freeOnlyView = render(() => view.GeneratedResults({ result: scarce.result }))
  assert.match(freeOnlyView, /class="spirit-budget-bar"/)
  assert.match(freeOnlyView, /0 \/ 0 Spirit/)
  assert.match(freeOnlyView, /0 remaining/)
  assert.doesNotMatch(freeOnlyView, /NaN|Infinity/)
  assert.match(freeOnlyView, /width:\s*0%/)
  const emptyOnly = await runWorker({ journal, research, options: { overrides: { spirit: 0, free_warriors_from_sceptre: 2, groups: { warrior: { summoned: false } } } } })
  assert.equal(emptyOnly.result.rows.length, 0, 'Unchecking Skeletal Warrior excludes free Warriors and never ranks an empty army')
  const scarceView = render(() => view.GeneratedResults({ result: emptyOnly.result }))
  assert.match(scarceView, /No feasible lineups for these inputs/)
  assert.match(scarceView, /No enabled minion fits in 0 Spirit/)
  assert.doesNotMatch(scarceView, /data-candidate-id=|<span class="minion-type">No minions<\/span>/)

})


test('saved Freeze calibration and uptime controls use fractions and restore without journal writes', async t => {
  const { items } = browserStorage(t)
  const requests = []
  const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
  view.control('spirit').props.onInput(inputEvent('30'))
  view.control('effective-level').props.onInput(inputEvent('10'))
  for (const [name, value] of [['melee-uptime', '29.5'], ['ranged-uptime', '57'], ['shock-uptime', '7'], ['freeze-threshold', '2093.5'], ['enemy-cold-resistance', '30.5'], ['freeze-window', '4.5'], ['enemy-life', '600.5']]) view.control(name).props.onInput(inputEvent(value))
  for (const name of ['melee-uptime', 'ranged-uptime', 'shock-uptime', 'freeze-threshold', 'enemy-cold-resistance', 'freeze-window', 'enemy-life']) assert.equal(view.control(name).props.step, 'any', 'Fractional inputs must pass native form validation')
  for (const name of ['freeze-threshold', 'freeze-window', 'enemy-life']) assert.equal(view.control(name).props.min, '0', 'Positive values below one must remain valid')
  assert.equal(valueOf(view.control('ranged-uptime')), 57, 'Percent display must not expose multiplication noise')
  assert.equal(valueOf(view.control('shock-uptime')), 7)
  const form = view.nodes().find(node => node.type === 'form')
  form.props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  const combat = { warrior_attack_uptime: .295, ranged_firing_uptime: .57, lightning_firing_uptime: .57, shock_uptime: .07, freeze_window: 4.5 }
  const target = { freeze_threshold: 2093.5, cold_resistance: 30.5, life: 600.5 }
  assert.deepEqual(stable(requests.at(-1).options.overrides.combat), combat)
  assert.deepEqual(requests.at(-1).options.overrides.target, target)
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).combat, combat)
  const response = await runWorker(requests.at(-1))
  assert.ok(response.result, response.error)
  assert.deepEqual(response.result.assumptions.freeze_threshold, 2093.5)
  assert.equal(response.result.assumptions.freeze_window, 4.5)
  assert.equal(response.result.assumptions.enemy_life, 600.5)
  assert.deepEqual(stable(response.result), stable(compareMinionOptions(defaultPublicJournal, research, requests.at(-1).options)))
  view.dispose()
  const restored = await clientView(t)
  for (const [name, value] of [['melee-uptime', 29.5], ['ranged-uptime', 57], ['shock-uptime', 7], ['freeze-threshold', 2093.5], ['enemy-cold-resistance', 30.5], ['freeze-window', 4.5], ['enemy-life', 600.5]]) assert.equal(valueOf(restored.control(name)), value)
  const restoredForm = restored.nodes().find(node => node.type === 'form')
  const saved = items.get(savedInputsKey)
  for (const name of ['freeze-window', 'enemy-life']) {
    restored.control(name).props.onInput(inputEvent('0'))
    restoredForm.props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
    assert.equal(items.get(savedInputsKey), saved, 'Invalid calibration cannot replace saved inputs')
    restored.control(name).props.onInput(inputEvent(''))
  }
  restoredForm.props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  const cleared = prepareMinionComparison(journal, research, { overrides: JSON.parse(items.get(savedInputsKey)) })
  assert.equal(cleared.assumptions.freeze_window, 5)
  assert.equal(cleared.assumptions.enemy_life, undefined)
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('blank target controls and Freeze edits preserve legacy defenses through save and restore', async t => {
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify({ combat: { enemy_cold_resistance: 50, freeze_threshold: 210 } }) })
  const requests = []
  const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
  for (const name of ['enemy-level', 'enemy-armour', 'enemy-fire-resistance', 'enemy-lightning-resistance']) view.control(name).props.onInput(inputEvent(''))
  view.control('freeze-threshold').props.onInput(inputEvent('420'))
  const form = view.nodes().find(node => node.type === 'form')
  form.props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  const resolved = prepareMinionComparison(journal, research, requests.at(-1).options)
  assert.deepEqual([resolved.assumptions.enemy_armour, resolved.assumptions.enemy_fire_resistance, resolved.assumptions.enemy_lightning_resistance], [0, 0, 0])
  assert.equal(resolved.assumptions.freeze_threshold, 420)
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).combat, { enemy_cold_resistance: 50 }, 'Target edits remove the replaced legacy calibration')
  view.dispose()
  const restored = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
  assert.deepEqual(prepareMinionComparison(journal, research, requests.at(-1).options), resolved)
  assert.equal(restored.control('enemy-armour').props.placeholder, '0')
  assert.equal(restored.control('enemy-fire-resistance').props.placeholder, '0')
  assert.equal(valueOf(restored.control('freeze-threshold')), 420)
})

test('enemy level and defenses save, restore, reject invalid values, and clear back to the gem estimate', async t => {
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify({ combat: { enemy_cold_resistance: 50, freeze_threshold: 210 } }) })
  const requests = []
  const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
  assert.equal(valueOf(view.control('effective-level')), 7, 'A legacy file without a common level restores an explicit default')
  assert.equal(view.control('effective-level').props.required, true)
  assert.equal(valueOf(view.control('enemy-cold-resistance')), 50)
  const edit = (name, value) => view.control(name).props.onInput(inputEvent(String(value)))
  const form = view.nodes().find(node => node.type === 'form')
  for (const [name, value] of [['enemy-level', 38], ['enemy-armour', 250.5], ['enemy-cold-resistance', -25], ['enemy-fire-resistance', 0], ['enemy-lightning-resistance', 100]]) edit(name, value)
  assert.doesNotMatch(text(view.control('enemy-cold-resistance').parent), /Blank uses -25%/, 'A custom resistance is not the blank-field default')
  form.props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  const target = { level: 38, armour: 250.5, cold_resistance: -25, fire_resistance: 0, lightning_resistance: 100 }
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).target, target)
  const applied = requests.at(-1).options.overrides
  assert.deepEqual(applied.target, target)
  assert.equal(prepareMinionComparison(journal, research, { overrides: applied }).assumptions.enemy_armour, 250.5)
  view.dispose()
  const restored = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
  for (const [name, value] of [['enemy-level', 38], ['enemy-armour', 250.5], ['enemy-cold-resistance', -25], ['enemy-fire-resistance', 0], ['enemy-lightning-resistance', 100]]) assert.equal(valueOf(restored.control(name)), value)
  const restoredForm = restored.nodes().find(node => node.type === 'form')
  restored.control('enemy-level').props.onInput(inputEvent('86'))
  const before = requests.length
  restoredForm.props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  assert.equal(requests.length, before)
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).target, target, 'Rejected saves preserve the earlier file')
  restored.control('enemy-level').props.onInput(inputEvent(''))
  restoredForm.props.onSubmit({ preventDefault() {} })
  assert.equal(prepareMinionComparison(journal, research, requests.at(-1).options).target.level, 24)
  assert.equal(restored.control('enemy-level').props.placeholder, '24')
  restored.control('enemy-cold-resistance').props.onInput(inputEvent(''))
  assert.equal(restored.control('enemy-cold-resistance').props.placeholder, '30')
})


test('advanced presence restores evidence, saves fractions, restores, clears and rejects inconsistent encounter firing', async t => {
  const evidence = { source: 'Declared encounter fixture', patch: 'fixture patch', confidence: 'medium', note: 'Assumed test fractions, not a measured game claim.' }
  const imported = { effective_level: 10, groups: { 'frost-mage': { presence: { present: .8, acting: .6, evidence } } }, combat: { uptime_basis: 'encounter', ranged_firing_uptime: .4 } }
  const { items } = browserStorage(t, { [savedInputsKey]: JSON.stringify(imported) })
  const requests = []
  const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
  assert.equal(valueOf(view.control('frost-mage-present')), 80)
  assert.equal(valueOf(view.control('frost-mage-acting')), 60)
  assert.equal(valueOf(view.control('uptime-basis')), 'encounter')
  const submit = () => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  submit()
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)), { ...defaultBudget, spirit: 100, gem_level_bonus: 0, ...imported, groups: { ...imported.groups, hound: { unlocked: true } }, warrior_follows_common_level: false, warrior_sceptre_level: 10 })
  const context = prepareMinionComparison(journal, research, requests.at(-1).options)
  assert.deepEqual(context.snapshot.groups.find(g => g.id === 'frost-mage').inputs.presence.evidence, evidence)
  view.control('frost-mage-present').props.onInput(inputEvent('75.5'))
  submit()
  const saved = items.get(savedInputsKey)
  assert.deepEqual(JSON.parse(saved).groups['frost-mage'].presence, { present: .755, acting: .6 }, 'Editing fractions discards restored evidence for the previous value')
  view.control('frost-mage-acting').props.onInput(inputEvent('30'))
  submit()
  assert.equal(items.get(savedInputsKey), saved, 'Aggregate .4 cannot fit into acting .3')
  assert.match(text(view.nodes().find(n => n.props?.role === 'alert')), /cannot exceed/)
  view.control('uptime-basis').props.onChange(inputEvent('conditional'))
  submit()
  assert.equal(JSON.parse(items.get(savedInputsKey)).groups['frost-mage'].presence.acting, .3)
  view.dispose()
  const restored = await clientView(t)
  assert.equal(valueOf(restored.control('frost-mage-present')), 75.5)
  assert.equal(valueOf(restored.control('frost-mage-acting')), 30)
  assert.equal(valueOf(restored.control('uptime-basis')), 'conditional')
  for (const name of ['frost-mage-present', 'frost-mage-acting']) restored.control(name).props.onInput(inputEvent(''))
  restored.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  const cleared = prepareMinionComparison(journal, research, { overrides: JSON.parse(items.get(savedInputsKey)) })
  assert.deepEqual(cleared.snapshot.groups.find(g => g.id === 'frost-mage').inputs.presence.value, { present: 1, acting: 1 })
  restored.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(items.has(savedInputsKey), false)
  assert.equal(valueOf(restored.control('frost-mage-present')), '')
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('pack controls save, restore and validate the same coverage assumptions used by the worker', async t => {
  const { items } = browserStorage(t)
  const requests = []
  const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
  assert.equal(valueOf(view.control('pack-formation')), 'ideal')
  for (const [name, value] of [['pack-targets', '7'], ['pack-radius', '2.5']]) view.control(name).props.onInput(inputEvent(value))
  for (const [name, value] of [['pack-formation', 'spread'], ['unknown-pack-coverage', 'primary']]) view.control(name).props.onChange(inputEvent(value))
  view.control('pierce-followthrough').props.onChange({ currentTarget: { checked: true } })
  const save = () => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  save()
  const saved = items.get(savedInputsKey)
  const combat = { pack_targets: 7, pack_radius_metres: 2.5, pack_formation: 'spread', unknown_pack_coverage: 'primary', pierce_followthrough: true }
  assert.deepEqual(JSON.parse(saved).combat, combat)
  const context = prepareMinionComparison(journal, research, requests.at(-1).options)
  for (const [key, value] of Object.entries(combat)) {
    assert.equal(context.assumptions[key], value)
    assert.equal(context.snapshot.assumptionEvidence[key].confidence, 'low')
  }
  view.control('pack-radius').props.onInput(inputEvent('0'))
  save()
  assert.equal(items.get(savedInputsKey), saved, 'Invalid geometry preserves saved and applied inputs')
  assert.match(text(view.nodes().find(n => n.props?.role === 'alert')), /combat override/)
  view.dispose()
  const restored = await clientView(t)
  assert.equal(valueOf(restored.control('pack-formation')), 'spread')
  assert.equal(valueOf(restored.control('pack-radius')), 2.5)
  assert.equal(valueOf(restored.control('pack-targets')), 7)
  assert.equal(valueOf(restored.control('unknown-pack-coverage')), 'primary')
  assert.equal(restored.control('pierce-followthrough').props.checked, true)
  restored.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(valueOf(restored.control('pack-formation')), 'ideal')
  assert.equal(valueOf(restored.control('pack-radius')), '')
  assert.equal(restored.control('pierce-followthrough').props.checked, false)
  assert.equal(readFileSync(researchPath, 'utf8'), source.research)
})

test('Your sceptre 3-way selector supports Rattling, Stoic (optional Discipline ES at 0 Spirit), Other / no sceptre, legacy custom counts, share links, Copy, and Trace', async t => {
  const { items } = browserStorage(t)
  const requests = [], workers = []
  const WorkerClass = class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request; requests.push(request) }
    terminate() {}
  }
  let view = await clientView(t, WorkerClass)
  const descendants = node => (node?.children ?? []).flatMap(child => [child, ...descendants(child)])
  const sceptreGroup = () => view.nodes().find(n => n.type === 'fieldset' && n.props?.class === 'sceptre-group')
  const customBanner = () => view.nodes().find(n => n.props?.class === 'sceptre-custom-count')
  const resetFreeBtn = () => view.control('reset-free-warriors')
  const sidebarSpiritRow = () => {
    const summary = view.nodes().find(n => n.props?.class === 'setup-sidebar-summary')
    return summary.children.find(n => n.type === 'div')
  }
  const sidebarSpiritNote = () => {
    const small = descendants(sidebarSpiritRow()).find(n => n.type === 'small')
    return small ? text(small) : ''
  }
  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })

  assert.ok(sceptreGroup(), 'Your sceptre group renders in Step 1')
  assert.match(text(sceptreGroup().children[0]), /Your sceptre/)
  assert.equal(sceptreRadio(view, 'other').props.checked, false)
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true)
  assert.equal(sceptreRadio(view, 'stoic').props.checked, false)
  assertAbsent(view.control('discipline-aura'), 'Discipline checkbox stays hidden while Rattling Sceptre is selected')
  assertAbsent(customBanner(), 'Default 2 free Warriors shows no custom count banner')
  assert.equal(sidebarSpiritNote(), 'Rattling Sceptre (2 free Warriors)')
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2)
  assert.equal(requests.at(-1).options.overrides.discipline_level, undefined)
  assert.match(text(view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')), /Free Warriors from sceptre2/)
  const withDefault = await runWorker(requests.at(-1))
  assert.ok(withDefault.result, withDefault.error)
  assert.equal(withDefault.result.snapshot.resources.freeWarriorsFromSceptre.value, 2)
  assert.equal(withDefault.result.snapshot.resources.disciplineLevel, null)
  assert.equal(withDefault.result.snapshot.resources.extraShield, 0)

  // Selecting Rattling Sceptre keeps 2 free Warriors and omits fw (default in v=4).
  selectSceptreOption(view, 'rattling')
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true)
  assert.match(text(sceptreGroup()), /Any sceptre that grants Skeletal Warrior counts\. Applies while Skeletal Warrior is enabled in Step 2\./)
  assert.equal(sidebarSpiritNote(), 'Rattling Sceptre (2 free Warriors)')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2)
  assert.equal(requests.at(-1).options.overrides.discipline_level, undefined)
  assert.equal(encodeShareUrl({ overrides: requests.at(-1).options.overrides, metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }), '')

  // Switching Rattling -> Stoic clears free Warriors (2 -> 0) and reveals optional Discipline toggle (default OFF).
  selectSceptreOption(view, 'stoic')
  assert.equal(sceptreRadio(view, 'stoic').props.checked, true)
  assert.equal(sceptreRadio(view, 'rattling').props.checked, false)
  assert.ok(view.control('discipline-aura'), 'Stoic Sceptre reveals Discipline aura checkbox')
  assert.equal(view.control('discipline-aura').props.checked, false, 'Discipline defaults OFF when switching to Stoic')
  assertAbsent(view.control('discipline-level'), 'Discipline level input stays hidden while Discipline is unchecked')
  assert.match(text(sceptreGroup()), /Discipline reserves 0 Spirit natively/)
  assert.equal(sidebarSpiritNote(), 'Stoic Sceptre (Discipline off)')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 0)
  assert.equal(requests.at(-1).options.overrides.discipline_level, undefined)
  assert.equal(encodeShareUrl({ overrides: requests.at(-1).options.overrides, metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }), '?v=4&fw=0')

  // Toggling Discipline ON reveals Discipline level input; setting Level 5 adds +41 ES, updates sidebar, share URL, Copy, card details, and Trace.
  view.control('discipline-aura').props.onChange({ currentTarget: { checked: true } })
  assert.equal(view.control('discipline-aura').props.checked, true)
  assert.ok(view.control('discipline-level'), 'Discipline level input appears when checked')
  assert.equal(valueOf(view.control('discipline-level')), 7, 'Defaults to current Gem level clamped 1-20')
  assert.match(text(sceptreGroup()), /\+62 Total ES to minions in Presence · 0 Spirit natively/)
  view.control('discipline-level').props.onInput(inputEvent('5'))
  assert.equal(valueOf(view.control('discipline-level')), 5)
  assert.match(text(sceptreGroup()), /\+41 Total ES to minions in Presence · 0 Spirit natively/)
  assert.equal(sidebarSpiritNote(), 'Stoic Sceptre · Discipline Lv 5 (+41 ES)')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 0)
  assert.equal(requests.at(-1).options.overrides.discipline_level, 5)
  assert.equal(encodeShareUrl({ overrides: requests.at(-1).options.overrides, metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }), '?v=4&fw=0&disc=5')
  assert.match(text(view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')), /Discipline Lv 5 \(\+41 ES, 0 Spirit\)/)
  const withDisc5 = await runWorker(requests.at(-1))
  assert.ok(withDisc5.result, withDisc5.error)
  assert.equal(withDisc5.result.snapshot.resources.disciplineLevel, 5)
  assert.equal(withDisc5.result.snapshot.resources.extraShield, 41)
  workers.at(-1).onmessage({ data: withDisc5 })
  const discDetails = view.nodes().filter(n => n.props?.class === 'discipline-detail')
  assert.ok(discDetails.length > 0, 'Ranked cards display Discipline aura detail')
  assert.match(text(discDetails[0]), /Discipline Lv 5 \(\+41 ES\)/)
  const writes = [], previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.match(writes[0], /Sceptre aura: Discipline Lv 5 \(\+41 ES, 0 Spirit\)/)
  const ssrViews = await views(t)
  const discHtml = render(() => ssrViews.GeneratedResults({ result: withDisc5.result }))
  assert.match(discHtml, /Discipline Lv 5 \(\+41 ES\)/)
  const firstTrace = view.nodes().find(n => n.type === 'details' && n.props?.class === 'calculation-trace')
  assert.ok(firstTrace, 'Calculation trace renders on ranked card')
  firstTrace.props.onToggle({ currentTarget: { open: true } })
  assert.match(text(firstTrace), /\+ 41 ES \(Discipline Lv 5\)/)

  // Clearing Discipline level and blurring keeps the input mounted, does NOT silently run without Discipline, and rejects Compare/Save until a level is entered.
  const requestsBeforeClear = requests.length
  view.control('discipline-level').props.onInput(inputEvent(''))
  assert.ok(view.control('discipline-level'), 'Discipline level input remains mounted while temporarily cleared')
  view.control('discipline-level').props.onBlur?.({ currentTarget: { value: '' } })
  assert.equal(view.control('discipline-aura').props.checked, true, 'Discipline checkbox stays checked when level is blank')
  assert.equal(sidebarSpiritNote(), 'Stoic Sceptre · Discipline level unset')
  assert.equal(requests.length, requestsBeforeClear, 'Blurring blank Discipline level must not silently dispatch Discipline-off results')
  submit(false)
  assert.equal(requests.length, requestsBeforeClear, 'Compare rejects blank Discipline level instead of running without Discipline')
  assert.match(text(view.nodes().find(n => n.props?.role === 'alert')), /Discipline level is required\./)
  submit(true)
  assert.equal(requests.length, requestsBeforeClear, 'Save rejects blank Discipline level instead of saving Discipline-off inputs')
  assert.equal(items.get(savedInputsKey), undefined, 'Rejected blank Discipline save must not write to localStorage')
  view.control('discipline-level').props.onInput(inputEvent('20'))
  assert.match(text(sceptreGroup()), /\+328 Total ES to minions in Presence · 0 Spirit natively/)
  assert.equal(sidebarSpiritNote(), 'Stoic Sceptre · Discipline Lv 20 (+328 ES)')

  // Saving Stoic + Discipline Lv 20 persists and restores across reload.
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).free_warriors_from_sceptre, 0)
  assert.equal(JSON.parse(items.get(savedInputsKey)).discipline_level, 20)
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(sceptreRadio(view, 'stoic').props.checked, true)
  assert.equal(view.control('discipline-aura').props.checked, true)
  assert.equal(valueOf(view.control('discipline-level')), 20)
  assert.equal(sidebarSpiritNote(), 'Stoic Sceptre · Discipline Lv 20 (+328 ES)')

  // Switching back to Rattling restores 2 free Warriors and clears Discipline.
  selectSceptreOption(view, 'rattling')
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true)
  assertAbsent(view.control('discipline-aura'))
  assert.equal(sidebarSpiritNote(), 'Rattling Sceptre (2 free Warriors)')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2)
  assert.equal(requests.at(-1).options.overrides.discipline_level, undefined)

  // Selecting Other / no sceptre sets 0 free Warriors with no Discipline and updates sidebar note.
  selectSceptreOption(view, 'other')
  assert.equal(sceptreRadio(view, 'other').props.checked, true)
  assertAbsent(view.control('discipline-aura'))
  assertAbsent(customBanner())
  assert.equal(sidebarSpiritNote(), 'No Warrior sceptre')
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).free_warriors_from_sceptre, 0)
  assert.equal(JSON.parse(items.get(savedInputsKey)).discipline_level, undefined)
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(sceptreRadio(view, 'other').props.checked, true)
  assert.equal(sidebarSpiritNote(), 'No Warrior sceptre')
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 0)
  assert.equal(requests.at(-1).options.overrides.discipline_level, undefined)

  // Legacy saved input with custom count (3) loads cleanly, shows custom banner + sidebar note, and supports Reset to 2.
  view.dispose()
  items.set(savedInputsKey, JSON.stringify({ spirit: 100, effective_level: 7, free_warriors_from_sceptre: 3 }))
  view = await clientView(t, WorkerClass)
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true)
  assert.ok(customBanner(), 'Legacy custom count 3 shows custom count banner')
  assert.match(text(customBanner()), /Custom count: 3 free Warriors/)
  assert.equal(sidebarSpiritNote(), 'Custom: 3 free Warriors')
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 3)
  assert.match(text(view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')), /Free Warriors from sceptre3/)
  resetFreeBtn().props.onClick()
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true)
  assertAbsent(customBanner(), 'Reset to 2 clears custom count banner')
  assert.equal(sidebarSpiritNote(), 'Rattling Sceptre (2 free Warriors)')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2)

  // Share link with custom count (?v=1&fw=1) loads cleanly, shows singular custom text, and selecting Other switches to 0.
  view.dispose()
  const decodedCustom = decodeShareUrl('?v=1&fw=1', research, defaultPublicJournal)
  assert.equal(decodedCustom.error, undefined)
  assert.equal(decodedCustom.state.overrides.free_warriors_from_sceptre, 1)
  view = await clientView(t, WorkerClass, 'default', { share: decodedCustom })
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true)
  assert.match(text(customBanner()), /Custom count: 1 free Warrior/)
  assert.equal(sidebarSpiritNote(), 'Custom: 1 free Warrior')
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 1)
  selectSceptreOption(view, 'other')
  assert.equal(sceptreRadio(view, 'other').props.checked, true)
  assertAbsent(customBanner(), 'Selecting Other from custom count switches cleanly to 0')
  assert.equal(sidebarSpiritNote(), 'No Warrior sceptre')
  submit(false)
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 0)

  // Share link with ?v=1&fw=0 loads Other / no sceptre cleanly without turning on Discipline.
  view.dispose()
  const decodedZero = decodeShareUrl('?v=1&fw=0', research, defaultPublicJournal)
  assert.equal(decodedZero.error, undefined)
  view = await clientView(t, WorkerClass, 'default', { share: decodedZero })
  assert.equal(sceptreRadio(view, 'other').props.checked, true)
  assertAbsent(view.control('discipline-aura'))
  assertAbsent(customBanner())
  assert.equal(sidebarSpiritNote(), 'No Warrior sceptre')

  // Share link with ?v=1&fw=0&disc=5 loads Stoic Sceptre with Discipline Lv 5 active.
  view.dispose()
  const decodedStoic = decodeShareUrl('?v=1&fw=0&disc=5', research, defaultPublicJournal)
  assert.equal(decodedStoic.error, undefined)
  view = await clientView(t, WorkerClass, 'default', { share: decodedStoic })
  assert.equal(sceptreRadio(view, 'stoic').props.checked, true)
  assert.equal(view.control('discipline-aura').props.checked, true)
  assert.equal(valueOf(view.control('discipline-level')), 5)
  assert.equal(sidebarSpiritNote(), 'Stoic Sceptre · Discipline Lv 5 (+41 ES)')

  // Legacy saved inputs without free_warriors_from_sceptre migrate to the old default 2 (Rattling Sceptre).
  view.dispose()
  items.delete(savedInputsVersionKey)
  items.set(savedInputsKey, JSON.stringify({ spirit: 150, effective_level: 7 }))
  view = await clientView(t, WorkerClass)
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true, 'Legacy sparse saved record restores Rattling Sceptre (2 free Warriors)')
  assertAbsent(customBanner())
  assert.equal(sidebarSpiritNote(), 'Rattling Sceptre (2 free Warriors)')
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2, 'Legacy saved inputs without free_warriors_from_sceptre restore default 2')
  view.control('warrior-presence').props.onChange({ currentTarget: { checked: false } })
  assert.equal(sidebarSpiritNote(), '', 'Disabling Skeletal Warrior hides the sidebar Spirit note')
  submit(false)
  const withoutWarrior = await runWorker(requests.at(-1))
  assert.ok(withoutWarrior.result, withoutWarrior.error)
  assert.ok(withoutWarrior.result.rows.every(row => row.candidate.allocations.every(a => a.group !== 'warrior')), 'Unchecking Skeletal Warrior excludes free Warriors from every candidate')

  // Saving a neutral setup writes explicit free_warriors_from_sceptre: 0 so reloading restores Other / no sceptre (0).
  view.control('warrior-presence').props.onChange({ currentTarget: { checked: true } })
  selectSceptreOption(view, 'other')
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).free_warriors_from_sceptre, 0, 'Save persists explicit free_warriors_from_sceptre: 0')
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(sceptreRadio(view, 'other').props.checked, true, 'Saved neutral record with explicit 0 restores Other / no sceptre')
  assert.equal(sidebarSpiritNote(), 'No Warrior sceptre')
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 0)

  // Reset restores fresh Early campaign defaults (Rattling Sceptre, 2 free Warriors).
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(items.has(savedInputsKey), false)
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true)
  assertAbsent(customBanner())
  assert.equal(sidebarSpiritNote(), 'Rattling Sceptre (2 free Warriors)')
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2)
  assert.equal(requests.at(-1).options.overrides.discipline_level, undefined)
  const resetResult = await runWorker(requests.at(-1))
  assert.ok(resetResult.result, resetResult.error)
  assert.equal(resetResult.result.snapshot.resources.freeWarriorsFromSceptre.value, 2)
})

test("Your sceptre renders the 3-way sceptre selector with zero Spirit inputs while the Spirit helper sums flat Sceptre Spirit, gear, campaign and Beidat's Will", async t => {
  const { items } = browserStorage(t)
  const requests = []
  const view = await clientView(t, class { postMessage(request) { requests.push(request) } terminate() {} })
  const descendants = node => (node?.children ?? []).flatMap(child => [child, ...descendants(child)])
  const sceptreGroup = () => view.nodes().find(n => n.type === 'fieldset' && n.props?.class === 'sceptre-group')
  const helper = () => view.nodes().find(n => n.type === 'details' && n.props?.class?.includes('spirit-helper'))
  assert.equal(helper().props.open, undefined, 'Spirit helper is collapsed by default')
  assertAbsent(view.control('spirit-helper-sceptre-base'), 'Sceptre base Spirit input is removed')
  assertAbsent(view.control('spirit-helper-sceptre-increased'), 'Sceptre increased Spirit % input is removed')
  const sceptreInputs = descendants(sceptreGroup()).filter(node => node.type === 'input')
  assert.deepEqual(sceptreInputs.map(node => ({ name: node.props?.name, type: node.props?.type, value: node.props?.value })), [
    { name: 'sceptre-type', type: 'radio', value: 'rattling' },
    { name: 'sceptre-type', type: 'radio', value: 'stoic' },
    { name: 'sceptre-type', type: 'radio', value: 'other' },
  ], 'Your sceptre group renders the 3-way sceptre radio selector with zero Spirit inputs by default')
  const drawerNames = [
    'spirit-helper-campaign',
    'spirit-helper-sceptre',
    'spirit-helper-amulet',
    'spirit-helper-body-armour',
    'spirit-helper-helmet',
    'spirit-helper-beidats-will',
    'spirit-helper-other',
  ]
  const drawerControls = descendants(helper())
  for (const name of drawerNames) {
    const input = view.control(name)
    assert.ok(input, `Renders ${name}`)
    assert.equal(input.props.min, '0')
    assert.equal(input.props.step, '1')
    assert.equal(input.props.max, undefined, `${name} must not invent an unsourced maximum`)
    assert.equal(input.props.form, 'spirit-helper-form')
    assert.ok(drawerControls.includes(input), `${name} lives inside Spirit helper`)
  }
  assert.match(text(view.control('spirit-helper-sceptre').parent), /SceptreTotal Spirit printed on your Sceptre\./)
  assert.match(text(view.control('spirit-helper-beidats-will').parent), /Beidat's Will \(Max Life\)1\.0\.0 rate: 1 Spirit per 25 max Life\. Reserves 33% max Life\./)
  // Flat Sceptre Spirit inside the helper updates the summary badge and computed total cleanly.
  view.control('spirit-helper-sceptre').props.onInput(inputEvent('115'))
  assert.match(text(helper().children[0]), /Calculate Spirit from gear and campaign · 115 Spirit/)
  assert.match(text(helper()), /Computed total115 Spirit/)
  // Adding the remaining gear/campaign/Beidat fields computes the exact 357 Spirit total.
  view.control('spirit-helper-campaign').props.onInput(inputEvent('100'))
  view.control('spirit-helper-amulet').props.onInput(inputEvent('40'))
  view.control('spirit-helper-body-armour').props.onInput(inputEvent('35'))
  view.control('spirit-helper-helmet').props.onInput(inputEvent('25'))
  view.control('spirit-helper-beidats-will').props.onInput(inputEvent('818'))
  view.control('spirit-helper-other').props.onInput(inputEvent('10'))
  assert.match(text(helper().children[0]), /Calculate Spirit from gear and campaign · 357 Spirit/)
  assert.match(text(helper()), /Computed total357 Spirit/)
  assert.match(text(helper()), /Beidat's Will: \+32 Spirit/)
  const useButton = () => view.nodes().find(n => n.type === 'button' && n.props?.name === 'use-spirit-total')
  assert.equal(useButton().props.disabled, false)
  useButton().props.onClick()
  assert.equal(valueOf(view.control('spirit')), 357)
  assert.match(text(view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')), /Total Spirit357/)
  assert.equal(items.size, 0, 'Using Spirit total updates the draft without saving')
  view.control('spirit-helper-sceptre').props.onInput(inputEvent('-5'))
  assert.equal(useButton().props.disabled, true, 'Invalid Sceptre Spirit value disables Use this total')
  assert.match(text(helper()), /Sceptre Spirit must be a whole number 0 or greater/)
  view.control('spirit-helper-sceptre').props.onInput(inputEvent('115'))
  view.control('spirit-helper-beidats-will').props.onInput(inputEvent('-5'))
  assert.equal(useButton().props.disabled, true, 'Invalid Spirit helper value disables Use this total')
  assert.match(text(helper()), /must be a whole number 0 or greater/)
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(valueOf(view.control('spirit')), 220)
  assert.equal(valueOf(view.control('spirit-helper-campaign')), '')
  assert.equal(valueOf(view.control('spirit-helper-sceptre')), '')
  assert.equal(valueOf(view.control('spirit-helper-beidats-will')), '')
})

test('Support sockets control (2–5) updates labels, worker/CLI results, rendered slots, Copy, Save/restore and Reset', async t => {
  const { items } = browserStorage(t)
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const socketSelect = () => view.control('support-sockets')
  const fullToggleLabel = () => text(view.control('require-full-supports').parent)
  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  assert.equal(valueOf(socketSelect()), '4', 'Default support sockets is 4')
  assert.match(fullToggleLabel(), /Require full support sets \(4 per skill\)/)
  assert.match(fullToggleLabel(), /allow 0–4 supports per skill/)
  for (const count of [2, 3, 5, 4]) {
    socketSelect().props.onChange({ currentTarget: { value: String(count) } })
    assert.equal(valueOf(socketSelect()), String(count))
    assert.match(fullToggleLabel(), new RegExp(`Require full support sets \\(${count} per skill\\)`))
    assert.match(fullToggleLabel(), new RegExp(`allow 0–${count} supports per skill`))
    assert.match(text(view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')), new RegExp(`Default support sockets per skill${count}`))
  }
  // Test 2-socket full-set search, Copy summary, rendered slots, Save/restore, and CLI parity.
  socketSelect().props.onChange({ currentTarget: { value: '2' } })
  view.control('require-full-supports').props.onChange({ currentTarget: { checked: true } })
  view.control('spirit').props.onInput(inputEvent('60'))
  selectSceptreOption(view, 'other')
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).support_sockets, 2)
  assert.equal(JSON.parse(items.get(savedInputsKey)).require_full_supports, true)
  assert.equal(requests.at(-1).options.overrides.support_sockets, 2)
  assert.equal(requests.at(-1).options.overrides.require_full_supports, true)
  const twoResponse = await runWorker(requests.at(-1))
  assert.ok(twoResponse.result, twoResponse.error)
  assert.deepEqual(stable(twoResponse.result), stable(compareMinionOptions(defaultPublicJournal, research, requests.at(-1).options)))
  assert.equal(twoResponse.result.snapshot.resources.supportSockets, 2)
  assert.ok(twoResponse.result.rows.every(row => row.candidate.allocations.every(a => a.supports.length === 2)))
  workers.at(-1).onmessage({ data: twoResponse })
  const writes = [], previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.match(writes[0], /Support gem limit: Unlimited · 2 supports per skill/)
  assert.doesNotMatch(writes[0], /four|;/)
  const copiedSupportLines = writes[0].split('\n').filter(line => line.startsWith('Supports: '))
  assert.ok(copiedSupportLines.length > 0)
  for (const line of copiedSupportLines) assert.equal(line.slice('Supports: '.length).split(' | ').length, 2)
  const dir = mkdtempSync(join(tmpdir(), 'poe2-sockets-ui-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const planPath = join(dir, 'planning.json')
  writeFileSync(planPath, JSON.stringify(requests.at(-1).options.overrides))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', planPath], { encoding: 'utf8' })
  assert.match(cli, /2 support sockets per active group:/)
  assert.match(cli, /Support gem limit: Unlimited · 2 supports per skill/)
  // Test 5-socket partial-support search and SSR slot grid rendering (including mixed per-skill overrides).
  const ssrViews = await views(t)
  const fiveResponse = await runWorker({ journal: defaultPublicJournal, research, options: { overrides: { spirit: 50, free_warriors_from_sceptre: 1, effective_level: 7, support_sockets: 5, require_full_supports: false, max_support_gems: 3 } } })
  assert.ok(fiveResponse.result, fiveResponse.error)
  const fiveHtml = render(() => ssrViews.GeneratedResults({ result: fiveResponse.result }))
  assert.match(fiveHtml, /5 planned sockets/)
  assert.match(fiveHtml, /Support gem limit: 3 · 0–5 supports per skill/)
  assert.doesNotMatch(fiveHtml, /4 planned sockets|four supports/)
  const fiveLists = [...fiveHtml.matchAll(/<ul class="generated-supports" aria-label="([^"]+)" data-slots="(\d+)"[^>]*>([\s\S]*?)<\/ul>/g)]
  assert.ok(fiveLists.length > 0)
  assert.ok(fiveLists.every(([, , slots, body]) => slots === '5' && (body.match(/<li[ >]/g) ?? []).length === 5))
  assert.equal(fiveLists.reduce((n, [, , , body]) => n + (body.match(/Empty slot/g) ?? []).length, 0), fiveResponse.result.rows.reduce((n, row) => n + row.candidate.allocations.reduce((n, a) => n + 5 - a.supports.length, 0), 0))
  const mixedResponse = await runWorker({ journal: defaultPublicJournal, research, options: { overrides: { spirit: 50, free_warriors_from_sceptre: 1, effective_level: 7, support_sockets: 3, groups: { warrior: { support_sockets: 2 }, 'frost-mage': { support_sockets: 5 } } } } })
  assert.ok(mixedResponse.result, mixedResponse.error)
  const mixedHtml = render(() => ssrViews.GeneratedResults({ result: mixedResponse.result }))
  assert.match(mixedHtml, /2–5 per skill \(per-skill overrides\)/)
  assert.match(mixedHtml, /2 planned sockets/)
  assert.match(mixedHtml, /5 planned sockets/)
  assert.match(mixedHtml, /data-slots="2"/)
  assert.match(mixedHtml, /data-slots="5"/)
  // Restore saved 2-socket setup across reload.
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(valueOf(socketSelect()), '2', 'Reload restores saved support_sockets')
  assert.equal(requests.at(-1).options.overrides.support_sockets, 2)
  assert.match(fullToggleLabel(), /Require full support sets \(2 per skill\)/)
  // Older saved inputs without support_sockets default cleanly to 4.
  view.dispose()
  items.set(savedInputsKey, JSON.stringify({ spirit: 120, effective_level: 7 }))
  view = await clientView(t, WorkerClass)
  assert.equal(valueOf(socketSelect()), '4', 'Older saves without support_sockets default to 4')
  assert.equal(requests.at(-1).options.overrides.support_sockets, undefined)
  assert.match(fullToggleLabel(), /Require full support sets \(4 per skill\)/)
  // Reset clears custom support_sockets back to default 4.
  socketSelect().props.onChange({ currentTarget: { value: '5' } })
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).support_sockets, 5)
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(items.has(savedInputsKey), false)
  assert.equal(valueOf(socketSelect()), '4')
  assert.equal(requests.at(-1).options.overrides.support_sockets, undefined)
})

test('collapsible Step 1/2 cards, one-line summaries, path-of-summoner localStorage keys, forceStepsOpen, and plain-English hints', async t => {
  const { items } = browserStorage(t)
  const WorkerClass = class { postMessage() {} terminate() {} }
  let view = await clientView(t, WorkerClass)
  assert.equal(view.savedInputsKey, 'path-of-summoner:inputs:v1')
  assert.equal(view.stepsOpenKey, 'path-of-summoner:steps-open:v1')
  const stepNode = id => view.nodes().find(n => n.type === 'details' && n.props?.['data-step'] === id)
  const summaryText = id => text(stepNode(id).children[0].children[0].children.find(c => c.props?.class === 'step-collapsed-summary'))
  const advancedNode = () => view.nodes().find(n => n.type === 'details' && n.props?.class?.includes('generated-advanced'))
  const insideAdvanced = control => {
    for (let current = control?.parent; current; current = current.parent) if (current === advancedNode()) return true
    return false
  }
  // Core 5 + full-set toggle stay outside Advanced; secondary controls live inside collapsed Advanced.
  assert.equal(advancedNode().props.open, undefined, 'Advanced starts collapsed')
  for (const name of ['effective-level', 'gem-level-bonus', 'quality', 'support-sockets', 'max-support-gems', 'require-full-supports']) {
    assert.equal(insideAdvanced(view.control(name)), false, `${name} stays outside Advanced`)
  }
  for (const name of ['enemy-level']) {
    assert.equal(insideAdvanced(view.control(name)), true, `${name} lives inside Advanced`)
  }
  for (const removed of ['warrior-level', 'warrior-level-slider', 'warrior-follow-common', 'reset-per-skill-levels']) {
    assertAbsent(view.control(removed), `${removed} is removed now that levels live in the Minion pool`)
  }
  // Plain-English hints across Step 1 and Step 2 contain zero internal jargon.
  const step1And2Text = `${text(stepNode('step1'))}\n${text(stepNode('step2'))}`
  assert.doesNotMatch(step1And2Text, /Blank uses saved input|Engraving|Planning assumption/i)
  assert.match(text(view.control('effective-level').parent.parent), /Sets every minion you haven't changed in the Minion pool\. Also decides which skills are unlocked\./)
  assert.match(text(view.control('gem-level-bonus').parent.parent), /Enter the bonus from your gear\. It adds to each minion’s level without unlocking skills\./)
  // Step 1 and Step 2 default open without writing to localStorage.
  assert.equal(stepNode('step1').props.open, true)
  assert.equal(stepNode('step2').props.open, true)
  assert.equal(items.size, 0, 'First visit does not write collapse state or inputs to localStorage')
  assert.equal(summaryText('step1'), '220 Spirit · 2 free Warriors')
  assert.equal(summaryText('step2'), 'Gem level 7 (+1) · 4 sockets · 6 minions enabled')
  // Live one-line summary updates as draft changes.
  selectSceptreOption(view, 'rattling')
  view.control('spirit').props.onInput(inputEvent('258'))
  view.control('bones-of-ullr-efficiency').props.onInput(inputEvent('22'))
  assert.equal(summaryText('step1'), '258 Spirit · 2 free Warriors · 22% Ullr')
  view.control('warrior-presence').props.onChange({ currentTarget: { checked: false } })
  assert.equal(summaryText('step1'), '258 Spirit · 22% Ullr', 'Disabled Warriors omits free Warriors from Step 1 summary')
  assert.equal(summaryText('step2'), 'Gem level 7 (+1) · 4 sockets · 5 minions enabled')
  view.control('warrior-presence').props.onChange({ currentTarget: { checked: true } })
  selectSceptreOption(view, 'other')
  view.control('bones-of-ullr-efficiency').props.onInput(inputEvent('0'))
  assert.equal(summaryText('step1'), '258 Spirit', 'Zero free Warriors and zero Ullr render concise Step 1 summary')
  selectSceptreOption(view, 'stoic')
  view.control('discipline-aura').props.onChange({ currentTarget: { checked: true } })
  view.control('discipline-level').props.onInput(inputEvent('5'))
  assert.equal(summaryText('step1'), '258 Spirit · Discipline Lv 5 (+41 ES)', 'Active Discipline renders in Step 1 summary')
  selectSceptreOption(view, 'other')
  view.control('effective-level').props.onInput(inputEvent('10'))
  view.control('gem-level-bonus').props.onInput(inputEvent('2'))
  view.control('support-sockets').props.onChange({ currentTarget: { value: '5' } })
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  view.control('hound-presence').props.onChange({ currentTarget: { checked: true } })
  assert.equal(summaryText('step2'), 'Gem level 10 (+2) · 5 sockets · 8 minions enabled')
  // Compare stays manual and never auto-saves inputs.
  view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: '' } })
  assert.equal(items.has(savedInputsKey), false, 'Compare never auto-saves inputs')
  view.control('effective-level').props.onInput(inputEvent(''))
  assert.equal(summaryText('step2'), 'Gem level unset · 5 sockets')
  // Collapse/expand persists per card across remounts.
  stepNode('step1').props.onToggle({ currentTarget: { open: false } })
  assert.equal(stepNode('step1').props.open, false)
  assert.equal(stepNode('step2').props.open, true)
  assert.deepEqual(JSON.parse(items.get(stepsOpenKey)), { step1: false, step2: true })
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(stepNode('step1').props.open, false, 'Collapsed Step 1 persists across remount')
  assert.equal(stepNode('step2').props.open, true, 'Expanded Step 2 persists across remount')
  stepNode('step2').props.onToggle({ currentTarget: { open: false } })
  assert.deepEqual(JSON.parse(items.get(stepsOpenKey)), { step1: false, step2: false })
  // forceStepsOpen opens both cards without overwriting saved collapse state.
  view.dispose()
  view = await clientView(t, WorkerClass, 'default', { forceStepsOpen: true })
  assert.equal(stepNode('step1').props.open, true, 'forceStepsOpen opens Step 1 regardless of saved state')
  assert.equal(stepNode('step2').props.open, true, 'forceStepsOpen opens Step 2 regardless of saved state')
  assert.deepEqual(JSON.parse(items.get(stepsOpenKey)), { step1: false, step2: false }, 'forceStepsOpen does not overwrite saved collapse state on mount')
  stepNode('step1').props.onToggle({ currentTarget: { open: false } })
  assert.equal(stepNode('step1').props.open, false, 'User can still collapse manually during a shared-link view')
  assert.deepEqual(JSON.parse(items.get(stepsOpenKey)), { step1: false, step2: false }, 'Toggling under forceStepsOpen preserves saved collapse preference')
  // Conservative case keeps the conditional Spectre level hint.
  view.dispose()
  view = await clientView(t, WorkerClass, 'conservative')
  assert.match(text(view.control('effective-level').parent.parent), /Conservative uses level 7 Spectres\./)
  // Corrupt localStorage values fall back safely to open without throwing.
  for (const corrupt of ['{not-json', 'null', '[]', JSON.stringify({ step1: 'nope', step2: false })]) {
    view.dispose()
    items.set(stepsOpenKey, corrupt)
    view = await clientView(t, WorkerClass)
    assert.equal(stepNode('step1').props.open, true, `Corrupt value ${corrupt} falls back step1 to open`)
    assert.equal(stepNode('step2').props.open, corrupt.includes('false') ? false : true)
  }
  // Denied localStorage never throws on mount or toggle.
  view.dispose()
  const throwingStorage = { getItem() { throw new Error('denied') }, setItem() { throw new Error('quota') }, removeItem() { throw new Error('denied') } }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: throwingStorage })
  view = await clientView(t, WorkerClass)
  assert.equal(stepNode('step1').props.open, true)
  assert.equal(stepNode('step2').props.open, true)
  assert.doesNotThrow(() => stepNode('step1').props.onToggle({ currentTarget: { open: false } }))
  assert.equal(stepNode('step1').props.open, false)
})

test('floating action bar is Save-only, appears only while unsaved, and submits cleanly', async t => {
  const { items } = browserStorage(t)
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const floatingBars = () => view.nodes().filter(node => node.props?.class === 'floating-action-bar')
  const wrapper = () => view.nodes().find(node => node.props?.class === 'generated-comparison')
  const hasFloatingClass = () => Boolean(wrapper()?.props?.classList?.['has-floating-bar'])
  const submit = save => view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  // Untouched first visit hides the floating bar and never renders the removed stale-results notice.
  assert.equal(floatingBars().length, 0, 'Floating action bar starts hidden on untouched first visit')
  assert.equal(hasFloatingClass(), false)
  assert.equal(view.nodes().some(node => /Compare or Save inputs to apply the current overrides/.test(text(node))), false)
  // Editing any input shows exactly one Save-only floating bar with accessible region, Unsaved changes status, and Save inputs button.
  view.control('spirit').props.onInput(inputEvent('150'))
  assert.equal(floatingBars().length, 1, 'Exactly one floating action bar renders when inputs are unsaved')
  assert.equal(hasFloatingClass(), true)
  const bar = floatingBars()[0]
  assert.equal(bar.props.role, 'region')
  assert.equal(bar.props['aria-label'], 'Unsaved input changes')
  const status = view.nodes().find(node => node.props?.class === 'floating-action-status')
  assert.equal(status.props.role, 'status')
  assert.equal(status.props['aria-live'], 'polite')
  assert.equal(text(status), 'Unsaved changes')
  const barButtons = view.nodes().filter(node => node.type === 'button' && node.parent?.parent === bar)
  assert.deepEqual(barButtons.map(b => [text(b), b.props.type, b.props.form, b.props.name ?? '']), [
    ['Save inputs', 'submit', 'minion-planning', 'save-inputs'],
  ])
  // Compare / Save / Reset live only in the one setup card. The old in-form actions card is gone.
  assertAbsent(view.nodes().find(node => node.props?.class === 'planner-actions-bar'), 'The old in-form actions card is gone')
  const setupCard = view.nodes().find(node => node.type === 'aside' && node.props?.class === 'setup-sidebar')
  assert.match(text(setupCard), /Compare/)
  assert.match(text(setupCard), /Save/)
  assert.match(text(setupCard), /Reset default assumptions/)
  assert.doesNotMatch(text(setupCard), /Compare or Save inputs to apply the current overrides/)
  // Clicking Compare applies inputs without saving, so the Save-only bar remains visible until saved without claiming results are stale.
  submit(false)
  assert.equal(requests.at(-1).options.overrides.spirit, 150)
  assert.equal(items.has(savedInputsKey), false)
  assert.equal(floatingBars().length, 1, 'Floating action bar remains visible after Compare when changes are still unsaved')
  assert.equal(text(view.nodes().find(node => node.props?.class === 'floating-action-status')), 'Unsaved changes')
  // Clicking Save saves and hides the floating bar cleanly.
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).spirit, 150)
  assert.equal(floatingBars().length, 0, 'Floating action bar hides once saved')
  assert.equal(hasFloatingClass(), false)
  // Reloading with saved inputs keeps the floating bar hidden until edited, and reverting hides it again.
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(floatingBars().length, 0, 'Restored saved inputs start with floating bar hidden')
  view.control('spirit').props.onInput(inputEvent('200'))
  assert.equal(floatingBars().length, 1)
  view.control('spirit').props.onInput(inputEvent('150'))
  assert.equal(floatingBars().length, 0, 'Reverting back to saved inputs hides the floating bar')
  // Applying 200 without saving, then reverting draft to 150 (matching saved) hides the Save-only bar immediately.
  view.control('spirit').props.onInput(inputEvent('200'))
  submit(false)
  assert.equal(floatingBars().length, 1)
  view.control('spirit').props.onInput(inputEvent('150'))
  assert.equal(floatingBars().length, 0, 'Save-only floating bar hides when draft matches saved inputs')
  submit(false)
  assert.equal(floatingBars().length, 0, 'Re-applying saved setup keeps floating bar hidden')
  // Editing and resetting default assumptions hides the floating bar cleanly.
  view.control('spirit').props.onInput(inputEvent('220'))
  assert.equal(floatingBars().length, 1)
  view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
  assert.equal(items.has(savedInputsKey), false)
  assert.equal(floatingBars().length, 0, 'Reset default assumptions hides the floating bar')
})

test('ranked lineup cards and copied summaries show the compact Spectre 1.0 estimate chip only when a Spectre is included', async t => {
  const viewModule = await views(t)
  const label = viewModule.spectreEstimateChipLabel, detail = viewModule.spectreEstimateDetail
  assert.equal(label, 'Spectre · 1.0 estimate')
  assert.equal(detail, "Spell damage uses 1.0 Summon Spectre ×1.25 without the pre-1.0 attack ratio. Attack Spectres keep pinned 1.0 actor tables and estimated attack scaling. Vaal Guard (32) and Plague Harvester (60) use GhazzyTV 1.0 creator-observation Spirit defaults (2026-12-13, base vs build-reduced unknown), while other Spectres keep pre-1.0 costs.")
  const note = "Note: Spectre · 1.0 estimate. Spell damage uses 1.0 Summon Spectre ×1.25 without the pre-1.0 attack ratio. Attack Spectres keep pinned 1.0 actor tables and estimated attack scaling. Vaal Guard (32) and Plague Harvester (60) use GhazzyTV 1.0 creator-observation Spirit defaults (2026-12-13, base vs build-reduced unknown), while other Spectres keep pre-1.0 costs."
  assert.equal(viewModule.spectreEstimateCopyNote, note)
  assert.equal('spectrePre1Warning' in viewModule, false, 'The poe2-lln.12 warning box copy is gone')
  for (const value of [label, detail, note]) assert.doesNotMatch(value, /;/)
  const snapshot = prepareMinionComparison(defaultPublicJournal, research, { overrides: { spirit: 150, effective_level: 10 } }).snapshot
  assert.equal(viewModule.hasBindSpectre({ allocations: [{ group: 'frost-wraith', count: 1, supports: [] }] }, snapshot), true)
  assert.equal(viewModule.hasBindSpectre({ allocations: [{ group: 'lightning-wraith', count: 1, supports: [] }] }, snapshot), true)
  assert.equal(viewModule.hasBindSpectre({ allocations: [{ group: 'frost-wraith', count: 0, supports: [] }] }, snapshot), false)
  assert.equal(viewModule.hasBindSpectre({ allocations: [{ group: 'frost-mage', count: 2, supports: [] }, { group: 'warrior', count: 2, supports: [] }] }, snapshot), false)
  assert.equal(viewModule.hasBindSpectre({ allocations: [{ group: 'unknown-group', count: 1, supports: [] }] }, snapshot), false)

  for (const scenario of [
    { name: 'Frost Wraith lineup', groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['frost-wraith', 'warrior'].includes(s.id) }])), expectSpectre: true },
    { name: 'Lightning Wraith lineup', groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['lightning-wraith', 'warrior'].includes(s.id) }])), expectSpectre: true },
    { name: 'Non-Spectre lineup', groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['frost-mage', 'sniper', 'warrior'].includes(s.id) }])), expectSpectre: false },
  ]) {
    const result = compareMinionOptions(defaultPublicJournal, research, { overrides: { spirit: 150, effective_level: 10, groups: scenario.groups } })
    assert.ok(result.rows.length > 0, `${scenario.name} produces ranked lineups`)
    const workers = []
    const view = await clientView(t, class { constructor() { workers.push(this) } postMessage() {} terminate() {} })
    workers.at(-1).onmessage({ data: { result } })
    const cards = view.nodes().filter(node => node.type === 'article' && node.props?.class === 'army-card generated-card')
    assert.equal(cards.length, result.rows.length)
    const writes = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
    t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
    const copyButtons = view.nodes().filter(node => node.props?.name === 'copy-combination')
    let matchedExpected = 0
    for (let i = 0; i < result.rows.length; i++) {
      const hasSpectre = viewModule.hasBindSpectre(result.rows[i].candidate, result.snapshot)
      if (hasSpectre === scenario.expectSpectre) matchedExpected++
      const card = cards[i]
      const cardNodes = view.nodes().filter(node => { for (let n = node; n; n = n.parent) if (n === card) return true; return false })
      const summaryNode = card.children.find(c => c.type === 'details').children.find(c => c.type === 'summary')
      assert.equal(text(summaryNode).includes(label), false, `${scenario.name} card #${i + 1} keeps the chip out of the summary toggle`)
      assert.equal(cardNodes.some(node => node.props?.class?.includes?.('spectre-warning')), false, `${scenario.name} card #${i + 1} has no orange warning box`)
      const chips = cardNodes.filter(node => node.props?.name === 'spectre-estimate')
      const notes = cardNodes.filter(node => node.props?.class === 'spectre-estimate-note')
      assert.equal(chips.length, hasSpectre ? 1 : 0, `${scenario.name} card #${i + 1} chip matches Spectre presence`)
      assert.equal(notes.length, hasSpectre ? 1 : 0)
      if (hasSpectre) {
        const [chip] = chips, [detailNote] = notes
        assert.equal(chip.type, 'button')
        assert.equal(chip.props.type, 'button')
        assert.equal(text(chip), label)
        assert.equal(chip.props.title, detail, 'Desktop hover shows the native title tooltip')
        assert.equal(chip.parent.props.class, 'combination-actions', 'Chip sits beside Copy, outside the summary')
        assert.equal(chip.props['aria-controls'], detailNote.props.id)
        assert.ok(detailNote.props.id)
        assert.equal(text(detailNote), detail)
        assert.equal(chip.props['aria-expanded'], false)
        assert.equal(detailNote.props.hidden, true)
        chip.props.onClick()
        assert.equal(chip.props['aria-expanded'], true, 'Tap reveals the detail note')
        assert.equal(detailNote.props.hidden, false)
        chip.props.onClick()
        assert.equal(detailNote.props.hidden, true, 'Second tap hides it again')
      }
      await copyButtons[i].props.onClick()
      const copied = writes.at(-1)
      assert.equal(copied.split('\n').filter(line => line === note).length, hasSpectre ? 1 : 0, `${scenario.name} card #${i + 1} copy note matches Spectre presence`)
      assert.equal(copied.includes(label), hasSpectre)
      assert.doesNotMatch(copied, /;/)
    }
    assert.ok(matchedExpected > 0, `${scenario.name} exercised at least one matching lineup`)
    view.dispose()
  }
})

test('share links sync applied inputs to the URL, copy the exact link, and restore on a fresh mount without touching saved browser state', async t => {
  const saved = JSON.stringify({ ...defaultInputs, spirit: 77 })
  const collapsed = JSON.stringify({ step1: false, step2: false })
  const { items } = browserStorage(t, { [savedInputsKey]: saved, [stepsOpenKey]: collapsed })
  const { location, replaced, copied } = browserAddress(t, '', '#calculator')
  const workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request } terminate() {} }
  const mount = () => clientView(t, WorkerClass, 'default', {}, view => view.MinionOptions())
  let view = await mount()
  const node = predicate => view.nodes().find(predicate)
  const select = id => node(n => n.type === 'select' && n.props?.id === id)
  const stepOpen = id => node(n => n.type === 'details' && n.props?.['data-step'] === id).props.open
  const submit = (save = false) => node(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const shareStatus = () => node(n => n.props?.class === 'share-link-status')
  assert.equal(valueOf(view.control('spirit')), 77, 'Without a shared link, saved inputs load as before')
  assert.deepEqual(replaced, [], 'Loading saved inputs leaves the arriving URL alone')
  assert.equal(stepOpen('step1'), false, 'Saved collapse state still applies without a shared link')

  view.control('spirit').props.onInput(inputEvent('150'))
  view.control('effective-level').props.onInput(inputEvent('12'))
  view.control('quality').props.onInput(inputEvent('5'))
  view.control('support-sockets').props.onChange({ currentTarget: { value: '3' } })
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  view.control('hound-presence').props.onChange({ currentTarget: { checked: true } })
  assert.deepEqual(replaced, [], 'Typing unapplied drafts never touches the URL')
  submit()
  assert.equal(location.search, '?v=4&spirit=150&lvl=12&qual=5&sock=3&on=hound')
  assert.equal(location.hash, '#calculator', 'The hash is preserved')
  select('army-ranking').props.onChange({ currentTarget: { value: 'singleTarget' } })
  select('army-scenario').props.onChange({ currentTarget: { value: 'reducedUptime' } })
  view.control('support-variants').props.onChange({ currentTarget: { checked: true } })
  const sharedSearch = '?v=4&spirit=150&lvl=12&qual=5&sock=3&on=hound&metric=singleTarget&case=reducedUptime&variants=1'
  assert.equal(location.search, sharedSearch, 'Rank for, preset and support variants update the URL')
  assert.equal(replaced.length, 4, 'One replaceState per applied change')
  const applied = workers.at(-1).request.options

  const copyButton = view.control('copy-share-link')
  assert.equal(text(copyButton), 'Copy share link')
  assert.equal(shareStatus().props.role, 'status')
  assert.equal(shareStatus().props['aria-live'], 'polite')
  await copyButton.props.onClick()
  assert.equal(copied.at(-1), `https://summoner.example/${sharedSearch}#calculator`, 'The copied link is the synchronized address bar')
  assert.equal(text(shareStatus()), 'Share link copied.')
  view.control('spirit').props.onInput(inputEvent('300'))
  await copyButton.props.onClick()
  assert.equal(copied.at(-1), copied.at(-2), 'Unapplied edits stay out of the copied link')
  assert.equal(text(shareStatus()), 'Share link copied for the last compared inputs. Compare to include your edits.')
  assert.equal(items.get(savedInputsKey), saved, 'Compare and Copy share link never save inputs')

  // Fresh mount from the copied link.
  view.dispose()
  location.search = new URL(copied.at(-1)).search
  replaced.length = 0
  view = await mount()
  assert.equal(valueOf(view.control('spirit')), 150, 'The shared link beats saved inputs')
  assert.equal(valueOf(view.control('effective-level')), 12)
  assert.equal(valueOf(view.control('quality')), 5)
  assert.equal(view.control('support-sockets').props.value, '3')
  assert.equal(view.control('hound-presence').props.checked, true)
  assert.equal(select('army-ranking').props.value, 'singleTarget')
  assert.equal(select('army-scenario').props.value, 'reducedUptime')
  assert.equal(view.control('support-variants').props.checked, true)
  assert.deepEqual(workers.at(-1).request.options, applied, 'The first search uses exactly the shared setup')
  assert.equal(stepOpen('step1'), true, 'A shared link opens Step 1 over saved collapse state')
  assert.equal(stepOpen('step2'), true, 'A shared link opens Step 2 over saved collapse state')
  assert.equal(items.get(savedInputsKey), saved, 'Opening a shared link keeps saved inputs')
  assert.equal(items.get(stepsOpenKey), collapsed, 'Opening a shared link keeps saved collapse state')
  assert.deepEqual(replaced, [], 'The arriving shared URL stays as is')
  assertAbsent(node(n => n.props?.role === 'alert'))
  node(n => n.type === 'details' && n.props?.['data-step'] === 'step1').props.onToggle({ currentTarget: { open: false } })
  assert.equal(items.get(stepsOpenKey), collapsed, 'Collapsing during a shared view keeps the saved preference')
  assert.equal(text(node(n => n.props?.class === 'setup-sidebar-status')), 'Applied, not saved')
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).spirit, 150, 'Save inputs is the explicit way to keep a shared setup')

  // Reset with default view options returns to the clean pathname.
  select('army-ranking').props.onChange({ currentTarget: { value: 'averageDps' } })
  select('army-scenario').props.onChange({ currentTarget: { value: 'default' } })
  view.control('support-variants').props.onChange({ currentTarget: { checked: false } })
  node(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(replaced.at(-1), '/#calculator')
  assert.equal(location.search, '')

  // A malformed link shows a notice and falls back to saved inputs.
  view.dispose()
  items.set(savedInputsKey, saved)
  location.search = '?v=1&spirit=abc&lvl=12'
  view = await mount()
  assert.equal(text(node(n => n.props?.role === 'alert')), 'Shared link could not be loaded. Spirit must be a whole number. Showing your saved inputs instead.')
  assert.equal(valueOf(view.control('spirit')), 77)
  assert.equal(workers.at(-1).request.options.overrides.spirit, 77)
  assert.equal(stepOpen('step1'), false, 'An invalid link does not force the cards open')
  assert.equal(items.get(savedInputsKey), saved)
  view.dispose()
  items.delete(savedInputsKey)
  location.search = '?v=9'
  view = await mount()
  assert.equal(text(node(n => n.props?.role === 'alert')), 'Shared link could not be loaded. Shared link version is not supported. Showing the default setup instead.')
  assert.equal(workers.at(-1).request.options.overrides.spirit, 220)
  // Applying inputs clears the malformed-link alert once the URL is replaced.
  view.control('spirit').props.onInput(inputEvent('180'))
  submit(false)
  assertAbsent(node(n => n.props?.role === 'alert'), 'Comparing clears the malformed-link alert')

  // Valid shared link with sensitivity preset validates saved localStorage against default case (no false restore alert).
  view.dispose()
  const encounterSaved = JSON.stringify({
    spirit: 90, effective_level: 7, warrior_follows_common_level: true,
    combat: { uptime_basis: 'encounter', warrior_attack_uptime: 0.5 },
    groups: { warrior: { effective_level: 7, presence: { present: 0.6, acting: 0.5 } } },
  })
  items.set(savedInputsKey, encounterSaved)
  location.search = '?v=1&spirit=150&case=equalUptime'
  view = await mount()
  assertAbsent(node(n => n.props?.role === 'alert'), 'Saved encounter-uptime inputs do not trigger a false alert under a shared preset')
  view.control('spirit').props.onInput(inputEvent(''))
  assert.match(text(node(n => n.props?.class === 'setup-sidebar-summary')), /90 Spirit/, 'Valid saved inputs are still recognized for comparison')

  // Corrupted saved localStorage does not flash a restore alert when opening a valid shared link.
  view.dispose()
  items.set(savedInputsKey, '{bad-json')
  location.search = '?v=1&spirit=150'
  view = await mount()
  assertAbsent(node(n => n.props?.role === 'alert'), 'Corrupt localStorage stays silent when a valid shared link is active')

  // Unrelated tracking parameters are not a shared link.
  view.dispose()
  items.delete(savedInputsKey)
  location.search = '?utm_source=reddit'
  view = await mount()
  assertAbsent(node(n => n.props?.role === 'alert'))
})

test('real worker echoes requestId on progress, result, and error messages', async () => {
  const progressMessages = []
  const response = await runWorker({ journal, research, options: { overrides }, requestId: 42 }, (_update, raw) => progressMessages.push(raw))
  assert.ok(progressMessages.length > 0)
  assert.ok(progressMessages.every(message => message.requestId === 42), 'Every progress message echoes requestId')
  assert.equal(response.requestId, 42, 'Result message echoes requestId')
  assert.ok(response.result, response.error)

  const failure = await runWorker({ journal, research, options: { metric: 'invalidMetric' }, requestId: 99 })
  assert.equal(failure.requestId, 99, 'Error message echoes requestId')
  assert.match(failure.error, /Ranking metric/)
})

test('warm worker reuse and bounded 16-entry session LRU cache avoid redundant worker work across switches and evictions', async t => {
  browserStorage(t)
  browserAddress(t)
  const workers = [], allRequests = []
  const WorkerClass = class {
    constructor() { this.terminated = false; this.requests = []; workers.push(this) }
    postMessage(request) { this.request = request; this.requests.push(request); allRequests.push(request) }
    terminate() { this.terminated = true }
  }
  const view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  const node = predicate => view.nodes().find(predicate)
  const select = id => node(n => n.type === 'select' && n.props?.id === id)
  const busy = () => node(n => n.props?.['aria-busy'] !== undefined).props['aria-busy']
  const submitSpirit = spirit => {
    view.control('spirit').props.onInput(inputEvent(String(spirit)))
    node(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
  }
  const completeCurrent = () => {
    const worker = workers.at(-1)
    const request = worker.request
    const result = compareMinionOptions(request.journal, request.research, request.options)
    worker.onmessage({ data: { result, requestId: request.requestId } })
    return result
  }

  // Initial averageDps + default run (spirit 0 keeps calculations fast).
  submitSpirit(0)
  // Submitting while initial default (100) was still in-flight preempts worker 0 and spawns worker 1.
  assert.equal(workers.length, 2)
  assert.equal(workers[0].terminated, true)
  const warm = workers[1]
  const avgResult = completeCurrent()
  assert.equal(warm.terminated, false)
  assert.equal(busy(), false)

  // Switch to Boss DPS: reuses the SAME warm worker instance with increasing requestId.
  select('army-ranking').props.onChange({ currentTarget: { value: 'singleTarget' } })
  assert.equal(workers.length, 2, 'Metric switch after idle completion reuses the warm worker')
  assert.equal(warm.terminated, false)
  assert.equal(warm.requests.length, 2)
  assert.ok(warm.requests[1].requestId > warm.requests[0].requestId)
  const bossResult = completeCurrent()
  assert.equal(busy(), false)
  const bossCardIds = view.nodes().filter(n => n.props?.['data-candidate-id']).map(n => n.props['data-candidate-id'])

  // Switch to Pack DPS: still the SAME warm worker instance.
  select('army-ranking').props.onChange({ currentTarget: { value: 'multipleMobs' } })
  assert.equal(workers.length, 2)
  assert.equal(warm.requests.length, 3)
  assert.ok(warm.requests[2].requestId > warm.requests[1].requestId)
  completeCurrent()
  assert.equal(busy(), false)

  // Switch back to Boss DPS: served synchronously from LRU cache with zero worker postMessage.
  const requestsBeforeHit = allRequests.length
  select('army-ranking').props.onChange({ currentTarget: { value: 'singleTarget' } })
  assert.equal(allRequests.length, requestsBeforeHit, 'Cached Boss view does not post to the worker')
  assert.equal(workers.length, 2)
  assert.equal(warm.terminated, false)
  assert.equal(busy(), false)
  assert.deepEqual(view.nodes().filter(n => n.props?.['data-candidate-id']).map(n => n.props['data-candidate-id']), bossCardIds)
  assert.equal(bossResult.metric, 'singleTarget')

  // Switch preset to reducedUptime: cache miss reuses warm worker; returning to default hits cache.
  select('army-scenario').props.onChange({ currentTarget: { value: 'reducedUptime' } })
  assert.equal(workers.length, 2)
  assert.equal(allRequests.length, requestsBeforeHit + 1)
  completeCurrent()
  select('army-scenario').props.onChange({ currentTarget: { value: 'default' } })
  assert.equal(allRequests.length, requestsBeforeHit + 1, 'Returning to cached preset serves immediately from cache')
  assert.equal(busy(), false)

  // Fill the remaining LRU slots beyond 16 entries and verify LRU eviction preserves recently-used entries.
  // Cached so far (4 entries, oldest -> newest): avg/0, pack/0, boss/reducedUptime/0, boss/default/0.
  // Refresh avg/0 so pack/0 becomes the oldest entry.
  select('army-ranking').props.onChange({ currentTarget: { value: 'averageDps' } })
  assert.equal(allRequests.length, requestsBeforeHit + 1, 'Refreshing averageDps hits cache')
  assert.equal(avgResult.metric, 'averageDps')

  // Add 13 distinct new entries (spirit 1..13 under averageDps/default) -> total 17 insertions, evicting pack/0.
  for (let spirit = 1; spirit <= 13; spirit++) {
    submitSpirit(spirit)
    completeCurrent()
  }
  assert.equal(workers.length, 2, 'All 13 sequential completed runs reuse the single warm worker')
  const countBeforeChecks = allRequests.length

  // avg/0 was refreshed right before the 13 insertions, so it must still be cached!
  submitSpirit(0)
  assert.equal(allRequests.length, countBeforeChecks, 'Recently used entry stays in the 16-entry LRU cache')
  assert.equal(busy(), false)

  // pack/0 was the least-recently-used entry, so it must have been evicted and require a worker run!
  select('army-ranking').props.onChange({ currentTarget: { value: 'multipleMobs' } })
  assert.equal(allRequests.length, countBeforeChecks + 1, 'Evicted least-recently-used entry triggers a fresh worker request')
  assert.equal(busy(), true)
  completeCurrent()
  assert.equal(busy(), false)

  // Unmounting terminates the idle warm worker cleanly.
  assert.equal(warm.terminated, false)
  view.dispose()
  assert.equal(warm.terminated, true, 'Component unmount terminates an idle warm worker')
  assert.equal(warm.onmessage, null)
  assert.equal(warm.onerror, null)
  assert.equal(warm.onmessageerror, null)
})

test('in-flight preemption, stale requestId guard, cache-hit preemption, and worker error recovery stay race-free', async t => {
  browserStorage(t)
  browserAddress(t)
  const workers = []
  const WorkerClass = class {
    constructor() { this.terminated = false; this.requests = []; workers.push(this) }
    postMessage(request) { this.request = request; this.requests.push(request) }
    terminate() { this.terminated = true }
  }
  const view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  const node = predicate => view.nodes().find(predicate)
  const select = id => node(n => n.type === 'select' && n.props?.id === id)
  const busy = () => node(n => n.props?.['aria-busy'] !== undefined).props['aria-busy']
  const alert = () => node(n => n.props?.role === 'alert')

  // Complete initial averageDps run (cached) using fast spirit 0.
  view.control('spirit').props.onInput(inputEvent('0'))
  node(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
  const workerA = workers.at(-1)
  const avgResult = compareMinionOptions(workerA.request.journal, workerA.request.research, workerA.request.options)
  workerA.onmessage({ data: { result: avgResult, requestId: workerA.request.requestId } })
  assert.equal(busy(), false)

  // Start Boss DPS (in-flight on warm workerA), then preempt with Pack DPS before Boss completes.
  select('army-ranking').props.onChange({ currentTarget: { value: 'singleTarget' } })
  const bossRequestId = workerA.request.requestId
  assert.equal(busy(), true)
  select('army-ranking').props.onChange({ currentTarget: { value: 'multipleMobs' } })
  assert.equal(workerA.terminated, true, 'Preempting an in-flight search terminates the busy worker immediately')
  const workerC = workers.at(-1)
  assert.notEqual(workerC, workerA)
  const packRequestId = workerC.request.requestId
  assert.ok(packRequestId > bossRequestId)

  // Stale progress and result carrying the superseded requestId are ignored even on the active worker handler.
  workerC.onmessage({ data: { progress: { stage: 'ranking', fraction: 0.9, completedCandidates: 9, totalCandidates: 10, elapsedMs: 100, estimatedTotalMs: 110 }, requestId: bossRequestId } })
  assert.equal(node(n => n.type === 'progress').props['attr:value'], undefined, 'Stale progress with old requestId is ignored')
  workerC.onmessage({ data: { result: avgResult, requestId: bossRequestId } })
  assert.equal(busy(), true, 'Stale result with old requestId is ignored')

  // Matching requestId completes Pack DPS cleanly.
  const packResult = compareMinionOptions(workerC.request.journal, workerC.request.research, workerC.request.options)
  workerC.onmessage({ data: { result: packResult, requestId: packRequestId } })
  assert.equal(busy(), false)

  // Start Boss DPS again (miss, in-flight on warm workerC), then switch back to cached averageDps mid-flight.
  select('army-ranking').props.onChange({ currentTarget: { value: 'singleTarget' } })
  assert.equal(workers.at(-1), workerC)
  assert.equal(busy(), true)
  const workerCountBeforeCacheHit = workers.length
  select('army-ranking').props.onChange({ currentTarget: { value: 'averageDps' } })
  assert.equal(workerC.terminated, true, 'Cache hit while another search is in-flight terminates the busy worker')
  assert.equal(workers.length, workerCountBeforeCacheHit, 'Cache hit does not spawn a new worker')
  assert.equal(busy(), false)

  // Worker error discards the worker, does not cache the error, and subsequent retry spawns a fresh worker and succeeds.
  select('army-ranking').props.onChange({ currentTarget: { value: 'singleTarget' } })
  const brokenWorker = workers.at(-1)
  assert.notEqual(brokenWorker, workerC)
  brokenWorker.onerror()
  assert.equal(brokenWorker.terminated, true)
  assert.equal(busy(), false)
  assert.match(text(alert()), /The comparison worker failed/)

  // Switch away to cached averageDps (clears alert) and back to Boss DPS (must NOT serve cached error!).
  select('army-ranking').props.onChange({ currentTarget: { value: 'averageDps' } })
  assertAbsent(alert())
  assert.equal(busy(), false)
  select('army-ranking').props.onChange({ currentTarget: { value: 'singleTarget' } })
  const recoveredWorker = workers.at(-1)
  assert.notEqual(recoveredWorker, brokenWorker, 'Error recovery spawns a fresh worker')
  assert.equal(busy(), true)
  const bossResult = compareMinionOptions(recoveredWorker.request.journal, recoveredWorker.request.research, recoveredWorker.request.options)
  recoveredWorker.onmessage({ data: { result: bossResult, requestId: recoveredWorker.request.requestId } })
  assert.equal(busy(), false)
  assertAbsent(alert())
  assert.equal(recoveredWorker.terminated, false)
})

test('Pin toggles, Support pool filters, worker, Copy and CLI agree on search constraints', async t => {
  const saved = { spirit: 120, effective_level: 13, quality: 0, require_full_supports: false, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'frost-mage', 'brute', 'hound'].includes(s.id) }])) }
  browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const workers = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage(request) { this.request = request } terminate() {} })
  const pin = id => view.control(`${id}-pin`)
  assert.equal(pin('brute').props['aria-pressed'], false)
  assert.equal(pin('brute').props.title, 'Require at least one in every ranked lineup')
  assert.equal(pin('brute').props.disabled, false)
  assert.equal(pin('sniper').props.disabled, true, 'Unchecked minions cannot be pinned')
  pin('brute').props.onClick()
  assert.equal(pin('brute').props['aria-pressed'], true)
  assert.equal(text(pin('brute')), 'Pinned')
  pin('hound').props.onClick()
  const step2 = () => text(view.nodes().find(n => n.type === 'details' && n.props['data-step'] === 'step2').children[0])
  assert.match(step2(), /· 2 pinned/)
  // Support pool: grouped checkboxes, Exclude utility and Select all.
  const pool = view.nodes().find(n => n.type === 'details' && n.props.class?.includes('support-pool'))
  assert.match(text(pool), /All 42 supports/)
  assert.match(text(pool), /Scored[\s\S]*Utility/)
  assert.match(text(pool), /Multishot ITier 1 · \+5 Dex[\s\S]*Multishot IITier 2 · \+5 Dex/)
  assert.match(text(pool), /Brutality ITier 1 · \+5 Str[\s\S]*Brutality IITier 2 · \+5 Str/)
  assert.match(text(pool), /Rage ITier 1 · \+5 Str[\s\S]*Rage IITier 4 · \+5 Str/)
  assert.match(text(pool), /Elemental PenetrationTier 2 · \+5 Int/)
  assert.match(text(pool), /Minion MasteryTier 5 · \+5 Int/)
  assert.match(text(pool), /CorrosionTier 1 · \+5 Dex/)
  assert.match(text(pool), /Escalating PoisonTier 1 · \+5 Dex[\s\S]*Deadly Poison ITier 2 · \+5 Dex[\s\S]*Deadly Poison IITier 4 · \+5 Dex[\s\S]*Swift Affliction ITier 1 · \+5 Dex[\s\S]*Swift Affliction IITier 3 · \+5 Dex/)
  assert.match(text(pool), /Armour Demolisher ITier 1 · \+5 Str[\s\S]*Armour Demolisher IITier 3 · \+5 Str/)
  assert.equal(view.control('support-multishot-i').props.checked, true)
  assert.equal(view.control('support-multishot-ii').props.checked, true)
  assert.equal(view.control('support-rage-ii').props.checked, true)
  assert.equal(view.control('support-elemental-penetration').props.checked, true)
  assert.equal(view.control('support-minion-mastery').props.checked, true)
  assert.equal(view.control('support-corrosion').props.checked, true)
  assert.equal(view.control('support-escalating-poison').props.checked, true)
  assert.equal(view.control('support-deadly-poison-i').props.checked, true)
  assert.equal(view.control('support-deadly-poison-ii').props.checked, true)
  assert.equal(view.control('support-swift-affliction-i').props.checked, true)
  assert.equal(view.control('support-swift-affliction-ii').props.checked, true)
  assert.equal(view.control('support-armour-demolisher-i').props.checked, true)
  assert.equal(view.control('support-armour-demolisher-ii').props.checked, true)
  assert.equal(view.control('support-elemental-army').props.checked, true)
  view.control('exclude-utility-supports').props.onClick()
  for (const name of ['elemental-army', 'last-gasp', 'maim', 'deep-freeze']) assert.equal(view.control(`support-${name}`).props.checked, false)
  for (const name of ['armour-demolisher-i', 'armour-demolisher-ii', 'corrosion', 'escalating-poison', 'deadly-poison-i', 'deadly-poison-ii', 'swift-affliction-i', 'swift-affliction-ii', 'elemental-penetration', 'minion-mastery']) assert.equal(view.control(`support-${name}`).props.checked, true)
  assert.match(text(view.nodes().find(n => n.type === 'details' && n.props.class?.includes('support-pool'))), /38 of 42 supports · 4 excluded/)
  assert.match(step2(), /· 4 supports off/)
  view.control('support-pool-select-all').props.onClick()
  assert.equal(view.control('support-maim').props.checked, true)
  view.control('exclude-utility-supports').props.onClick()
  view.control('support-muster').props.onChange({ currentTarget: { checked: false } })
  assert.match(step2(), /· 5 supports off/)
  const overridesPanel = () => text(view.nodes().find(n => n.type === 'details' && n.props['aria-label'] === 'Current overrides'))
  assert.match(overridesPanel(), /Pinned minionsSkeletal Brute, Infernal Hound/)
  assert.match(overridesPanel(), /Excluded supportsDeep Freeze, Elemental Army, Last Gasp, Maim, Muster/)
  view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: '' } })
  const request = workers.at(-1).request
  assert.deepEqual(request.options.overrides.required_groups, ['brute', 'hound'])
  assert.deepEqual(request.options.overrides.excluded_supports, ['Deep Freeze', 'Elemental Army', 'Last Gasp', 'Maim', 'Muster'])
  const response = await runWorker(request)
  assert.ok(response.result, response.error)
  assert.deepEqual(stable(response.result), stable(compareMinionOptions(defaultPublicJournal, research, request.options)))
  assert.ok(response.result.rows.length)
  for (const row of response.result.rows) {
    assert.ok(['brute', 'hound'].every(id => row.candidate.allocations.some(a => a.group === id)))
    assert.ok(row.candidate.allocations.every(a => a.supports.every(name => !request.options.overrides.excluded_supports.includes(name))))
    assert.equal(row.candidate.scenario.id, 'regular')
  }
  workers.at(-1).onmessage({ data: { ...response, requestId: request.requestId } })
  const constraintLine = 'Pinned minions: Skeletal Brute, Infernal Hound · Excluded supports (5 of 42): Deep Freeze, Elemental Army, Last Gasp, Maim, Muster'
  assert.ok(view.nodes().some(n => n.type === 'p' && text(n) === `${constraintLine}.`))
  assert.ok(view.nodes().some(n => n.type === 'p' && text(n).includes('Muster is excluded from the support pool')))
  const writes = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator })
  await view.control('copy-combination').props.onClick()
  assert.ok(writes[0].includes(constraintLine))
  assert.doesNotMatch(writes[0], /;/)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-constraints-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'planning.json')
  writeFileSync(path, JSON.stringify(request.options.overrides))
  const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', path], { encoding: 'utf8' })
  assert.ok(cli.includes(`Search constraints: ${constraintLine}.`))
  for (const [i, row] of response.result.rows.entries()) assert.ok(cli.includes(`#${i + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ')}`))
  // Unchecking a pinned minion unpins it in the draft.
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  view.control('hound-presence').props.onChange({ currentTarget: { checked: false } })
  assert.equal(pin('hound').props['aria-pressed'], false)
  assert.match(overridesPanel(), /Pinned minionsSkeletal Brute(?!,)/)
  view.control('clear-pins').props.onClick()
  assert.doesNotMatch(overridesPanel(), /Pinned minions/)
  assertAbsent(view.control('clear-pins'))
})

test('A saved pin on a locked minion stays visible and unpinnable', async t => {
  const saved = { effective_level: 7, required_groups: ['brute'], groups: { brute: { summoned: true } } }
  browserStorage(t, { [savedInputsKey]: JSON.stringify(saved) })
  const view = await clientView(t)
  // Visible and unpinnable right away, before toggling Show unavailable.
  assert.equal(view.control('show-unavailable-minions').props.checked, false)
  const pin = view.control('brute-pin')
  assert.ok(pin, 'Locked pinned minion must remain visible without Show unavailable')
  assert.equal(pin.props['aria-pressed'], true)
  assert.equal(pin.props.disabled, false)
  assert.ok(view.nodes().some(n => n.type === 'small' && text(n) === 'Pinned but not available. Unpin it or enable it to get lineups.'))
  pin.props.onClick()
  assertAbsent(view.control('brute-pin'), 'Unpinned locked minion hides again when Show unavailable is off')
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  assert.equal(view.control('brute-pin').props['aria-pressed'], false)
  assert.equal(view.control('brute-pin').props.disabled, true)
})

test('MinionPool cost badges update live in the draft and breakpoints stay inside expanded army cards', async t => {
  browserStorage(t)
  const workers = []
  const view = await clientView(t, class { constructor() { this.requests = []; workers.push(this) } postMessage(request) { this.request = request; this.requests.push(request) } terminate() {} })
  const descendants = node => (node.children ?? []).flatMap(child => [child, ...descendants(child)])
  const ancestors = node => node.parent ? [node.parent, ...ancestors(node.parent)] : []
  const badge = id => { const found = descendants(view.control(`${id}-presence`).parent).find(n => n.props?.class === 'minion-cost-badge'); return found && text(found) }
  const requests = () => workers.reduce((n, w) => n + w.requests.length, 0)
  const response = await runWorker(workers.at(-1).request)
  assert.ok(response.result, response.error)
  workers.at(-1).onmessage({ data: response })
  const { result } = response
  const blocks = view.nodes().filter(n => n.props?.class === 'spirit-breakpoints')
  const expected = result.rows.map(({ candidate }) => formatSpiritBreakpoints(nextSpiritBreakpoints(result.snapshot, candidate.allocations, candidate.resources.spirit.remaining))).filter(lines => lines.additions || lines.passives)
  assert.ok(expected.length, 'Default lineups have an expandable paid minion')
  assert.equal(blocks.length, expected.length)
  for (const [i, block] of blocks.entries()) {
    assert.equal(text(block), [expected[i].additions, expected[i].passives].filter(Boolean).join(''))
    assert.match(text(block), /^Next Spirit breakpoints: \d+ spare · /)
    assert.doesNotMatch(text(block), /;/)
    assert.ok(ancestors(block).some(n => n.props?.class === 'generated-detail'), 'Breakpoints live in the expanded card body')
    assert.ok(!ancestors(block).some(n => n.type === 'summary'), 'Collapsed summary headers stay clean')
  }
  for (const summary of view.nodes().filter(n => n.type === 'summary' && n.props?.class === 'list-heading army-heading')) assert.doesNotMatch(text(summary), /breakpoint|Efficiency check/)
  const posted = requests()
  // Keep the Spirit breakpoint examples at 100 Spirit and effective level 7.
  view.control('spirit').props.onInput(inputEvent('100'))
  view.control('gem-level-bonus').props.onInput(inputEvent('0'))
  assert.equal(badge('warrior'), '2 free + 23 Spirit · max 6')
  assert.equal(badge('frost-mage'), '46 Spirit · max 2')
  assert.equal(badge('sniper'), '35 Spirit · max 2')
  selectSceptreOption(view, 'other')
  assert.equal(badge('warrior'), '23 Spirit · max 4')
  selectSceptreOption(view, 'rattling')
  view.control('ascendancy-class').props.onChange({ currentTarget: { value: 'infernalist' } })
  assert.equal(badge('warrior'), '2 free + 23 Spirit · max 6')
  assert.equal(badge('hound'), '0 Spirit')
  assert.ok(!descendants(view.control('hound-presence').parent).some(n => n.type === 'small' && text(n).includes('0 Spirit')), 'Hound states its cost once')
  view.control('spirit').props.onInput(inputEvent('200'))
  assert.equal(badge('frost-mage'), '46 Spirit · max 4', 'Spirit edits update before Compare')
  view.control('bones-of-ullr-efficiency').props.onInput(inputEvent('22'))
  assert.equal(badge('frost-mage'), '38 Spirit · max 5', 'round(46 / 1.22)')
  assert.equal(badge('warrior'), '2 free + 19 Spirit · max 12', 'round(23 / 1.22)')
  view.control('reservation-passive-33240').props.onChange({ currentTarget: { checked: true } })
  assert.equal(badge('frost-mage'), '34 Spirit · max 5', 'round(46 / 1.34)')
  view.control('effective-level').props.onInput(inputEvent('10'))
  assert.equal(badge('frost-mage'), '32 Spirit · max 6', 'Level 10 base 43, round(43 / 1.34)')
  assert.equal(badge('warrior'), '2 free + 16 Spirit · max 14', 'Warrior follows the common level, round(22 / 1.34)')
  assert.equal(requests(), posted, 'Badges are draft readouts and never start a search')
})

// Shared harness for auto-compare: mocked setTimeout, recorded worker requests and URL replacements.
async function autoCompareView(t) {
  const { items } = browserStorage(t)
  const { location, replaced } = browserAddress(t)
  const workers = [], allRequests = []
  const view = await clientView(t, class {
    constructor() { this.terminated = false; this.requests = []; workers.push(this) }
    postMessage(request) { this.request = request; this.requests.push(request); allRequests.push(request) }
    terminate() { this.terminated = true }
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const form = () => view.nodes().find(node => node.type === 'form')
  return {
    view, items, location, replaced, workers, allRequests,
    spirit: value => view.control('spirit').props.onInput(inputEvent(value)),
    compare: () => form().props.onSubmit({ preventDefault() {}, submitter: { name: '' } }),
    save: () => form().props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } }),
    complete() {
      const { request } = workers.at(-1)
      workers.at(-1).onmessage({ data: { result: compareMinionOptions(request.journal, request.research, request.options), requestId: request.requestId } })
    },
    cards: () => view.nodes().filter(node => node.props?.['data-candidate-id']).length,
    alerts: () => view.nodes().filter(node => node.props?.role === 'alert').map(text),
    pending: () => view.nodes().some(node => node.props?.class === 'floating-action-bar'),
  }
}

test('auto-compare coalesces rapid edits into one search after the quiet period and updates the URL once', async t => {
  const ui = await autoCompareView(t)
  assert.equal(ui.view.autoCompareDelayMs, 500)
  // Start from a fast, completed search at 40 Spirit.
  ui.compare(); ui.spirit('40'); ui.compare(); ui.complete()
  const warm = ui.workers.at(-1), requests = ui.allRequests.length, urls = ui.replaced.length
  assert.ok(ui.cards() > 0)
  for (const value of ['45', '50', '55']) { ui.spirit(value); t.mock.timers.tick(200) }
  t.mock.timers.tick(ui.view.autoCompareDelayMs - 201)
  assert.equal(ui.allRequests.length, requests, 'No search starts while edits keep arriving')
  assert.equal(ui.replaced.length, urls, 'Draft keystrokes never touch the address bar')
  assert.ok(ui.cards() > 0, 'Earlier results stay visible during the quiet period')
  assert.equal(ui.pending(), true)
  t.mock.timers.tick(1)
  assert.equal(ui.allRequests.length, requests + 1, 'Exactly one search runs after the pause')
  assert.equal(ui.allRequests.at(-1).options.overrides.spirit, 55, 'The search uses the final draft')
  assert.equal(ui.workers.at(-1), warm, 'The idle warm worker is reused')
  assert.equal(warm.terminated, false)
  assert.deepEqual(ui.replaced.slice(urls), ['/?v=4&spirit=55'], 'The address bar updates once for the settled inputs')
  t.mock.timers.tick(5000)
  assert.equal(ui.allRequests.length, requests + 1, 'No polling follows the applied search')
  assert.equal(ui.replaced.length, urls + 1)
  assert.equal(ui.items.has(savedInputsKey), false, 'Auto-compare never saves inputs')
})

test('auto-compare ignores edits that return to the applied inputs', async t => {
  const ui = await autoCompareView(t)
  ui.spirit('40'); ui.compare(); ui.complete()
  const requests = ui.allRequests.length, urls = ui.replaced.length
  ui.spirit('200'); t.mock.timers.tick(200); ui.spirit('40')
  t.mock.timers.tick(2000)
  const allow = ui.view.control('support-maim')
  allow.props.onChange({ currentTarget: { checked: false } })
  t.mock.timers.tick(100)
  ui.view.control('support-maim').props.onChange({ currentTarget: { checked: true } })
  t.mock.timers.tick(2000)
  assert.equal(ui.allRequests.length, requests, 'Reverted edits start no search')
  assert.equal(ui.replaced.length, urls, 'Reverted edits leave the address bar alone')
  assert.equal(ui.items.has(savedInputsKey), false)
})

test('auto-compare cancels an in-flight search, ignores its stale reply and serves repeated inputs from the cache', async t => {
  const ui = await autoCompareView(t)
  ui.spirit('40'); ui.compare(); ui.complete()
  const warm = ui.workers.at(-1)
  // Search A stays in flight while the user edits again.
  ui.spirit('45'); t.mock.timers.tick(ui.view.autoCompareDelayMs)
  assert.equal(ui.workers.at(-1), warm)
  const staleRequest = warm.request, staleReply = warm.onmessage
  ui.spirit('50'); t.mock.timers.tick(ui.view.autoCompareDelayMs - 1)
  assert.equal(warm.terminated, false, 'Search A keeps running until the edit settles')
  t.mock.timers.tick(1)
  assert.equal(warm.terminated, true, 'The busy worker for search A is terminated before search B')
  const fresh = ui.workers.at(-1)
  assert.notEqual(fresh, warm)
  assert.equal(fresh.request.options.overrides.spirit, 50)
  staleReply({ data: { result: compareMinionOptions(staleRequest.journal, staleRequest.research, staleRequest.options), requestId: staleRequest.requestId } })
  assert.equal(ui.cards(), 0, 'The stale reply from search A is ignored')
  ui.complete()
  assert.ok(ui.cards() > 0)
  // An idle warm worker is reused, and returning to completed inputs hits the cache.
  ui.spirit('55'); t.mock.timers.tick(ui.view.autoCompareDelayMs)
  assert.equal(ui.workers.at(-1), fresh)
  assert.equal(fresh.terminated, false)
  assert.equal(fresh.requests.length, 2)
  ui.complete()
  ui.spirit('50'); t.mock.timers.tick(ui.view.autoCompareDelayMs)
  assert.equal(fresh.requests.length, 2, 'Cached inputs post no worker message')
  assert.ok(ui.cards() > 0)
  assert.equal(ui.location.search, '?v=4&spirit=50')
})

test('auto-compare waits through cleared or invalid fields without clearing results or alerting', async t => {
  const ui = await autoCompareView(t)
  ui.spirit('0'); ui.compare(); ui.complete()
  const requests = ui.allRequests.length, urls = ui.replaced.length, cards = ui.cards()
  ui.spirit('')
  t.mock.timers.tick(2000)
  assert.equal(ui.allRequests.length, requests, 'A cleared Spirit field does not apply the fallback mid-edit')
  assert.equal(ui.cards(), cards, 'The last valid results stay visible')
  assert.deepEqual(ui.alerts(), [], 'Partial edits never raise an alert')
  assert.equal(ui.replaced.length, urls)
  ui.view.control('effective-level').props.onInput(inputEvent(''))
  ui.spirit('5')
  t.mock.timers.tick(2000)
  assert.equal(ui.allRequests.length, requests, 'An invalid draft never auto-applies')
  assert.deepEqual(ui.alerts(), [])
  assert.equal(ui.cards(), cards)
  // Explicit Compare still validates and explains the problem.
  ui.compare()
  assert.equal(ui.alerts().length, 1)
  assert.match(ui.alerts()[0], /Gem level is required\. Previous applied inputs remain active\./)
  ui.view.control('effective-level').props.onInput(inputEvent('7'))
  t.mock.timers.tick(ui.view.autoCompareDelayMs)
  assert.equal(ui.allRequests.length, requests + 1, 'Finishing the edit auto-compares the valid draft')
  assert.equal(ui.allRequests.at(-1).options.overrides.spirit, 5)
  assert.deepEqual(ui.alerts(), [], 'A successful auto-compare clears the earlier input error')
  assert.equal(ui.items.has(savedInputsKey), false)
})

test('Compare flushes a pending auto-compare, Save stays manual and unmounting clears the timer', async t => {
  const ui = await autoCompareView(t)
  ui.spirit('0'); ui.compare(); ui.complete()
  const requests = ui.allRequests.length
  ui.spirit('5')
  ui.compare()
  assert.equal(ui.allRequests.length, requests + 1, 'Compare runs immediately')
  t.mock.timers.tick(2000)
  assert.equal(ui.allRequests.length, requests + 1, 'The flushed timer never fires a duplicate search')
  ui.complete()
  ui.spirit('10'); t.mock.timers.tick(ui.view.autoCompareDelayMs)
  assert.equal(ui.allRequests.length, requests + 2)
  assert.equal(ui.items.has(savedInputsKey), false, 'Auto-compare leaves saved inputs alone')
  assert.equal(ui.pending(), true, 'Applied but unsaved inputs keep Save available')
  ui.save()
  assert.equal(JSON.parse(ui.items.get(savedInputsKey)).spirit, 10, 'Save inputs persists only when pressed')
  assert.equal(ui.allRequests.length, requests + 2, 'Saving applied inputs starts no search')
  assert.equal(ui.pending(), false)
  ui.spirit('15')
  ui.view.dispose()
  t.mock.timers.tick(2000)
  assert.equal(ui.allRequests.length, requests + 2, 'Unmounting cancels the pending auto-compare')
})

test('auto-compare handles cleared optional fields immediately and releases cleared fallback fields on blur', async t => {
  const ui = await autoCompareView(t)
  ui.spirit('0'); ui.compare(); ui.complete()
  const limit = ui.view.control('max-support-gems')
  const bonus = ui.view.control('gem-level-bonus')
  // Optional override (max-support-gems): setting with fresh Spirit then clearing auto-compares back to unlimited without needing blur.
  ui.spirit('5')
  limit.props.onInput(inputEvent('8'))
  t.mock.timers.tick(ui.view.autoCompareDelayMs)
  assert.equal(ui.allRequests.at(-1).options.overrides.max_support_gems, 8)
  ui.complete()
  const afterSet = ui.allRequests.length
  limit.props.onInput(inputEvent(''))
  t.mock.timers.tick(ui.view.autoCompareDelayMs)
  assert.equal(ui.allRequests.length, afterSet + 1, 'Clearing an optional override auto-compares back to unlimited')
  assert.equal(ui.allRequests.at(-1).options.overrides.max_support_gems, undefined)
  ui.complete()
  // Fallback-backed field (gem-level-bonus): waits while focused, releases on blur, never wedges other edits.
  ui.spirit('10')
  bonus.props.onInput(inputEvent('2'))
  t.mock.timers.tick(ui.view.autoCompareDelayMs)
  assert.equal(ui.allRequests.at(-1).options.overrides.gem_level_bonus, 2)
  ui.complete()
  const afterBonus = ui.allRequests.length
  bonus.props.onInput(inputEvent(''))
  t.mock.timers.tick(2000)
  assert.equal(ui.allRequests.length, afterBonus, 'Cleared fallback field waits quietly while focused')
  bonus.props.onBlur({})
  t.mock.timers.tick(ui.view.autoCompareDelayMs)
  assert.equal(ui.allRequests.length, afterBonus + 1, 'Blurring a cleared fallback field resumes auto-compare')
  assert.equal(ui.allRequests.at(-1).options.overrides.gem_level_bonus, 1)
  ui.complete()
  // Subsequent edits to other fields continue auto-comparing cleanly.
  ui.spirit('15')
  t.mock.timers.tick(ui.view.autoCompareDelayMs)
  assert.equal(ui.allRequests.length, afterBonus + 2)
  assert.equal(ui.allRequests.at(-1).options.overrides.spirit, 15)
  // Cancelling an in-flight search also cancels any armed pending debounce timer.
  ui.spirit('20')
  ui.view.control('search-control').props.onClick()
  t.mock.timers.tick(2000)
  assert.equal(ui.allRequests.length, afterBonus + 2, 'Cancel search cancels a pending auto-compare timer')
})

test('planning exports keep blob URLs alive briefly after the click, revoke them later and flush them on close', async t => {
  const view = await clientView(t)
  let created = 0
  const revoked = [], clicked = []
  t.mock.method(URL, 'createObjectURL', () => `blob:export-${++created}`)
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url))
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  let failClick = false
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => {
    const link = { click() {
      assert.ok(!revoked.includes(link.href), 'The blob URL is still valid while the download starts')
      if (failClick) throw new Error('Download blocked')
      clicked.push([link.href, link.download])
    } }
    return link
  } } })
  t.after(() => { if (documentDescriptor) Object.defineProperty(globalThis, 'document', documentDescriptor); else delete globalThis.document })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await view.control('export-planning-json').props.onClick()
  assert.deepEqual(clicked, [['blob:export-1', 'minion-planning.json']])
  assert.deepEqual(revoked, [], 'Revocation never happens during the click')
  t.mock.timers.tick(view.downloadRevokeDelayMs - 1)
  assert.deepEqual(revoked, [])
  t.mock.timers.tick(1)
  assert.deepEqual(revoked, ['blob:export-1'], 'The URL is revoked after the delay')
  await view.control('export-planning-yaml').props.onClick()
  await view.control('export-planning-json').props.onClick()
  assert.deepEqual(clicked.slice(1), [['blob:export-2', 'minion-planning.yaml'], ['blob:export-3', 'minion-planning.json']])
  assert.deepEqual(revoked, ['blob:export-1'])
  failClick = true
  await view.control('export-planning-json').props.onClick()
  assert.deepEqual(revoked, ['blob:export-1', 'blob:export-4'], 'A failed click revokes its URL at once')
  assert.match(text(view.nodes().find(node => node.props?.role === 'alert')), /Download blocked/)
  view.dispose()
  assert.deepEqual(revoked.slice(2).sort(), ['blob:export-2', 'blob:export-3'], 'Closing the planner revokes pending URLs')
  t.mock.timers.tick(view.downloadRevokeDelayMs * 2)
  assert.equal(revoked.length, 4, 'Flushed timers never revoke twice')
})

test('one setup card sits between the inputs and the results and holds the input error, Clear and Reset above Current #1', async t => {
  browserStorage(t, { [savedInputsKey]: '{' })
  const view = await clientView(t)
  const descendants = node => (node?.children ?? []).flatMap(child => [child, ...descendants(child)])
  const cards = view.nodes().filter(n => n.props?.class === 'setup-sidebar')
  assert.equal(cards.length, 1, 'Exactly one setup card renders, so alerts, ids and live regions are never duplicated')
  assertAbsent(view.nodes().find(n => n.props?.class === 'planner-actions-bar'), 'The old in-form actions card is gone')
  const [card] = cards
  assert.equal(card.type, 'aside')
  assert.equal(card.parent.props.class, 'calculator-layout')
  const siblings = card.parent.children.filter(n => n.type)
  const form = siblings.find(n => n.type === 'form' && n.props.id === 'minion-planning')
  const results = siblings.find(n => n.props?.class === 'planner-step planner-results')
  assert.ok(siblings.indexOf(form) < siblings.indexOf(card) && siblings.indexOf(card) < siblings.indexOf(results), 'DOM order stays inputs, setup card, results')
  assertAbsent(descendants(form).find(n => n.type === 'button' && /^(Compare|Save inputs|Reset default assumptions)$/.test(text(n))), 'The form itself holds no Compare, Save or Reset buttons')
  const inCard = descendants(card)
  const alert = inCard.find(n => n.props?.role === 'alert')
  assert.match(text(alert), /Saved inputs could not be restored.*Previous applied inputs remain active\./)
  assert.equal(view.nodes().filter(n => n.props?.role === 'alert').length, 1, 'The input error renders once')
  const clear = inCard.find(n => n.type === 'button' && n.props?.name === 'clear-saved-inputs')
  const reset = inCard.find(n => n.type === 'button' && text(n) === 'Reset default assumptions')
  const top = inCard.find(n => n.props?.class === 'setup-sidebar-top')
  assert.ok(clear && reset && top)
  assert.ok(inCard.indexOf(alert) < inCard.indexOf(top) && inCard.indexOf(clear) < inCard.indexOf(top), 'Input error and Clear saved inputs sit above Current #1')
  assert.equal(reset.props.type, 'button', 'Reset never submits the form')
  assert.equal(reset.parent.props.class, 'setup-sidebar-reset-row', 'Reset sits apart from Compare and Save')
  const submits = inCard.filter(n => n.type === 'button' && n.props?.type === 'submit')
  assert.deepEqual(submits.map(b => [text(b), b.props.form, b.props.name ?? '']), [['Compare', 'minion-planning', ''], ['Save', 'minion-planning', 'save-inputs']], 'Compare and Save submit the planning form from outside it')
  const liveRegions = inCard.filter(n => n.props?.['aria-live'] === 'polite').map(n => n.props.class)
  assert.deepEqual(liveRegions, ['setup-sidebar-status', 'setup-sidebar-feedback compare-feedback-status'], 'One saved-state region and one Compare feedback region')
})

test('unreadable saved inputs offer a one-click clear that handles denied storage', async t => {
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  const { items, storage } = browserStorage(t, { [savedInputsKey]: '{' })
  let view = await clientView(t, WorkerClass)
  const clear = () => view.control('clear-saved-inputs')
  const alert = () => view.nodes().find(node => node.props?.role === 'alert')
  assert.match(text(alert()), /Saved inputs could not be restored/)
  assert.equal(text(clear()), 'Clear saved inputs')
  assert.equal(clear().props.type, 'button')
  assert.equal(items.get(savedInputsKey), '{', 'Mount never deletes unreadable saved data')
  assert.deepEqual(requests.at(-1).options.overrides, defaultInputs)
  const removeItem = storage.removeItem
  storage.removeItem = () => { throw new Error('Storage denied') }
  clear().props.onClick()
  assert.match(text(alert()), /Saved inputs could not be cleared/)
  assert.ok(clear(), 'A denied clear keeps the action available')
  assert.equal(items.get(savedInputsKey), '{')
  storage.removeItem = removeItem
  const applied = requests.length
  clear().props.onClick()
  assert.equal(items.has(savedInputsKey), false)
  assertAbsent(alert())
  assertAbsent(clear())
  assert.equal(requests.length, applied, 'Clearing saved data keeps the applied defaults')
  assert.equal(valueOf(view.control('effective-level')), 7)
  view.dispose()
  view = await clientView(t, WorkerClass)
  assertAbsent(alert(), 'The next visit starts cleanly')
  assertAbsent(clear())

  // Save and Reset replace or remove the bad entry, so the clear action goes away.
  for (const action of ['save', 'reset']) {
    view.dispose()
    items.set(savedInputsKey, 'null')
    view = await clientView(t, WorkerClass)
    assert.ok(clear(), action)
    if (action === 'save') view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
    else view.nodes().find(node => node.type === 'button' && text(node) === 'Reset default assumptions').props.onClick()
    assertAbsent(clear(), action)
    assertAbsent(alert(), action)
    if (action === 'save') assert.equal(JSON.parse(items.get(savedInputsKey)).effective_level, 7)
    else assert.equal(items.has(savedInputsKey), false)
  }

  // A shared link or blocked storage never offers the clear action.
  view.dispose()
  items.set(savedInputsKey, '{')
  const query = encodeShareUrl({ overrides: { ...publicDefaultInputs, spirit: 50 }, metric: 'averageDps', case: 'default', includeSupportVariants: false })
  view = await clientView(t, WorkerClass, 'default', { share: decodeShareUrl(query, research) })
  assertAbsent(clear(), 'Shared links leave saved data alone')
  view.dispose()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Storage denied') } })
  view = await clientView(t, WorkerClass)
  assert.match(text(alert()), /Saved inputs could not be restored/)
  assertAbsent(clear(), 'Blocked storage has nothing to clear')
})

test('worker errors show their detail and Search again restarts in a fresh worker', async t => {
  const workers = []
  const view = await clientView(t, class {
    constructor() { this.terminated = false; workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() { this.terminated = true }
  })
  const alert = () => view.nodes().find(node => node.props?.role === 'alert')
  const control = () => view.control('search-control')
  const first = workers.at(-1)
  first.onerror({ message: 'Uncaught SyntaxError: Unexpected token.' })
  assert.equal(first.terminated, true)
  assert.equal(text(alert()), 'The comparison worker failed: Uncaught SyntaxError: Unexpected token. Try Search again or reload the page.')
  assert.equal(text(control()), 'Search again', 'Errors offer a retry')
  control().props.onClick()
  const second = workers.at(-1)
  assert.notEqual(second, first, 'Retry spawns a fresh worker')
  assert.deepEqual(second.request.options, first.request.options, 'Retry reruns the same applied inputs')
  assertAbsent(alert())
  assert.equal(text(control()), 'Cancel search')
  second.onerror({ message: '' })
  assert.equal(text(alert()), 'The comparison worker failed. Try Search again or reload the page.')
  control().props.onClick()
  const third = workers.at(-1)
  third.onmessageerror()
  assert.equal(text(alert()), 'The comparison result could not be read. Try Search again or reload the page.')
  control().props.onClick()
  const fourth = workers.at(-1)
  assert.notEqual(fourth, third)
  fourth.onmessage({ data: { result: compareMinionOptions(fourth.request.journal, fourth.request.research, fourth.request.options), requestId: fourth.request.requestId } })
  assertAbsent(alert())
  assertAbsent(control(), 'A completed retry removes the control')
  assert.ok(view.nodes().some(node => node.props?.['data-candidate-id']))
})

test('minion tints fail quietly when the browser blocks canvas reads', async t => {
  let worker
  const view = await clientView(t, class {
    constructor() { worker = this }
    postMessage() {}
    terminate() {}
  })
  worker.onmessage({ data: { result: compareMinionOptions(journal, research, { overrides }) } })
  const sample = view.nodes().find(node => node.type === 'img' && node.props.onLoad)
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  t.after(() => { if (documentDescriptor) Object.defineProperty(globalThis, 'document', documentDescriptor); else delete globalThis.document })
  const securityError = () => Object.assign(new Error('The operation is insecure.'), { name: 'SecurityError' })
  const blocked = [
    () => ({ getContext: () => ({ drawImage() {}, getImageData() { throw securityError() } }) }),
    () => ({ getContext: () => ({ drawImage() { throw securityError() }, getImageData: () => ({ data: new Uint8ClampedArray([255, 0, 0, 255]) }) }) }),
    () => ({ getContext() { throw securityError() } }),
    () => { throw securityError() },
  ]
  for (const [index, createElement] of blocked.entries()) {
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement } })
    const tints = []
    const image = { src: `/blocked-canvas-${index}.webp`, closest: () => ({ style: { setProperty: (key, value) => tints.push([key, value]) } }) }
    assert.doesNotThrow(() => sample.props.onLoad({ currentTarget: image }))
    assert.deepEqual(tints, [], 'Blocked canvas reads leave the default card styling')
  }
})

test('fallback-backed number fields stay blank while cleared and resume on new input or blur', async t => {
  const ui = await autoCompareView(t)
  ui.compare()
  const shownPercent = uptime => Number((100 * uptime).toPrecision(15))
  const assumptions = research.damage_assumptions
  const fields = [
    ['quality', 0, '7', o => o.quality, 7],
    ['pack-targets', assumptions.pack_targets, '5', o => o.combat?.pack_targets, 5],
    ['melee-uptime', shownPercent(assumptions.warrior_attack_uptime), '40', o => o.combat?.warrior_attack_uptime, 0.4],
    ['ranged-uptime', shownPercent(assumptions.ranged_firing_uptime ?? 1), '60', o => o.combat?.ranged_firing_uptime, 0.6],
    ['shock-uptime', shownPercent(assumptions.shock_uptime), '20', o => o.combat?.shock_uptime, 0.2],
  ]
  for (const [index, [name, fallback, typed, read, applied]] of fields.entries()) {
    const input = ui.view.control(name)
    assert.equal(valueOf(input), fallback, `${name} shows its default`)
    assert.equal(input.props.placeholder, String(fallback), `${name} names its default when blank`)
    // A fresh Spirit keeps the cleared state out of the result cache, so each apply starts a search.
    ui.spirit(String(200 + index))
    input.props.onInput(inputEvent(typed))
    t.mock.timers.tick(ui.view.autoCompareDelayMs)
    assert.equal(read(ui.allRequests.at(-1).options.overrides), applied, `${name} auto-compares a typed value`)
    const before = ui.allRequests.length
    input.props.onInput(inputEvent(''))
    assert.equal(valueOf(input), '', `${name} does not snap back while cleared`)
    t.mock.timers.tick(2000)
    assert.equal(ui.allRequests.length, before, `${name} waits while cleared and focused`)
    assert.equal(valueOf(input), '')
    input.props.onBlur({})
    assert.equal(valueOf(input), fallback, `${name} shows its default again on blur`)
    t.mock.timers.tick(ui.view.autoCompareDelayMs)
    assert.equal(ui.allRequests.length, before + 1, `${name} resumes auto-compare on blur`)
    assert.equal(read(ui.allRequests.at(-1).options.overrides), undefined, `${name} applies its default`)
    assertSameNode(ui.view.control(name), input, `${name} keeps its identity`)
  }
  // Typing a new value after clearing resumes without blur. The paired slider also refills the box.
  const quality = ui.view.control('quality')
  quality.props.onInput(inputEvent(''))
  quality.props.onInput(inputEvent('9'))
  assert.equal(valueOf(quality), 9)
  t.mock.timers.tick(ui.view.autoCompareDelayMs)
  assert.equal(ui.allRequests.at(-1).options.overrides.quality, 9)
  quality.props.onInput(inputEvent(''))
  assert.equal(valueOf(ui.view.control('gem-quality-slider')), 0, 'The slider shows the fallback while the box is blank')
  ui.view.control('gem-quality-slider').props.onInput(inputEvent('12'))
  assert.equal(valueOf(quality), 12)
  t.mock.timers.tick(ui.view.autoCompareDelayMs)
  assert.equal(ui.allRequests.at(-1).options.overrides.quality, 12)
  // Compare while blank applies and shows the fallback.
  ui.spirit('300')
  quality.props.onInput(inputEvent(''))
  ui.compare()
  assert.equal(valueOf(quality), 0)
  assert.equal(ui.allRequests.at(-1).options.overrides.quality, undefined)
})

test('Check my current army sandbox loads ranked armies, compares locally and never searches or saves', async t => {
  const { storage } = browserStorage(t, {
    [savedInputsVersionKey]: '4',
    [savedInputsKey]: JSON.stringify(decodeShareUrl('?v=3', research).state.overrides),
  })
  const writes = []
  for (const method of ['setItem', 'removeItem']) {
    const original = storage[method]
    storage[method] = (...args) => { writes.push([method, ...args]); return original(...args) }
  }
  const requests = [], workers = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage(request) { requests.push(request) } terminate() {} })
  const result = compareMinionOptions(defaultPublicJournal, research, requests.at(-1).options)
  workers.at(-1).onmessage({ data: { result } })
  const requestCount = requests.length, workerCount = workers.length
  writes.length = 0
  const sandbox = () => view.nodes().find(node => node.props?.class === 'custom-army-sandbox army-guidance')
  const panel = () => text(view.nodes().find(node => node.props?.class === 'sandbox-result'))
  const badge = () => text(sandbox().children.find(node => node.type === 'summary'))
  assert.ok(sandbox(), 'The sandbox renders above the ranked list')
  assert.equal(sandbox().props.open, false, 'The sandbox starts collapsed')
  const list = view.nodes().find(node => node.props?.id === 'generated-minion-options')
  assert.ok(sandbox().parent.children.indexOf(sandbox()) < list.parent.children.indexOf(list), 'The sandbox sits above the ranked cards')
  assert.equal(badge(), 'Check my current army')
  const loads = view.nodes().filter(node => node.props?.name === 'load-into-sandbox')
  assert.equal(loads.length, result.rows.length, 'Every ranked card has a Load into sandbox button')
  assert.ok(loads.every(button => button.parent.props.class === 'combination-actions'), 'Load sits beside Copy, outside the collapsed header')
  assert.equal(loads[0].props['aria-label'], 'Load combination 1 into sandbox')
  assert.equal(loads[0].props.title, 'Load into Check my current army to tweak counts or supports')

  loads[0].props.onClick()
  assert.equal(sandbox().props.open, true, 'Loading opens the sandbox')
  const top = result.rows[0]
  const card1 = view.nodes().find(node => node.type === 'article' && node.props?.class === 'army-card generated-card')
  const card1Lineup = card1.children.find(n => n.type === 'details').children.find(n => n.props?.class === 'generated-detail').children.find(n => n.props?.class === 'generated-lineup')
  const card1Rows = card1Lineup.children.filter(n => n.type === 'li').map(li => {
    const group = li.children.find(n => n.props?.class === 'minion-attribution').props['data-group']
    const supports = li.children.find(n => n.props?.class === 'generated-supports').children.filter(n => n.type === 'li').map(slot => {
      const label = text(slot)
      return label === 'Empty slot' ? '' : label
    })
    return { group, count: top.candidate.allocations.find(a => a.group === group).count, supports }
  })
  assert.equal(card1Rows.length, top.candidate.allocations.length)
  card1Rows.forEach((row, i) => {
    assert.equal(view.control(`sandbox-group-${i}`).props.value, row.group, `Sandbox row ${i} matches card #1 minion order`)
    assert.equal(view.control(`sandbox-count-${i}`).props.value, row.count)
    row.supports.forEach((name, j) => {
      const select = view.control(`sandbox-support-${i}-${j}`)
      assert.equal(select.props.value, name, `Sandbox row ${i} slot ${j} matches card #1 arrangedLineup order`)
      assert.equal(select.parent.type, 'label')
      assert.equal(select.parent.props.class, 'sandbox-field sandbox-support-field')
      assert.equal(text(select.parent.children.find(n => n.type === 'span')), `Support ${j + 1}`)
    })
  })
  if (card1Rows[0].supports[0] === 'Muster') {
    assert.equal(view.control('sandbox-support-0-0').props.value, 'Muster', 'Muster lands in Support 1 when card #1 shows Muster in slot 1')
  }
  const fit = score => Math.round(score * 10) / 10
  assert.equal(badge(), `Check my current armyMatches #1 · Score ${fit(top.fitScore)}`)
  const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
  assert.ok(panel().includes(`Score${fit(top.fitScore)}Matches #1`), panel())
  assert.ok(panel().includes(`Boss DPS${whole.format(top.candidate.metrics.damage.singleTarget)}0% vs #1`), panel())
  assert.ok(panel().includes(`Pack DPS${whole.format(top.candidate.metrics.damage.multipleMobs)}0% vs #1`), panel())
  assert.ok(panel().includes(`Available minion HP pool${whole.format(top.capacity.available)}0 vs #1`), panel())
  assert.match(panel(), new RegExp(`${top.candidate.resources.spirit.remaining} spare · 0 vs #1`))
  if (top.candidate.allocations.some(a => a.supports.includes('Muster'))) {
    assert.match(panel(), /Muster\+14%2 Undead types/)
  } else {
    assert.match(panel(), /MusterRegularNo Muster bonus/)
  }

  // Tweak a count, then swap a support. Each edit recomputes synchronously against #1.
  const formatted = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
  const percentText = value => { const magnitude = formatted.format(Math.abs(value)); return magnitude === '0' ? '0% vs #1' : `${value > 0 ? '+' : '−'}${magnitude}% vs #1` }
  const warriorIndex = card1Rows.findIndex(r => r.group === 'warrior')
  const edited = card1Rows.map(r => ({ group: r.group, count: r.count, supports: [...r.supports] }))
  const expectPanel = () => {
    const expected = compareCustomArmy(result, edited)
    assert.equal(expected.status, 'feasible')
    const rank = result.rows.findIndex(row => row.fitScore === expected.fitScore && row.candidate.id === expected.candidate.id)
    assert.equal(expected.matchedRank, rank < 0 ? null : rank + 1)
    assert.ok(panel().includes(`Score${fit(expected.fitScore)}${expected.matchedRank ? `Matches #${expected.matchedRank}` : `vs #1 ${fit(top.fitScore)}`}`), panel())
    assert.ok(panel().includes(`Boss DPS${whole.format(expected.candidate.metrics.damage.singleTarget)}${percentText(expected.vsTop.bossDpsPercent)}`), panel())
    assert.ok(panel().includes(`Pack DPS${whole.format(expected.candidate.metrics.damage.multipleMobs)}${percentText(expected.vsTop.packDpsPercent)}`), panel())
    assert.equal(badge(), expected.matchedRank ? `Check my current armyMatches #${expected.matchedRank} · Score ${fit(expected.fitScore)}` : `Check my current armyScore ${fit(expected.fitScore)} vs #1 ${fit(top.fitScore)}`)
    return expected
  }
  // Public default #1 pairs Frost Mages with Warriors. One fewer Frost Mage stays feasible and leaves the ranked list.
  const mageIndex = card1Rows.findIndex(r => r.group === 'frost-mage')
  assert.ok(mageIndex >= 0 && edited[mageIndex].count > 1, 'Public default #1 has at least two Frost Mages')
  edited[mageIndex].count -= 1
  let started = performance.now()
  view.control(`sandbox-count-${mageIndex}`).props.onInput(inputEvent(edited[mageIndex].count))
  const editMs = performance.now() - started
  assert.ok(editMs < 50, `A sandbox edit updates synchronously (${editMs} ms)`)
  const fewer = expectPanel()
  assert.ok(fewer.vsTop.bossDpsPercent < 0 && fewer.vsTop.spareSpiritDelta > 0)
  assert.notEqual(fewer.matchedRank, 1, 'One fewer Frost Mage drops below #1')
  edited[mageIndex].count += 1
  view.control(`sandbox-count-${mageIndex}`).props.onInput(inputEvent(edited[mageIndex].count))
  assert.equal(expectPanel().matchedRank, 1, 'Restoring the count matches #1 again')
  const slot = edited[warriorIndex].supports.indexOf('Heavy Swing')
  const swap = view.control(`sandbox-support-${warriorIndex}-${slot}`)
  const options = swap.children.filter(node => node.type === 'option').map(node => node.props.value)
  assert.ok(options.includes('') && options.includes('Heavy Swing') && options.includes('Maim'))
  assert.ok(!options.includes('Controlled Destruction'), 'Incompatible supports are not offered')
  assert.ok(!options.some(name => edited[warriorIndex].supports.includes(name) && name !== 'Heavy Swing'), 'Supports already in this row are not offered twice')
  edited[warriorIndex].supports[slot] = 'Maim'
  started = performance.now()
  swap.props.onChange({ currentTarget: { value: 'Maim' } })
  assert.ok(performance.now() - started < 50)
  assert.equal(expectPanel().matchedRank, null, 'Swapping a support leaves the ranked list')

  // Over the Spirit budget: structured reasons and an unranked preview, never a Fit score.
  view.control(`sandbox-count-${warriorIndex}`).props.onInput(inputEvent(20))
  assert.match(panel(), /^Not feasible under current inputs/)
  assert.match(panel(), /Spirit budget: reserves more than 100 Spirit/)
  assert.match(panel(), /Unranked preview\. No score/)
  assert.match(panel(), /\d+ over budget/)
  assert.doesNotMatch(panel(), /Score\d|vs #1|Matches/)
  assert.equal(badge(), 'Check my current armyNot feasible')
  assert.equal(view.nodes().find(node => node.props?.class === 'sandbox-result').props.role, 'status')

  // Blank counts explain themselves, then Remove, Load #1 and Clear finish the round trip.
  view.control(`sandbox-count-${warriorIndex}`).props.onInput(inputEvent(''))
  assert.match(panel(), /Skeletal Warrior: enter a whole-number count/)
  view.control(`sandbox-remove-${warriorIndex}`).props.onClick()
  assert.equal(view.nodes().filter(node => node.props?.class === 'sandbox-row').length, top.candidate.allocations.length - 1)
  view.control('sandbox-load-top').props.onClick()
  assert.match(badge(), /Matches #1/)
  assert.equal(view.control('sandbox-add').props.disabled, false)
  view.control('sandbox-add').props.onClick()
  const picker = view.control(`sandbox-group-${top.candidate.allocations.length}`)
  assert.ok(!picker.children.some(option => ['powered-zealot', 'forgotten-stag'].includes(option.props?.value)))
  assert.equal(view.nodes().filter(node => node.props?.class === 'sandbox-row').length, top.candidate.allocations.length + 1)
  view.control('sandbox-clear').props.onClick()
  assert.equal(view.nodes().filter(node => node.props?.class === 'sandbox-row').length, 0)
  assert.equal(badge(), 'Check my current army')

  assert.equal(requests.length, requestCount, 'The sandbox never posts worker requests')
  assert.equal(workers.length, workerCount, 'The sandbox never starts a worker')
  assert.deepEqual(writes, [], 'The sandbox never writes localStorage')
  assert.deepEqual(result.rows[0], top, 'The ranked rows are unchanged')
  assertAbsent(view.nodes().find(node => node.props?.class === 'floating-action-bar'), 'Sandbox edits never mark planning inputs as changed')
  await new Promise(resolve => setTimeout(resolve, view.autoCompareDelayMs + 50))
  assert.equal(requests.length, requestCount, 'Sandbox edits never schedule an auto-compare')
})

test('Priority selector reruns the worker and syncs the Fit formula, Copy text, share URL and sandbox', async t => {
  browserStorage(t)
  const { location, copied } = browserAddress(t, '', '#calculator')
  const workers = [], requests = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage(request) { requests.push(request) } terminate() {} }, 'default', {}, view => view.MinionOptions())
  const node = predicate => view.nodes().find(predicate)
  const select = id => node(n => n.type === 'select' && n.props?.id === id)
  const priority = select('army-objective')
  assert.ok(priority, 'Priority renders in the Step 3 toolbar')
  assert.equal(priority.parent.type, 'label')
  assert.match(text(priority.parent), /^Priority/)
  assertSameNode(priority.parent.parent, select('army-ranking').parent.parent, 'Priority sits beside Rank for')
  assert.equal(priority.parent.parent.children.indexOf(priority.parent), priority.parent.parent.children.indexOf(select('army-ranking').parent) + 1)
  assert.equal(priority.props['aria-label'], 'Priority for score')
  assert.equal(priority.props.value, 'balanced')
  assert.deepEqual(priority.children.filter(n => n.type === 'option').map(n => [n.props.value, text(n)]), [['balanced', 'Balanced'], ['dps', 'Pure DPS'], ['dpsControl', 'DPS + Freeze control'], ['defensive', 'Defensive']])
  assert.equal(requests.at(-1).options.objective, 'balanced', 'The first search uses Balanced')

  const respond = () => {
    const request = requests.at(-1)
    const result = compareMinionOptions(request.journal, request.research, request.options)
    workers.at(-1).onmessage({ data: { result, requestId: request.requestId } })
    return result
  }
  const cards = () => view.nodes().filter(n => n.type === 'article' && n.props?.class === 'army-card generated-card')
  const formula = card => text(card.children.find(n => n.type === 'details').children.find(n => n.props?.class === 'generated-detail').children.find(n => n.props?.class === 'fit-breakdown'))
  const sandboxFormula = () => text(node(n => n.props?.class === 'army-score-note fit-breakdown'))
  const seen = new Map()
  for (const objective of ['defensive', 'dps', 'dpsControl', 'balanced']) {
    const before = requests.length
    select('army-objective').props.onChange({ currentTarget: { value: objective } })
    assert.equal(requests.length, before + 1, `${objective} reruns the worker`)
    assert.equal(requests.at(-1).options.objective, objective)
    assert.equal(select('army-objective').props.value, objective)
    assert.equal(location.search, objective === 'balanced' ? '' : `?v=4&obj=${objective}`, `${objective} share URL`)
    const result = respond()
    assert.equal(result.objective, objective)
    seen.set(objective, result.rows.map(row => row.candidate.id))
    // Expanded cards explain the active formula. Collapsed headers stay compact.
    cards().forEach((card, i) => {
      assert.equal(formula(card), fitBreakdownLine(result.rows[i], objective), `${objective} card ${i + 1} formula`)
      assert.doesNotMatch(text(card.children.find(n => n.type === 'details').children.find(n => n.type === 'summary')), /Score \d.* = /)
    })
    assert.equal(/Durability/.test(formula(cards()[0])), rankingObjectives[objective].durability > 0)
    assert.equal(/Control/.test(formula(cards()[0])), rankingObjectives[objective].timelyControl > 0)
    assert.match(text(node(n => n.props?.class === 'results-coverage-drawer army-guidance')), new RegExp(`Priority ${rankingObjectives[objective].label.replace(/[+]/g, '\\+')} \\(`))
    // Copy carries the Priority and the same formula.
    await view.nodes().find(n => n.props?.name === 'copy-combination').props.onClick()
    assert.ok(copied.at(-1).includes(`Priority: ${rankingObjectives[objective].label} (${rankingObjectives[objective].description}) · ${fitBreakdownLine(result.rows[0], objective)}`), `${objective} Copy text`)
    assert.doesNotMatch(copied.at(-1), /;/)
    // The sandbox scores #1 under the same objective.
    view.control('sandbox-load-top').props.onClick()
    const custom = compareCustomArmy(result, result.rows[0].candidate.allocations)
    assert.equal(custom.fitScore, result.rows[0].fitScore)
    assert.equal(sandboxFormula(), fitBreakdownLine(result.rows[0], objective), `${objective} sandbox formula`)
    assert.match(text(node(n => n.props?.class === 'sandbox-result')), new RegExp(`${rankingObjectives[objective].label.replace(/[+]/g, '\\+')} priority`))
    assert.match(text(node(n => n.props?.class === 'custom-army-sandbox army-guidance').children.find(n => n.type === 'summary')), /Matches #1/)
  }
  assert.notDeepEqual(seen.get('dps'), seen.get('defensive'), 'Priorities change the ranking at public defaults')
  await view.control('copy-share-link').props.onClick()
  assert.equal(copied.at(-1), 'https://summoner.example/?v=4#calculator', 'Copy share link on Balanced default emits explicit ?v=4 so reopening overrides recipient saved inputs')
})

test('a shared Priority link restores the selector and first search, and an unknown Priority shows a plain notice', async t => {
  browserStorage(t)
  const { location, replaced } = browserAddress(t, '?v=1&spirit=150&metric=singleTarget&obj=dpsControl', '')
  const workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request } terminate() {} }
  let view = await clientView(t, WorkerClass, 'default', {}, view => view.MinionOptions())
  const node = predicate => view.nodes().find(predicate)
  const select = id => node(n => n.type === 'select' && n.props?.id === id)
  assert.equal(select('army-objective').props.value, 'dpsControl')
  assert.equal(select('army-ranking').props.value, 'singleTarget')
  assert.equal(workers.at(-1).request.options.objective, 'dpsControl', 'The first search uses the shared Priority')
  assert.deepEqual(replaced, [], 'The arriving shared URL stays as is')
  assertAbsent(node(n => n.props?.role === 'alert'))
  view.dispose()
  location.search = '?v=1&spirit=150&obj=hardcore'
  view = await clientView(t, WorkerClass, 'default', {}, view => view.MinionOptions())
  assert.equal(text(node(n => n.props?.role === 'alert')), 'Shared link could not be loaded. Priority is not a known option. Showing the default setup instead.')
  assert.equal(select('army-objective').props.value, 'balanced')
  assert.equal(workers.at(-1).request.options.objective, 'balanced')
})

test('Spectre base Spirit inputs show catalog costs, update live badges and requests, keep imported ranges, save, reset and share', async t => {
  const { items } = browserStorage(t)
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const descendants = node => (node.children ?? []).flatMap(child => [child, ...descendants(child)])
  const badge = id => { const found = descendants(view.control(`${id}-presence`).parent).find(n => n.props?.class === 'minion-cost-badge'); return found && text(found) }
  const edit = (name, value) => view.control(name).props.onInput(inputEvent(value))
  const submit = (save = false) => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const group = id => normalizeMinionPlanning(journal, research, requests.at(-1).options.overrides).groups.find(g => g.id === id)
  const alert = () => view.nodes().find(n => n.props?.role === 'alert')

  const baseSpiritPanel = view.nodes().find(n => n.props?.class === 'calibration-inputs custom-base-spirit')
  assert.ok(baseSpiritPanel, 'Custom base Spirit on your gems sits inside Advanced assumptions')
  assert.equal(baseSpiritPanel.props.open, undefined, 'Custom base Spirit on your gems starts collapsed')
  assert.equal(text(baseSpiritPanel.children.find(n => n.type === 'summary')), 'Custom base Spirit on your gems')
  assert.equal(text(baseSpiritPanel.children.find(n => n.type === 'p')), 'Catalog 1.0 table costs, GhazzyTV 1.0 creator observations (Vaal Guard 32 and Plague Harvester 60), and pre-1.0 costs for other Spectres are used by default. Enter the base Spirit shown on your skill gem before reservation efficiency. Bones of Ullr and passives apply on top.')
  assert.equal(view.nodes().filter(n => n.props?.class === 'minion-pool-setting').length, 0, 'Minion pool no longer renders inline Spectre base Spirit rows')
  for (const skill of research.planning_catalog.skills.filter(s => !s.disabled_reason)) {
    const input = view.control(`${skill.id}-base-spirit`)
    assert.ok(input, `${skill.name} has a base Spirit input`)
    assert.ok(descendants(baseSpiritPanel).includes(input), `${skill.name} base Spirit input lives inside Custom base Spirit on your gems`)
  }
  for (const [id, name, cost] of [['frost-wraith', 'Frost Wraith', 59], ['lightning-wraith', 'Lightning Wraith', 71]]) {
    const input = view.control(`${id}-base-spirit`)
    assert.deepEqual([input.props['aria-label'], input.props.placeholder, input.props.min, input.props.step, input.props.form, input.props.max], [`${name} base Spirit`, String(cost), '0', '1', 'minion-planning', undefined])
    assert.equal(valueOf(input), '')
    assert.equal(badge(id), `${cost} Spirit · max 3`)
  }
  const posted = requests.length
  edit('frost-wraith-base-spirit', '42')
  assert.equal(valueOf(view.control('frost-wraith-base-spirit')), 42)
  assert.equal(badge('frost-wraith'), '42 Spirit · max 5', 'A custom gem cost updates the live badge before Compare')
  assert.equal(badge('lightning-wraith'), '71 Spirit · max 3')
  assert.equal(requests.length, posted, 'The badge updates before any search')
  submit()
  assert.deepEqual(requests.at(-1).options.overrides.groups['frost-wraith'], { base_spirit: [42, 42] })
  assert.deepEqual(group('frost-wraith').inputs.baseSpirit.value, [42, 42])
  assert.equal(group('frost-wraith').inputs.baseSpirit.source, 'planning override: frost-wraith base Spirit')
  assert.deepEqual(group('lightning-wraith').inputs.baseSpirit.value, [71, 71], 'Other Spectres keep the catalog cost')
  const values = view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')
  assert.match(text(values), /Frost Wraith · Base Spirit reservation42(?!,)/, 'A single cost reads as one number')

  // Invalid costs stay visible for correction and never apply, including intermediate badInput (NaN) and decimals.
  edit('frost-wraith-base-spirit', '-3')
  assert.ok(view.control('frost-wraith-base-spirit'), 'An invalid cost keeps the pool and field on screen')
  assert.equal(valueOf(view.control('frost-wraith-base-spirit')), -3)
  assert.equal(badge('frost-wraith'), '59 Spirit · max 3', 'The pool falls back to the catalog cost while the entry is invalid')
  const before = requests.length
  submit()
  assert.equal(requests.length, before)
  assert.match(text(alert()), /Invalid frost-wraith base reservation override/)
  edit('frost-wraith-base-spirit', '1.5')
  assert.match(text(values), /Frost Wraith · Base Spirit reservation1\.5/, 'Decimal invalid costs keep their decimal in Current overrides')
  const frostInput = view.control('frost-wraith-base-spirit')
  frostInput.value = '-'
  frostInput.valueAsNumber = NaN
  frostInput.validity = { badInput: true }
  frostInput.props.onInput({ currentTarget: { value: '', valueAsNumber: NaN, validity: { badInput: true } } })
  assert.equal(frostInput.value, '-', 'badInput leaves the in-progress character intact instead of wiping the field')
  assert.equal(frostInput.props.placeholder, '59', 'badInput keeps the catalog placeholder instead of NaN–NaN')
  assert.match(text(values), /Frost Wraith · Base Spirit reservationInvalid value/, 'badInput shows Invalid value instead of NaN–NaN')
  submit()
  assert.equal(requests.length, before, 'badInput never applies')
  frostInput.validity = { badInput: false }
  edit('frost-wraith-base-spirit', '0')
  assert.equal(badge('frost-wraith'), '0 Spirit', 'Zero is an accepted cost')
  edit('frost-wraith-base-spirit', '42')
  submit(true)
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).groups['frost-wraith'], { base_spirit: [42, 42] })

  // Share links carry the cost and restore it on a fresh mount.
  const query = encodeShareUrl({ overrides: requests.at(-1).options.overrides, metric: 'averageDps', case: 'default', includeSupportVariants: false })
  assert.match(query, /[?&]groups=/)
  const decoded = decodeShareUrl(query, research)
  assert.equal(decoded.error, undefined)
  assert.deepEqual(decoded.state.overrides.groups['frost-wraith'], { base_spirit: [42, 42] })
  view.dispose()
  view = await clientView(t, WorkerClass, 'default', { share: decoded })
  assert.equal(valueOf(view.control('frost-wraith-base-spirit')), 42)
  assert.equal(badge('frost-wraith'), '42 Spirit · max 5')
  assert.deepEqual(requests.at(-1).options.overrides.groups['frost-wraith'], { base_spirit: [42, 42] })

  // Clearing falls back to the catalog cost and drops the emptied group.
  edit('frost-wraith-base-spirit', '')
  assert.equal(valueOf(view.control('frost-wraith-base-spirit')), '')
  assert.equal(view.control('frost-wraith-base-spirit').props.placeholder, '59')
  assert.equal(badge('frost-wraith'), '59 Spirit · max 3')
  submit()
  assert.equal(requests.at(-1).options.overrides.groups['frost-wraith'], undefined, 'A cleared cost leaves no empty group behind')
  assert.deepEqual(group('frost-wraith').inputs.baseSpirit.value, [59, 59])

  // Saved inputs restore the cost, and Reset clears it.
  view = await reloadSavedInputs(t, view, items, JSON.parse(items.get(savedInputsKey)), WorkerClass)
  assert.equal(valueOf(view.control('frost-wraith-base-spirit')), 42)
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(items.has(savedInputsKey), false)
  assert.equal(valueOf(view.control('frost-wraith-base-spirit')), '')
  assert.equal(badge('frost-wraith'), '59 Spirit · max 3')
  assert.deepEqual(requests.at(-1).options.overrides, defaultInputs)

  // An imported range stays intact until the player types a single cost.
  const ranged = { ...defaultInputs, groups: { ...defaultInputs.groups, 'lightning-wraith': { base_spirit: [40, 50], summoned: true } } }
  view = await reloadSavedInputs(t, view, items, ranged, WorkerClass)
  assert.equal(valueOf(view.control('lightning-wraith-base-spirit')), '')
  assert.equal(view.control('lightning-wraith-base-spirit').props.placeholder, '40–50')
  assert.equal(badge('lightning-wraith'), '40–50 Spirit · max 4')
  assert.match(text(view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')), /Lightning Wraith · Base Spirit reservation40–50/)
  submit()
  assert.deepEqual(requests.at(-1).options.overrides.groups['lightning-wraith'], { base_spirit: [40, 50], summoned: true }, 'Compare never clobbers an imported range')
  edit('lightning-wraith-base-spirit', '45')
  submit()
  assert.deepEqual(requests.at(-1).options.overrides.groups['lightning-wraith'], { base_spirit: [45, 45], summoned: true }, 'Clearing or typing keeps other group settings')
  edit('lightning-wraith-base-spirit', '')
  submit()
  assert.deepEqual(requests.at(-1).options.overrides.groups['lightning-wraith'], { summoned: true })
})

test('Minion pool per-skill and shared Spectre levels follow Gem level, survive edits, never unlock skills, reset cleanly, match rankings and share', async t => {
  const { items } = browserStorage(t)
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass)
  const edit = (name, value) => view.control(name).props.onInput(inputEvent(String(value)))
  const click = name => view.control(name).props.onClick()
  const submit = (save = false) => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const group = id => normalizeMinionPlanning(journal, research, requests.at(-1).options.overrides).groups.find(g => g.id === id)
  const levelControl = id => view.nodes().find(n => n.props?.['data-level-control'] === id)
  const levelText = id => text(levelControl(id))
  const rowText = id => text(view.control(`${id}-presence`).parent.parent)
  const spectreIds = research.planning_catalog.skills.filter(s => s.species !== null && s.model_levels !== null && !s.disabled_reason).map(s => s.id)

  // Old Advanced per-skill levels panel is gone.
  assert.equal(view.nodes().some(n => n.props?.class?.includes('per-skill-levels')), false)
  assertAbsent(view.control('reset-per-skill-levels'))
  assertAbsent(view.control('reset-all-levels'), 'Reset all levels is hidden when nothing is custom')

  // Eligible non-Spectre rows get a level control; individual Spectre rows do not (they share the legend control).
  assert.match(levelText('warrior'), /Lv 8 auto/)
  assert.match(levelText('sniper'), /Lv 8 auto/)
  assert.match(levelText('frost-mage'), /Lv 8 auto/)
  assert.match(levelText('bind-spectre'), /Lv 8 auto/)
  for (const id of spectreIds) assertAbsent(levelControl(id), `${id} uses the shared Bind Spectre control`)

  // Always-visible Skeletal Warrior level tip + consistent tooltips + conditional custom-level hint.
  const warriorTip = () => view.nodes().find(n => n.props?.class === 'minion-warrior-level-tip')
  const customHint = () => view.nodes().find(n => n.props?.class === 'minion-custom-level-hint')
  assert.equal(text(warriorTip()), 'Enter the level printed on your sceptre. Your + Minion skill levels adds on top automatically (Level 2 with +1 scores as Level 3).', 'Skeletal Warrior row always displays the sceptre printed-level tip')
  assert.equal(text(warriorTip()).includes(';'), false)
  assert.ok(rowText('warrior').includes(text(warriorTip())), 'Warrior tip renders inside the Skeletal Warrior row')
  assert.match(view.control('sniper-level-custom').props.title, /Following Gem level \+ Minion skill levels \(Lv 8\)\. Click to set a final custom level \(include your \+ Minion skill levels\)/)
  assertAbsent(customHint(), 'Pool-wide custom level hint stays hidden while every minion is on auto')

  // Locked rows show no level control even when Show unavailable is checked.
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  assertAbsent(levelControl('reaver'), 'Locked Reaver shows no level control')
  assertAbsent(levelControl('storm-mage'), 'Locked Storm Mage shows no level control')

  // Lowering Gem level below 7 hides the Bind Spectre level control because Spectres are locked.
  edit('effective-level', 5)
  assertAbsent(levelControl('bind-spectre'), 'Locked Spectres show no legend level control')
  edit('effective-level', 7)
  assert.match(levelText('bind-spectre'), /Lv 8 auto/)

  // Gem level bonus updates auto controls live.
  edit('gem-level-bonus', 2)
  assert.match(levelText('frost-mage'), /Lv 9 auto/)
  assert.match(levelText('bind-spectre'), /Lv 9 auto/)
  edit('gem-level-bonus', 0)

  // Setting Warrior sceptre 2 alone hides the final-level hint; adding Sniper 1 shows "Other custom levels are final".
  for (let i = 0; i < 5; i++) click('warrior-level-decrease')
  assert.match(levelText('warrior'), /Sceptre Lv 2/)
  assertAbsent(customHint(), 'Final custom-level hint stays hidden when only Warrior sceptre level is custom')
  for (let i = 0; i < 6; i++) click('sniper-level-decrease')
  assert.match(levelText('sniper'), /Lv 1/)
  assert.ok(view.control('warrior-level-reset'))
  assert.ok(view.control('sniper-level-reset'))
  assert.ok(view.control('reset-all-levels'))
  assert.equal(text(customHint()), 'Other custom levels are final: include your + Minion skill levels.', 'When Warrior sceptre level and another custom level are active, hint clarifies other custom levels are final')
  assert.equal(text(customHint()).includes(';'), false)
  const sniperCustomReadout = view.nodes().find(n => n.props?.class === 'minion-level-readout is-custom' && n.parent?.parent?.props?.['data-level-control'] === 'sniper')
  assert.equal(sniperCustomReadout.props.title, 'Custom level is final: include your + Minion skill levels')
  submit()
  const poolRequest = requests.at(-1)
  const poolRanking = compareMinionOptions(defaultPublicJournal, research, poolRequest.options)
  const directRanking = compareMinionOptions(defaultPublicJournal, research, {
    ...poolRequest.options,
    overrides: {
      ...defaultInputs,
      gem_level_bonus: 0,
      warrior_follows_common_level: false,
      warrior_sceptre_level: 2,
      groups: { sniper: { effective_level: 1 } },
    },
  })
  assert.deepEqual(poolRanking.rows.map(r => r.candidate.id), directRanking.rows.map(r => r.candidate.id), 'Warrior 2 and Sniper 1 set from the pool match direct overrides exactly')
  assert.deepEqual(poolRanking.rows.map(r => r.fitScore), directRanking.rows.map(r => r.fitScore))

  // Lineup cards show per-minion effective combat levels (base Lv 2 Warrior -> Lv 3 and base Lv 1 Sniper -> Lv 2 with Minion Mastery).
  workers.at(-1).onmessage({ data: { result: poolRanking } })
  const mixNodes = () => view.nodes().filter(n => n.props?.class === 'army-mix')
  assert.ok(mixNodes().length > 0)
  assert.ok(mixNodes().some(node => /Skeletal Warrior.*· Lv [23]/.test(text(node))), 'Lineup cards display per-minion Lv N')
  click('sniper-pin')
  submit()
  const pinnedSniperRanking = compareMinionOptions(defaultPublicJournal, research, requests.at(-1).options)
  workers.at(-1).onmessage({ data: { result: pinnedSniperRanking } })
  assert.ok(mixNodes().some(node => /Skeletal Sniper.*· Lv [12]/.test(text(node))), 'Lineup cards display Sniper effective level')
  click('sniper-pin')

  // Custom sceptre Warrior adds + Minion skill levels live (Sceptre Lv 2 + 1 = Lv 3) and updates pool Spirit badge live; Sniper stays final Lv 1.
  const warriorBadgeLv2 = rowText('warrior').match(/\d+ Spirit · max \d+/)?.[0]
  assert.ok(warriorBadgeLv2, 'Warrior renders a live Spirit badge at Sceptre Lv 2')
  edit('effective-level', 8)
  edit('gem-level-bonus', 1)
  assert.match(levelText('warrior'), /Sceptre Lv 2/, 'Warrior sceptre level stays Sceptre Lv 2 across Gem level and bonus edits')
  assert.match(text(warriorTip()), /Scores as Lv 3 \(Sceptre Lv 2 \+ 1\)\./, 'Warrior tip displays live scored level Sceptre Lv 2 + 1 = Lv 3')
  const warriorBadgeLv3 = rowText('warrior').match(/\d+ Spirit · max \d+/)?.[0]
  assert.ok(warriorBadgeLv3, 'Warrior renders a live Spirit badge at Sceptre Lv 2 + 1')
  assert.notEqual(warriorBadgeLv3, warriorBadgeLv2, 'Warrior pool Spirit badge updates live when + Minion skill levels changes')
  assert.match(levelText('sniper'), /Lv 1/, 'Sniper custom level survives Gem level and bonus edits')
  assert.match(levelText('frost-mage'), /Lv 9 auto/, 'Auto skills track Gem level + bonus')
  assert.match(rowText('wolf-pack'), /4 wolves per pack/)
  // Step Wolf Pack from 9 -> 13 (5 wolves) and down to 6 (3 wolves).
  for (let i = 0; i < 4; i++) click('wolf-pack-level-increase')
  assert.match(levelText('wolf-pack'), /Lv 13/)
  assert.match(rowText('wolf-pack'), /5 wolves per pack/, 'Wolf Pack wolf count updates live in the pool')
  for (let i = 0; i < 7; i++) click('wolf-pack-level-decrease')
  assert.match(levelText('wolf-pack'), /Lv 6/)
  assert.match(rowText('wolf-pack'), /3 wolves per pack/)
  click('wolf-pack-level-reset')
  assert.match(levelText('wolf-pack'), /Lv 9 auto/)
  assert.match(rowText('wolf-pack'), /4 wolves per pack/)

  // Shared Bind Spectre control sets all Spectre species and shares/saves cleanly (with wsceptre=2 for Warrior).
  click('bind-spectre-level-increase')
  assert.match(levelText('bind-spectre'), /Lv 10/)
  assert.ok(view.control('bind-spectre-level-reset'))
  submit(true)
  assert.equal(group('warrior').inputs.effectiveLevel.value, 3, 'Sceptre Lv 2 + 1 bonus scores Warriors at Lv 3')
  const saved = JSON.parse(items.get(savedInputsKey))
  for (const id of spectreIds) assert.equal(saved.groups[id].effective_level, 10)
  assert.equal(saved.warrior_follows_common_level, false)
  assert.equal(saved.warrior_sceptre_level, 2)
  assert.equal(saved.groups.warrior?.effective_level, undefined)
  assert.equal(saved.groups.sniper.effective_level, 1)

  const shareQuery = encodeShareUrl({ overrides: requests.at(-1).options.overrides, metric: 'averageDps', case: 'default', includeSupportVariants: false })
  assert.match(shareQuery, /wfollow=0&wsceptre=2/)
  assert.doesNotMatch(shareQuery, /wlvl=/)
  const decoded = decodeShareUrl(shareQuery, research)
  assert.equal(decoded.error, undefined)
  assert.equal(decoded.state.overrides.warrior_follows_common_level, false)
  assert.equal(decoded.state.overrides.warrior_sceptre_level, 2)
  assert.equal(decoded.state.overrides.groups.sniper.effective_level, 1)
  for (const id of spectreIds) assert.equal(decoded.state.overrides.groups[id].effective_level, 10)
  view.dispose()
  view = await clientView(t, WorkerClass, 'default', { share: decoded })
  assert.match(levelText('warrior'), /Sceptre Lv 2/)
  assert.match(text(warriorTip()), /Scores as Lv 3 \(Sceptre Lv 2 \+ 1\)\./)
  assert.match(levelText('sniper'), /Lv 1/)
  assert.match(levelText('bind-spectre'), /Lv 10/)
  assert.ok(view.control('reset-all-levels'))

  // Old share links with wfollow=0&wlvl=3&bonus=1 migrate once to Sceptre Lv 2 and STILL score Lv 3!
  const oldBonusShare = decodeShareUrl('?v=1&wfollow=0&wlvl=3&bonus=1', research)
  assert.equal(oldBonusShare.error, undefined)
  view.dispose()
  view = await clientView(t, WorkerClass, 'default', { share: oldBonusShare })
  assert.match(levelText('warrior'), /Sceptre Lv 2/)
  assert.match(text(warriorTip()), /Scores as Lv 3 \(Sceptre Lv 2 \+ 1\)\./)
  assert.equal(group('warrior').inputs.effectiveLevel.value, 3, 'Old share link wfollow=0&wlvl=3&bonus=1 still scores Lv 3')

  // Old share links with wfollow=0&wlvl=1&bonus=2 stay legacy final Lv 1 and NEVER silently bump to Lv 3!
  const oldEdgeShare = decodeShareUrl('?v=1&wfollow=0&wlvl=1&bonus=2', research)
  assert.equal(oldEdgeShare.error, undefined)
  view.dispose()
  view = await clientView(t, WorkerClass, 'default', { share: oldEdgeShare })
  assert.match(levelText('warrior'), /Lv 1/)
  assert.doesNotMatch(levelText('warrior'), /Sceptre/)
  assert.equal(group('warrior').inputs.effectiveLevel.value, 1, 'Old share link wfollow=0&wlvl=1&bonus=2 stays Lv 1')

  // Old share links with wfollow=0&wlvl=11 and wfollow=1 load cleanly.
  const oldManualShare = decodeShareUrl('?v=1&wfollow=0&wlvl=11', research)
  assert.equal(oldManualShare.error, undefined)
  view.dispose()
  view = await clientView(t, WorkerClass, 'default', { share: oldManualShare })
  assert.match(levelText('warrior'), /Sceptre Lv 11/)
  assert.ok(view.control('warrior-level-reset'))
  assert.ok(view.control('reset-all-levels'))

  const oldFollowShare = decodeShareUrl('?v=1&lvl=10&wfollow=1', research)
  assert.equal(oldFollowShare.error, undefined)
  view.dispose()
  view = await clientView(t, WorkerClass, 'default', { share: oldFollowShare })
  assert.match(levelText('warrior'), /Lv 10 auto/)
  assertAbsent(view.control('reset-all-levels'))

  // Reset all levels clears Warrior, non-Spectre and Spectre levels while keeping other group settings.
  view = await reloadSavedInputs(t, view, items, saved, WorkerClass)
  edit('frost-wraith-base-spirit', 42)
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  view.control('hound-presence').props.onChange({ currentTarget: { checked: true } })
  edit('frost-mage-present', 80)
  click('reset-all-levels')
  assertAbsent(view.control('reset-all-levels'))
  assert.match(levelText('warrior'), /Lv 9 auto/)
  assert.match(levelText('sniper'), /Lv 9 auto/)
  assert.match(levelText('bind-spectre'), /Lv 9 auto/)
  submit()
  const groups = requests.at(-1).options.overrides.groups
  assert.equal(requests.at(-1).options.overrides.warrior_follows_common_level, true)
  assert.equal(requests.at(-1).options.overrides.warrior_sceptre_level, undefined)
  assert.deepEqual(groups['frost-wraith'], { base_spirit: [42, 42] })
  assert.deepEqual(groups.hound, { unlocked: true, summoned: true })
  assert.deepEqual(groups.warrior, { effective_level: 9 })
  assert.deepEqual(groups['frost-mage'], { presence: { present: 0.8 } })
  assert.equal(groups.sniper, undefined)
  assert.equal(group('frost-mage').inputs.effectiveLevel.value, 9)

  // Endgame Lv 20 + 6 bonus = effective Lv 26 stays eligible, allows custom non-Warrior levels up to 40, and keeps Warrior sceptre capped at 20 (+6 = 26).
  edit('effective-level', 20)
  edit('gem-level-bonus', 6)
  assert.match(levelText('sniper'), /Lv 26 auto/)
  assert.match(levelText('warrior'), /Lv 26 auto/)
  assert.match(levelText('bind-spectre'), /Lv 26 auto/)
  assert.equal(view.control('sniper-presence').props.disabled, false, 'Lv 20 + 6 = Lv 26 is eligible')
  assert.equal(view.control('warrior-level-increase').props.disabled, true, 'Printed sceptre maxes at Lv 20 even when effective level is 26')
  assert.equal(view.control('sniper-level-increase').props.disabled, false, 'Non-Warrior custom level can step above 26 up to 40')
  click('sniper-level-increase')
  assert.match(levelText('sniper'), /Lv 27/)
  click('warrior-level-custom')
  assert.match(levelText('warrior'), /Sceptre Lv 20/)
  submit()
  assert.equal(group('sniper').inputs.effectiveLevel.value, 27)
  assert.equal(group('warrior').inputs.effectiveLevel.value, 26)
  assert.equal(requests.at(-1).options.overrides.warrior_sceptre_level, 20)
  click('reset-all-levels')

  // Finding 1 + follow-mode level-41: auto skills resolving above 40 (Gem level 20 + bonus 21) stay editable so any skill can be pinned back to 40.
  edit('effective-level', 20)
  edit('gem-level-bonus', 21)
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  assert.match(levelText('sniper'), /Lv 41 auto/)
  assert.match(levelText('warrior'), /Lv 41 auto/)
  assert.match(levelText('bind-spectre'), /Lv 41 auto/)
  assert.equal(view.control('warrior-level-increase').props.disabled, true)
  click('sniper-level-custom')
  assert.match(levelText('sniper'), /Lv 40/)
  assert.equal(view.control('sniper-presence').props.disabled, false, 'Pinning Sniper back to 40 makes it eligible again')
  click('warrior-level-custom')
  assert.match(levelText('warrior'), /Sceptre Lv 19/)
  assert.equal(view.control('warrior-presence').props.disabled, false, 'Pinning follow-mode level-41 Warrior sets Sceptre Lv 19 (+21 = Lv 40) and makes it eligible again')
  click('bind-spectre-level-custom')
  assert.match(levelText('bind-spectre'), /Lv 40/)
  submit()
  assert.equal(group('sniper').eligible, true)
  assert.equal(group('sniper').inputs.effectiveLevel.value, 40)
  assert.equal(group('warrior').eligible, true)
  assert.equal(group('warrior').inputs.effectiveLevel.value, 40)
  assert.equal(requests.at(-1).options.overrides.warrior_follows_common_level, false)
  assert.equal(requests.at(-1).options.overrides.warrior_sceptre_level, 19)

  // Finding 2 & 5: a custom level from an old save/share link never unlocks a skill (engine + UI), and Reset all levels explains it clears locked overrides.
  view = await reloadSavedInputs(t, view, items, { effective_level: 7, warrior_follows_common_level: true, groups: { 'storm-mage': { effective_level: 20 } } }, WorkerClass)
  assert.equal(group('storm-mage').inputs.effectiveLevel.value, 20)
  assert.equal(group('storm-mage').eligible, false, 'A higher custom level never unlocks Storm Mage below common gem level 11')
  assert.ok(group('storm-mage').missing.some(reason => reason.startsWith('common gem level 11 to engrave')))
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  assertAbsent(levelControl('storm-mage'), 'Locked Storm Mage shows no level control even with a saved custom level')
  assert.equal(view.control('reset-all-levels').props.title, 'Also clears levels on locked minions')
  click('reset-all-levels')
  assertAbsent(view.control('reset-all-levels'))
  submit()
  assert.equal(requests.at(-1).options.overrides.groups['storm-mage'], undefined)

  // Finding 3: Bind Spectre legend shows Mixed when one Spectre species is custom and other species stay on auto at a different common level.
  view = await reloadSavedInputs(t, view, items, { effective_level: 7, gem_level_bonus: 0, warrior_follows_common_level: true, groups: { 'frost-wraith': { effective_level: 12 } } }, WorkerClass)
  assert.match(levelText('bind-spectre'), /Mixed/, 'One custom Spectre species (Lv 12) plus auto species (Lv 7) shows Mixed')
  edit('effective-level', 12)
  assert.match(levelText('bind-spectre'), /Lv 12/, 'When auto species match the custom Spectre level, Mixed clears')
  edit('effective-level', 13)
  assert.match(levelText('bind-spectre'), /Mixed/, 'When auto species diverge again, Mixed returns')
  click('bind-spectre-level-reset')
  assert.match(levelText('bind-spectre'), /Lv 13 auto/)

  // Reset default assumptions clears everything.
  click('sniper-level-decrease')
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.match(levelText('sniper'), /Lv 8 auto/)
  assertAbsent(view.control('reset-all-levels'))
  assert.deepEqual(requests.at(-1).options.overrides, defaultInputs)
})

test('setup sidebar renders live setup summary, status transitions, Compare/Save buttons, and #1 lineup preview states', async t => {
  const { items } = browserStorage(t)
  const workers = [], requests = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { requests.push(request) } terminate() {} }
  const view = await clientView(t, WorkerClass, 'default', {}, mod => mod.MinionOptions({ compareFeedbackMinMs: 0 }))
  const descendants = node => (node?.children ?? []).flatMap(child => [child, ...descendants(child)])
  const sidebar = () => view.nodes().find(n => n.type === 'aside' && n.props?.class === 'setup-sidebar')
  const inSidebar = predicate => descendants(sidebar()).find(predicate)
  const sidebarPairs = () => Object.fromEntries(
    inSidebar(n => n.props?.class === 'setup-sidebar-summary')
      .children.filter(n => n.type === 'div')
      .map(row => {
        const dt = row.children.find(c => c.type === 'dt')
        const dd = row.children.find(c => c.type === 'dd')
        const staticDt = descendants(dt).find(c => c.props?.class === 'setup-sidebar-static')
        const staticParts = dd.children.filter(c => c.props?.class === 'setup-sidebar-static' || (c.type === 'small' && !c.props?.class))
        return [text(staticDt ?? dt), staticParts.map(text).join('')]
      }),
  )
  const statusNode = () => inSidebar(n => n.props?.class === 'setup-sidebar-status')
  const topSection = () => inSidebar(n => n.props?.class === 'setup-sidebar-top')
  const badgeNode = () => inSidebar(n => n.props?.class === 'setup-sidebar-badge')
  const submit = (save = false) => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const edit = (name, value) => view.control(name).props.onInput(inputEvent(value))
  const respond = (overrideResult) => {
    const request = requests.at(-1)
    const result = overrideResult ?? compareMinionOptions(request.journal, request.research, request.options)
    workers.at(-1).onmessage({ data: { result, requestId: request.requestId } })
    return result
  }

  // Initial mount: live defaults, Default setup status, Compare/Save wired to form, loading #1 preview.
  assert.ok(sidebar(), 'Setup sidebar renders')
  assert.equal(sidebar().props['aria-label'], 'Setup summary')
  assert.deepEqual(sidebarPairs(), {
    Spirit: '220 SpiritRattling Sceptre (2 free Warriors)',
    'Gem level': 'Level 7 +1',
    Sockets: '4 sockets',
    Minions: '6 enabled',
  })
  assert.equal(statusNode().props.role, 'status')
  assert.equal(statusNode().props['aria-live'], 'polite')
  assert.equal(text(statusNode()), 'Default setup')
  const buttons = descendants(inSidebar(n => n.props?.class === 'setup-sidebar-buttons')).filter(n => n.type === 'button')
  assert.deepEqual(buttons.map(b => [text(b), b.props.type, b.props.form, b.props.name ?? '', b.props.class]), [
    ['Compare', 'submit', 'minion-planning', '', 'journal-button'],
    ['Save', 'submit', 'minion-planning', 'save-inputs', 'journal-button floating-save-button'],
  ])
  assert.match(text(topSection()), /Current #1/)
  assert.match(text(topSection()), /Balanced/)
  assert.equal(text(badgeNode()), 'Updating…')
  assert.match(text(topSection()), /Searching…/)

  // Completing the search populates #1 composition, Fit, DPS, Spirit, and Jump to #1 link.
  const firstResult = respond()
  const top = firstResult.rows[0]
  assert.ok(top, 'Default search yields a #1 lineup')
  assertAbsent(badgeNode(), 'Badge clears once search completes with no pending edits')
  const compositionList = inSidebar(n => n.type === 'ul' && n.props?.class === 'setup-sidebar-composition')
  assert.ok(compositionList, 'Sidebar Current #1 composition renders as a semantic <ul> list')
  const compositionItems = compositionList.children.filter(n => n.type === 'li').map(text)
  assert.deepEqual(compositionItems, top.candidate.units.map(u => `${u.count} × ${u.name}`), 'Each minion group renders on its own <li> with no + joiners')
  assert.ok(compositionItems.every(item => !item.includes(' + ')), 'Sidebar Current #1 has zero + joiners')
  const expectedFit = Math.round(top.fitScore * 10) / 10
  const expectedDps = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(top.candidate.metrics.damage.averageDps)
  const expectedSpirit = top.candidate.resources.spirit.min === top.candidate.resources.spirit.max
    ? `${top.candidate.resources.spirit.max} / 220 Spirit`
    : `${top.candidate.resources.spirit.min}–${top.candidate.resources.spirit.max} / 220 Spirit`
  assert.match(text(topSection()), new RegExp(`Score ${expectedFit}`))
  assert.match(text(topSection()), new RegExp(`Average DPS ${expectedDps}`))
  assert.match(text(topSection()), new RegExp(expectedSpirit))
  const jump = inSidebar(n => n.type === 'a' && n.props?.class === 'setup-sidebar-jump')
  assert.ok(jump)
  assert.equal(jump.props.href, '#generated-minion-options')
  assert.equal(text(jump), 'Jump to #1')
  assert.doesNotMatch(text(sidebar()), /;/, 'Sidebar copy contains no semicolons')

  // Live draft edits update summary, status, and Pending changes badge immediately.
  edit('spirit', '150')
  edit('gem-level-bonus', '2')
  view.control('support-sockets').props.onChange({ currentTarget: { value: '5' } })
  view.control('frost-mage-pin').props.onClick()
  assert.deepEqual(sidebarPairs(), {
    Spirit: '150 SpiritRattling Sceptre (2 free Warriors)',
    'Gem level': 'Level 7 +2',
    Sockets: '5 sockets',
    Minions: '6 enabled · 1 pinned',
  })
  assert.equal(text(statusNode()), 'Inputs changed')
  assert.equal(text(badgeNode()), 'Pending changes')

  // Switching sceptre type updates the sidebar Spirit note.
  selectSceptreOption(view, 'rattling')
  assert.equal(sidebarPairs().Spirit, '150 SpiritRattling Sceptre (2 free Warriors)')
  selectSceptreOption(view, 'other')
  assert.equal(sidebarPairs().Spirit, '150 SpiritNo Warrior sceptre')
  selectSceptreOption(view, 'stoic')
  assert.equal(sidebarPairs().Spirit, '150 SpiritStoic Sceptre (Discipline off)')
  view.control('discipline-aura').props.onChange({ currentTarget: { checked: true } })
  view.control('discipline-level').props.onInput(inputEvent('5'))
  assert.equal(sidebarPairs().Spirit, '150 SpiritStoic Sceptre · Discipline Lv 5 (+41 ES)')
  selectSceptreOption(view, 'rattling')
  assert.equal(sidebarPairs().Spirit, '150 SpiritRattling Sceptre (2 free Warriors)')

  // Disabling Warriors drops free Warriors from the Spirit summary.
  view.control('warrior-presence').props.onChange({ currentTarget: { checked: false } })
  assert.equal(sidebarPairs().Spirit, '150 Spirit')
  assert.equal(sidebarPairs().Minions, '5 enabled · 1 pinned')
  view.control('warrior-presence').props.onChange({ currentTarget: { checked: true } })

  // Invalid drafts display Unset / Spirit unset / Invalid inputs cleanly.
  edit('effective-level', '')
  assert.equal(sidebarPairs()['Gem level'], 'Unset')
  assert.equal(sidebarPairs().Minions, 'Invalid inputs')
  edit('effective-level', '7')
  edit('spirit', '-5')
  assert.equal(sidebarPairs().Spirit, 'Spirit unset')
  assert.equal(sidebarPairs().Minions, 'Invalid inputs')
  edit('spirit', '150')

  // Status transitions: Inputs changed -> Applied, not saved -> Saved -> Default setup.
  submit(false)
  assert.equal(text(statusNode()), 'Applied, not saved')
  assert.equal(text(badgeNode()), 'Updating…')
  respond()
  assertAbsent(badgeNode())
  assert.equal(text(statusNode()), 'Applied, not saved')
  assert.equal(items.has(savedInputsKey), false)

  submit(true)
  assert.equal(text(statusNode()), 'Saved')
  assert.equal(JSON.parse(items.get(savedInputsKey)).spirit, 150)

  // Priority and metric changes reflect in the #1 preview header and DPS label.
  view.nodes().find(n => n.type === 'select' && n.props?.id === 'army-objective').props.onChange({ currentTarget: { value: 'dps' } })
  assert.match(text(topSection()), /Pure DPS/)
  respond()
  view.nodes().find(n => n.type === 'select' && n.props?.id === 'army-ranking').props.onChange({ currentTarget: { value: 'singleTarget' } })
  const bossResult = respond()
  const bossDps = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(bossResult.rows[0].candidate.metrics.damage.singleTarget)
  assert.match(text(topSection()), new RegExp(`Boss DPS ${bossDps}`))

  // Worker error, empty rows, unavailable completion, and cancelled search states.
  edit('spirit', '160')
  submit(false)
  workers.at(-1).onmessage({ data: { error: 'Worker crashed', requestId: requests.at(-1).requestId } })
  assert.equal(text(inSidebar(n => n.props?.class === 'setup-sidebar-empty')), 'Search stopped')

  edit('spirit', '170')
  submit(false)
  view.control('search-control').props.onClick()
  assert.equal(text(inSidebar(n => n.props?.class === 'setup-sidebar-empty')), 'Search cancelled')

  edit('spirit', '180')
  submit(false)
  respond({ ...firstResult, rows: [] })
  assert.equal(text(inSidebar(n => n.props?.class === 'setup-sidebar-empty')), 'No feasible lineup')

  edit('spirit', '190')
  submit(false)
  respond({ ...firstResult, completion: 'unavailable', rows: [] })
  assert.equal(text(inSidebar(n => n.props?.class === 'setup-sidebar-empty')), 'No feasible lineup')

  // Reset returns to Default setup.
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(text(statusNode()), 'Default setup')
  assert.equal(sidebarPairs().Spirit, '220 SpiritRattling Sceptre (2 free Warriors)')
})

test('setup sidebar quick-edit controls mirror main-form draft state, Priority select, and compact support-limit warning', async t => {
  browserStorage(t)
  const workers = [], requests = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { requests.push(request) } terminate() {} }
  const view = await clientView(t, WorkerClass, 'default', {}, mod => mod.MinionOptions({ compareFeedbackMinMs: 0 }))
  const sidebar = () => view.nodes().find(n => n.type === 'aside' && n.props?.class === 'setup-sidebar')
  const descendants = node => (node?.children ?? []).flatMap(child => [child, ...descendants(child)])
  const inSidebar = predicate => descendants(sidebar()).find(predicate)

  // Support gem limit lives in Step 2 (not Advanced assumptions).
  const step2 = view.nodes().find(n => n.type === 'details' && n.props?.['data-step'] === 'step2')
  const advanced = view.nodes().find(n => n.type === 'details' && n.props?.class?.includes('generated-advanced'))
  assert.ok(descendants(step2).some(n => n.props?.name === 'max-support-gems'), 'Support gem limit is inside Step 2')
  assert.equal(descendants(advanced).some(n => n.props?.name === 'max-support-gems'), false, 'Support gem limit is no longer inside Advanced assumptions')

  // Fresh load: Step 1/2 active-value fields render real values matching the sidebar (no empty placeholder-only fields), while optional Support gem limit stays blank.
  assert.equal(valueOf(view.control('spirit')), 220, 'Step 1 Total Spirit renders active default value on fresh load')
  assert.equal(valueOf(view.control('sidebar-spirit')), 220)
  assert.equal(valueOf(view.control('effective-level')), 7)
  assert.equal(valueOf(view.control('sidebar-gem-level')), 7)
  assert.equal(valueOf(view.control('gem-level-bonus')), 1, 'Step 2 + Minion skill levels renders active default value on fresh load')
  assert.equal(valueOf(view.control('sidebar-gem-level-bonus')), 1)
  assert.equal(valueOf(view.control('max-support-gems')), '', 'Optional Support gem limit stays blank when unset')
  assert.equal(view.control('max-support-gems').props.placeholder, 'Unlimited')

  // Clearing a fallback-backed Step 1/2 field keeps it blank while typing and restores the fallback on blur.
  view.control('spirit').props.onInput(inputEvent(''))
  assert.equal(valueOf(view.control('spirit')), '', 'Clearing Step 1 Spirit stays blank while editing')
  view.control('spirit').props.onBlur({})
  assert.equal(valueOf(view.control('spirit')), 220, 'Blurring empty Step 1 Spirit restores fallback')
  view.control('gem-level-bonus').props.onInput(inputEvent(''))
  assert.equal(valueOf(view.control('gem-level-bonus')), '', 'Clearing Step 2 bonus stays blank while editing')
  view.control('gem-level-bonus').props.onBlur({})
  assert.equal(valueOf(view.control('gem-level-bonus')), 1, 'Blurring empty Step 2 bonus restores fallback')

  // Spirit stepper and typing mirror main-form spirit in both directions.
  view.control('sidebar-spirit-increase').props.onClick()
  assert.equal(valueOf(view.control('sidebar-spirit')), 221)
  assert.equal(valueOf(view.control('spirit')), 221)
  view.control('sidebar-spirit-decrease').props.onClick()
  assert.equal(valueOf(view.control('spirit')), 220)
  view.control('spirit').props.onInput(inputEvent('0'))
  assert.equal(valueOf(view.control('sidebar-spirit')), 0)
  assert.equal(view.control('sidebar-spirit-decrease').props.disabled, true, 'Spirit decrease disables at 0')
  view.control('sidebar-spirit').props.onInput(inputEvent('180'))
  assert.equal(valueOf(view.control('spirit')), 180)

  // Gem level stepper (1-20) and + Minion skill levels mirror Step 2 in both directions.
  assert.equal(valueOf(view.control('sidebar-gem-level')), 7)
  assert.equal(valueOf(view.control('sidebar-gem-level-bonus')), 1)
  view.control('sidebar-gem-level-increase').props.onClick()
  assert.equal(valueOf(view.control('effective-level')), 8)
  view.control('effective-level').props.onInput(inputEvent('20'))
  assert.equal(valueOf(view.control('sidebar-gem-level')), 20)
  assert.equal(view.control('sidebar-gem-level-increase').props.disabled, true, 'Gem level increase disables at 20')
  view.control('sidebar-gem-level').props.onInput(inputEvent('1'))
  assert.equal(valueOf(view.control('effective-level')), 1)
  assert.equal(view.control('sidebar-gem-level-decrease').props.disabled, true, 'Gem level decrease disables at 1')
  view.control('sidebar-gem-level-bonus').props.onInput(inputEvent('3'))
  assert.equal(valueOf(view.control('gem-level-bonus')), 3)
  view.control('gem-level-bonus').props.onInput(inputEvent('1'))
  assert.equal(valueOf(view.control('sidebar-gem-level-bonus')), 1)

  // Support gem limit stepper (blank = Unlimited), socket readout, and compact warning mirror Step 2.
  assert.equal(valueOf(view.control('sidebar-support-limit')), '')
  assert.equal(view.control('sidebar-support-limit').props.placeholder, 'Unlimited')
  assert.equal(view.control('sidebar-support-limit-decrease').props.disabled, true)
  assert.equal(text(inSidebar(n => n.props?.class?.includes('setup-sidebar-note'))), 'limit · 4 sockets')
  view.control('sidebar-support-limit-increase').props.onClick()
  assert.equal(valueOf(view.control('max-support-gems')), 1)
  assert.equal(valueOf(view.control('sidebar-support-limit')), 1)
  view.control('support-sockets').props.onChange({ currentTarget: { value: '2' } })
  assert.equal(text(inSidebar(n => n.props?.class?.includes('setup-sidebar-note'))), 'limit · 2 sockets')
  assertAbsent(inSidebar(n => n.props?.class?.includes('setup-sidebar-warning')))
  view.control('require-full-supports').props.onChange({ currentTarget: { checked: true } })
  const sidebarWarning = inSidebar(n => n.props?.class?.includes('setup-sidebar-warning'))
  assert.ok(sidebarWarning, 'Sidebar shows compact support-limit warning when limit < sockets and full sets are on')
  assert.match(text(sidebarWarning), /Full support sets need 2 support gems per minion, but your support gem limit is 1\./)
  assert.equal(sidebarWarning.props.role, undefined, 'Sidebar compact warning avoids duplicate role=status')
  view.control('sidebar-support-limit-decrease').props.onClick()
  assert.equal(valueOf(view.control('max-support-gems')), 0)
  assert.equal(view.control('sidebar-support-limit-decrease').props.disabled, true, 'Support limit decrease disables at 0')
  view.control('sidebar-support-limit').props.onInput(inputEvent(''))
  assert.equal(valueOf(view.control('max-support-gems')), '')
  assertAbsent(inSidebar(n => n.props?.class?.includes('setup-sidebar-warning')))

  // Priority select stays in sync with #army-objective in both directions.
  const mainPriority = () => view.nodes().find(n => n.type === 'select' && n.props?.id === 'army-objective')
  const sidebarPriority = () => view.control('sidebar-priority')
  assert.equal(sidebarPriority().props.value, 'balanced')
  sidebarPriority().props.onChange({ currentTarget: { value: 'dpsControl' } })
  assert.equal(mainPriority().props.value, 'dpsControl')
  mainPriority().props.onChange({ currentTarget: { value: 'defensive' } })
  assert.equal(sidebarPriority().props.value, 'defensive')

  // Every quick-edit button has an aria-label and no semicolons appear in sidebar text.
  for (const name of [
    'sidebar-spirit-decrease', 'sidebar-spirit-increase',
    'sidebar-gem-level-decrease', 'sidebar-gem-level-increase',
    'sidebar-support-limit-decrease', 'sidebar-support-limit-increase',
    'sidebar-open-minion-pool',
  ]) {
    assert.ok(view.control(name).props['aria-label']?.trim(), `${name} has an aria-label`)
  }
  assert.doesNotMatch(text(sidebar()), /;/, 'Sidebar copy contains no semicolons')
})

test('automatic-attacks-only scope, command labels in MinionPool, and collapsed full limits render accurately', async t => {
  const ssr = await views(t)
  const expectedScope = "Scores count only the minions' own automatic attacks. Command skills you trigger are not included."
  assert.equal(ssr.automaticAttacksScopeNote, expectedScope)
  const page = render(() => ssr.MinionOptions())
  assert.equal(page.includes('class="scope-note"'), false, 'Hero omits the duplicate scope note')
  const encodedScope = expectedScope.replaceAll("'", '&#39;')
  assert.ok(page.includes(`<p class="step-lede scope-note-inline">${encodedScope}</p>`) || page.includes(`<p class="step-lede scope-note-inline">${expectedScope}</p>`), 'Step 3 renders the automatic-attacks-only scope sentence')
  const scopeMatches = (page.split(encodedScope).length - 1) + (page.split(expectedScope).length - 1)
  assert.equal(scopeMatches, 1, 'Automatic-attacks-only scope sentence appears exactly once on the page')
  assert.match(page, /<ul class="assumptions-summary">/)
  assert.match(page, /<strong>Automatic attacks only<\/strong> — triggered command skills \(Gas Arrow, Explosive Demise, Death Storm, Enrage, Shattering Roar, Instability\) are not scored, and Skeletal Frost Mage&#39;s Ice Armour is off by default \(opt-in Durability only in Advanced assumptions\)\.|<strong>Automatic attacks only<\/strong> — triggered command skills \(Gas Arrow, Explosive Demise, Death Storm, Enrage, Shattering Roar, Instability\) are not scored, and Skeletal Frost Mage's Ice Armour is off by default \(opt-in Durability only in Advanced assumptions\)\./)
  assert.match(page, /<strong>Spectre estimates<\/strong> — Bind Spectre spell and attack scaling remain 1\.0 estimates pending live verification\. Vaal Guard \(32\) and Plague Harvester \(60\) use GhazzyTV 1\.0 creator observations \(base vs build-reduced unknown\), while other Spectre Spirit costs still use PoB2(?:'|&#39;)s pre-1\.0 formula\./)
  assert.match(page, /<strong>Partial profiles<\/strong> — Brute stun payoff, Cleric healing and revival, Reaver intrinsic Rage speed, Wolf Leap Slam and Rhoa riding are unmodeled, so those minions are undervalued here\./)
  assert.match(page, new RegExp(`<details class="assumptions-full"><summary>All ${research.planning_catalog.limits.length} model limits and data notes</summary><ul class="assumptions-list">`), 'Full catalog limits sit inside a collapsed-by-default disclosure')

  browserStorage(t)
  const view = await clientView(t, class { postMessage() {} terminate() {} })
  view.control('effective-level').props.onInput(inputEvent('20'))
  view.control('ascendancy-class').props.onChange({ currentTarget: { value: 'infernalist' } })
  const rowSmalls = id => {
    const input = view.control(`${id}-presence`)
    assert.ok(input, `${id} checkbox renders at level 20`)
    const out = []
    const walk = node => {
      if (node.type === 'small') out.push(text(node))
      for (const child of node.children ?? []) walk(child)
    }
    walk(input.parent)
    return out
  }
  const expectedCommands = {
    sniper: 'Gas Arrow command not scored',
    arsonist: 'Explosive Demise command not scored',
    'frost-mage': 'Ice Armour command off by default (opt-in Durability in Advanced)',
    'storm-mage': 'Death Storm command not scored',
    reaver: 'Enrage command and intrinsic Rage speed not scored',
    brute: 'Basic attacks only · Shattering Roar command and stun payoff not scored',
    hound: '1 hound · Infernalist · Instability command and Ignite aura not scored',
  }
  for (const [id, note] of Object.entries(expectedCommands)) {
    assert.ok(rowSmalls(id).includes(note), `${id} displays verified unscored command note: ${note}`)
    assert.ok(!note.includes(';'), `${id} note has no semicolons`)
  }
  view.control('hound-presence').props.onChange({ currentTarget: { checked: true } })
  view.control('loyal-pack').props.onChange({ currentTarget: { checked: true } })
  assert.ok(rowSmalls('hound').includes('3 hounds (Loyal Pack) · Infernalist · Instability command and Ignite aura not scored'), 'Hound keeps Loyal Pack count alongside Instability command note')
  assert.ok(rowSmalls('wolf-pack').some(s => s.includes('wolves per pack · Companion · basic attacks only')))
  assert.ok(rowSmalls('cleric').includes('Muster + capacity only · healing and revival unmodeled'))
  assert.ok(rowSmalls('rhoa-companion').includes('Opt-in unmounted attacks · riding unmodeled'))
  for (const id of ['warrior', 'frost-wraith', 'lightning-wraith']) {
    assert.equal(rowSmalls(id).some(s => /command/i.test(s)), false, `${id} has no player command skill label`)
  }
})

test('Step 2 auto-collapses once after first results load and respects user interaction, forceStepsOpen, stored preference, invalid fields, and empty results', async t => {
  const { items } = browserStorage(t)
  const workers = []
  const WorkerClass = class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() {}
  }
  const respond = (override) => {
    const worker = workers.at(-1)
    const result = override ?? compareMinionOptions(worker.request.journal, worker.request.research, worker.request.options)
    worker.onmessage({ data: { result, requestId: worker.request.requestId } })
    return result
  }
  const stepNode = (view, id) => view.nodes().find(n => n.type === 'details' && n.props?.['data-step'] === id)

  // Fresh visit: Step 2 starts open, auto-collapses once first non-empty results arrive without mutating localStorage.
  let view = await clientView(t, WorkerClass)
  assert.equal(stepNode(view, 'step1').props.open, true)
  assert.equal(stepNode(view, 'step2').props.open, true)
  const firstResult = respond()
  assert.ok(firstResult.rows.length > 0)
  assert.equal(stepNode(view, 'step1').props.open, true, 'Step 1 stays open after first results')
  assert.equal(stepNode(view, 'step2').props.open, false, 'Step 2 auto-collapses after first results on a fresh visit')
  assert.equal(items.has(stepsOpenKey), false, 'Auto-collapse does not write a stored steps-open preference')

  // Invalid submission inside auto-collapsed Step 2 reopens Step 2 via on:invalid.
  const form = view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning')
  const fakeDetails = { open: false, dataset: { step: 'step2' }, parentElement: null }
  form.props['on:invalid'].handleEvent({ target: { closest: () => fakeDetails } })
  assert.equal(fakeDetails.open, true, 'on:invalid sets details.open on collapsed Step 2')
  assert.equal(stepNode(view, 'step2').props.open, true, 'on:invalid reopens Step 2 state')

  // Manual reopen persists and subsequent results never auto-collapse Step 2 again.
  stepNode(view, 'step2').props.onToggle({ currentTarget: { open: false } })
  stepNode(view, 'step2').props.onToggle({ currentTarget: { open: true } })
  assert.equal(stepNode(view, 'step2').props.open, true)
  assert.deepEqual(JSON.parse(items.get(stepsOpenKey)), { step1: true, step2: true })
  view.control('spirit').props.onInput(inputEvent('140'))
  form.props.onSubmit({ preventDefault() {} })
  respond()
  assert.equal(stepNode(view, 'step2').props.open, true, 'Subsequent results never collapse manually reopened Step 2')
  view.dispose()

  // Returning user with saved inputs (and no explicit stepsOpenKey) still gets Step 2 auto-collapse.
  items.clear()
  items.set(savedInputsKey, JSON.stringify({ spirit: 140, effective_level: 10, gem_level_bonus: 1, support_sockets: 3 }))
  view = await clientView(t, WorkerClass)
  respond()
  assert.equal(stepNode(view, 'step1').props.open, true)
  assert.equal(stepNode(view, 'step2').props.open, false, 'Saved inputs alone do not count as a live Step 2 edit before first results')
  assert.equal(items.get(stepsOpenKey), undefined, 'Returning-user auto-collapse does not write stepsOpenKey')
  view.dispose()

  // Returning user who edits a Step 2 field before first results keeps Step 2 open.
  items.clear()
  items.set(savedInputsKey, JSON.stringify({ spirit: 140, effective_level: 10, gem_level_bonus: 1, support_sockets: 3 }))
  view = await clientView(t, WorkerClass)
  view.control('effective-level').props.onInput(inputEvent('11'))
  respond()
  assert.equal(stepNode(view, 'step2').props.open, true, 'Editing a Step 2 field after restoring saved inputs prevents auto-collapse')
  view.dispose()

  // Explicit stored preference keeps Step 2 open when first results arrive.
  items.set(stepsOpenKey, JSON.stringify({ step1: true, step2: true }))
  view = await clientView(t, WorkerClass)
  respond()
  assert.equal(stepNode(view, 'step2').props.open, true, 'Explicit stored steps-open preference disables auto-collapse')
  view.dispose()

  // Shared links (forceStepsOpen) keep Step 2 open after first results arrive.
  items.clear()
  view = await clientView(t, WorkerClass, 'default', { forceStepsOpen: true })
  respond()
  assert.equal(stepNode(view, 'step1').props.open, true)
  assert.equal(stepNode(view, 'step2').props.open, true, 'forceStepsOpen keeps Step 2 open after results')
  view.dispose()

  // User interaction with a Step 2 field before first results prevents auto-collapse.
  items.clear()
  view = await clientView(t, WorkerClass)
  view.control('effective-level').props.onInput(inputEvent('9'))
  respond()
  assert.equal(stepNode(view, 'step2').props.open, true, 'Editing a Step 2 field before results prevents auto-collapse')
  view.dispose()

  // Invalid Step 2 draft before first results prevents auto-collapse.
  items.clear()
  view = await clientView(t, WorkerClass)
  view.control('effective-level').props.onInput(inputEvent(''))
  respond()
  assert.equal(stepNode(view, 'step2').props.open, true, 'Invalid Step 2 input prevents auto-collapse')
  view.dispose()

  // Empty results (0 rows) do not auto-collapse Step 2.
  items.clear()
  view = await clientView(t, WorkerClass)
  respond({ ...firstResult, rows: [] })
  assert.equal(stepNode(view, 'step2').props.open, true, 'Empty results keep Step 2 open so the player can adjust inputs')
  view.dispose()
})

test('mobile #1 shortcut, decluttered Step 3 header, collapsed Inputs and model coverage drawer, and Sensitivity preset in Advanced assumptions', async t => {
  browserStorage(t)
  const workers = []
  const WorkerClass = class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() {}
  }
  const view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  const node = predicate => view.nodes().find(predicate)
  const descendants = root => {
    const out = []
    const walk = current => {
      if (!current?.children) return
      for (const child of current.children) { out.push(child); walk(child) }
    }
    walk(root)
    return out
  }
  const hasAncestor = (item, ancestor) => {
    for (let p = item?.parent; p; p = p.parent) if (p === ancestor) return true
    return false
  }
  const respond = (override) => {
    const worker = workers.at(-1)
    const result = override ?? compareMinionOptions(worker.request.journal, worker.request.research, worker.request.options)
    worker.onmessage({ data: { result, requestId: worker.request.requestId } })
    return result
  }

  // While loading: mobile shortcut shows Searching… and .search-progress stays outside any drawer.
  const mobileBar = () => node(n => n.type === 'section' && n.props?.class === 'mobile-top-shortcut')
  assert.ok(mobileBar())
  assert.match(text(mobileBar()), /Current #1Searching…/)
  const loadingProgress = node(n => n.props?.class === 'search-progress')
  assert.ok(loadingProgress, 'Active search progress is rendered outside the drawer while loading')
  assert.equal(hasAncestor(loadingProgress, node(n => n.props?.class === 'results-coverage-drawer army-guidance')), false)

  // Sensitivity preset lives inside Advanced assumptions, NOT in the Step 3 toolbar.
  const advanced = node(n => n.type === 'details' && n.props?.class === 'army-method army-guidance generated-advanced')
  const toolbar = node(n => n.props?.class === 'lineups-toolbar')
  const scenarioSelect = node(n => n.type === 'select' && n.props?.id === 'army-scenario')
  assert.ok(scenarioSelect, 'Sensitivity preset select keeps id="army-scenario"')
  assert.equal(hasAncestor(scenarioSelect, advanced), true, 'Sensitivity preset sits inside Advanced assumptions')
  assert.equal(hasAncestor(scenarioSelect, toolbar), false, 'Sensitivity preset is removed from the Step 3 toolbar')
  const toolbarSelectIds = descendants(toolbar).filter(n => n.type === 'select').map(n => n.props.id)
  assert.deepEqual(toolbarSelectIds, ['army-ranking', 'army-objective'], 'Step 3 toolbar keeps only Rank for and Priority dropdowns')

  // After results complete: mobile shortcut displays #1 + Fit + Jump to #1, and completed progress + caveats sit inside collapsed Inputs and model coverage drawer.
  const result = respond()
  const top = result.rows[0]
  const expectedComp = top.candidate.units.map(u => `${u.count} × ${u.name}`).join(' + ')
  assert.equal(text(descendants(mobileBar()).find(n => n.props?.class === 'mobile-top-shortcut-composition')), expectedComp)
  assert.equal(text(descendants(mobileBar()).find(n => n.props?.class === 'mobile-top-shortcut-fit')), `Score ${Math.round(top.fitScore * 10) / 10}`)
  const mobileJump = descendants(mobileBar()).find(n => n.type === 'a' && n.props?.class === 'mobile-top-shortcut-jump')
  assert.equal(mobileJump?.props.href, '#generated-minion-options')
  assert.equal(text(mobileJump), 'Jump to #1')

  const statusLine = node(n => n.props?.class === 'generated-status')
  assert.match(text(statusLine), /^10 lineups for 220 Spirit · best supports per composition · exact support search$/)
  assertAbsent(descendants(statusLine).find(n => n.props?.class === 'results-preset-badge'), 'Default case shows no preset badge')

  const drawer = node(n => n.type === 'details' && n.props?.class === 'results-coverage-drawer army-guidance')
  assert.ok(drawer)
  assert.equal(drawer.props.open, undefined, 'Inputs and model coverage drawer is collapsed by default')
  const drawerSummaries = descendants(drawer).filter(n => n.type === 'summary').map(s => text(s))
  assert.equal(drawerSummaries[0], 'Inputs and model coverage')
  assert.equal(drawerSummaries.filter(s => /Inputs .* model coverage/i.test(s)).length, 1, 'No duplicate Inputs and model coverage heading')

  const progressNodes = view.nodes().filter(n => n.props?.class === 'search-progress')
  assert.equal(progressNodes.length, 1, 'Completed search progress appears exactly once')
  assert.equal(hasAncestor(progressNodes[0], drawer), true, 'Completed idle search progress sits inside the collapsed drawer')
  assert.match(text(drawer), /4 support sockets per active skill/)
  assert.match(text(drawer), /Target-adjusted hits/)

  // Switching Sensitivity preset reruns worker and shows unobtrusive preset badge in the one-line summary.
  const beforeCalls = workers.length
  scenarioSelect.props.onChange({ currentTarget: { value: 'conservative' } })
  assert.ok(workers.at(-1).request.options.case === 'conservative', 'Preset change reruns worker with selected case')
  const presetResult = respond()
  assert.equal(presetResult.case, 'conservative')
  const presetBadge = node(n => n.props?.class === 'results-preset-badge')
  assert.ok(presetBadge, 'Non-default Sensitivity preset displays a badge in the summary line')
  assert.equal(text(presetBadge), 'Preset: Level 7 Spectres · no Shock')
  assert.ok(workers.length >= beforeCalls)

  // Returning to default clears the preset badge.
  scenarioSelect.props.onChange({ currentTarget: { value: 'default' } })
  assertAbsent(node(n => n.props?.class === 'results-preset-badge'), 'Default case clears the preset badge')

  // Blocking errors and cancelled progress stay visible outside the drawer.
  scenarioSelect.props.onChange({ currentTarget: { value: 'reducedUptime' } })
  view.control('search-control').props.onClick()
  const cancelledProgress = node(n => n.props?.class === 'search-progress')
  assert.ok(cancelledProgress)
  assert.equal(hasAncestor(cancelledProgress, node(n => n.props?.class === 'results-coverage-drawer army-guidance')), false, 'Cancelled progress stays outside the drawer')
  assert.match(text(mobileBar()), /Search cancelled/)

  view.control('search-control').props.onClick()
  workers.at(-1).onmessage({ data: { error: 'Worker failed', requestId: workers.at(-1).request.requestId } })
  const errorAlert = node(n => n.type === 'p' && n.props?.role === 'alert' && text(n) === 'Worker failed')
  assert.ok(errorAlert, 'Search error alert stays visible outside the drawer')
  assert.equal(hasAncestor(errorAlert, node(n => n.props?.class === 'results-coverage-drawer army-guidance')), false)
  assert.match(text(mobileBar()), /Search stopped/)

  // Blocking empty-domain and unmet-pin diagnostics stay visible outside the drawer.
  view.control('search-control').props.onClick()
  respond({
    ...result,
    rows: [],
    diagnostics: [
      ...result.diagnostics,
      { scope: 'pins', code: 'pinned-spirit', message: 'Pinned minions require at least 200 Spirit, available Spirit is 100.' },
      { scope: 'search', code: 'empty-domain', message: 'No feasible regular or Muster candidates under the declared inputs and resources.' },
    ],
  })
  const emptyDrawer = node(n => n.type === 'details' && n.props?.class === 'results-coverage-drawer army-guidance')
  const pinWarning = view.nodes().find(n => n.type === 'p' && n.props?.class === 'generated-limit' && text(n).includes('Pinned minions require at least 200 Spirit'))
  const domainWarning = view.nodes().find(n => n.type === 'p' && n.props?.class === 'generated-limit' && text(n).includes('No feasible regular or Muster candidates'))
  assert.ok(pinWarning && !hasAncestor(pinWarning, emptyDrawer), 'Unmet-pin blocking warning stays visible outside the drawer')
  assert.ok(domainWarning && !hasAncestor(domainWarning, emptyDrawer), 'Empty-domain blocking diagnostic stays visible outside the drawer')
  assert.match(text(node(n => n.props?.class === 'generated-status')), /^No feasible lineups for these inputs$/)
})

test('lineup cards label Score and chips with Durability, collapse theorycrafter details without raw JSON, and keep sandbox order synced', async t => {
  const view = await views(t)
  for (const [metric, shortLabel] of [['averageDps', 'Avg DPS'], ['singleTarget', 'Boss DPS'], ['multipleMobs', 'Pack DPS']]) {
    const result = compareMinionOptions(defaultPublicJournal, research, { metric, overrides: publicDefaultInputs })
    const html = render(() => view.GeneratedResults({ result }))
    assert.doesNotMatch(html, /class="army-code"/, `${metric} cards omit 3-letter army codes`)
    assert.equal((html.match(/<span class="army-score-label">Score<\/span>/g) ?? []).length, result.rows.length, `${metric} every card labels Score`)
    const statLists = [...html.matchAll(/<dl class="generated-stats">([\s\S]*?)<\/dl>/g)].map(m => m[1])
    assert.equal(statLists.length, result.rows.length)
    result.rows.forEach((row, i) => {
      const stats = statLists[i]
      const durability = Math.round(row.durabilityScore * 10) / 10
      const minionCount = row.candidate.units.reduce((n, unit) => n + unit.count * (unit.actors_per_count ?? 1), 0)
      assert.ok(stats.includes(`<span class="army-stat-unit">${shortLabel}</span>`), `${metric} card ${i + 1} labels DPS chip`)
      assert.ok(stats.includes(`<strong>${durability}</strong><span class="army-stat-unit">/100 Durability</span>`), `${metric} card ${i + 1} shows Durability chip matching Score formula`)
      assert.ok(stats.includes(`<strong>${minionCount}</strong><span class="army-stat-unit">${minionCount === 1 ? 'minion' : 'minions'}</span>`), `${metric} card ${i + 1} labels minion count chip`)
      assert.ok(stats.includes('skill gems') && stats.includes('support gems'))
      assert.doesNotMatch(stats, /Safety|Protection/)
    })
    const theorycrafterBlocks = [...html.matchAll(/<details class="theorycrafter-details"([^>]*)><summary>Details for theorycrafters<\/summary>([\s\S]*?)<\/details>/g)]
    assert.equal(theorycrafterBlocks.length, result.rows.length, `${metric} every card has a theorycrafter disclosure`)
    for (const [, attrs, body] of theorycrafterBlocks) {
      assert.ok(!/\bopen\b/.test(attrs), 'Details for theorycrafters is collapsed by default')
      assert.match(body, /Raw minion HP pool/)
      assert.match(body, /Available minion HP pool/)
      assert.match(body, /DPS \/ Durability scores/)
      assert.doesNotMatch(body, /DPS \/ Protection scores|Full-count raw capacity|Available capacity/)
    }
    assert.doesNotMatch(html, /\{"present":|"acting":|frost-mage\.presence:|warrior\.presence:|lightning-wraith\.presence:/, 'No raw JSON assumption dumps in rendered UI')
    // Expanded lineup keeps only compact level/quality/sockets summary outside theorycrafter details.
    const lineups = [...html.matchAll(/<ul class="generated-lineup">([\s\S]*?)<\/ul>/g)].map(m => m[1])
    for (const lineupHtml of lineups) {
      assert.doesNotMatch(lineupHtml, /applicable efficiency|present \d+%|able to act \d+%/)
    }
  }

  // Verify singular "1 minion" chip label with a single-minion budget.
  const singleResult = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 35,
      free_warriors_from_sceptre: 0,
      effective_level: 7,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' }])),
    },
  })
  const singleRowIndex = singleResult.rows.findIndex(r => r.candidate.units.reduce((n, u) => n + u.count * (u.actors_per_count ?? 1), 0) === 1)
  assert.ok(singleRowIndex >= 0, 'Single-minion test budget includes a 1-minion row')
  const singleHtml = render(() => view.GeneratedResults({ result: singleResult }))
  const singleStats = [...singleHtml.matchAll(/<dl class="generated-stats">([\s\S]*?)<\/dl>/g)][singleRowIndex][1]
  assert.ok(singleStats.includes('<strong>1</strong><span class="army-stat-unit">minion</span>'), 'Single-minion chip uses singular "minion"')

  // Verify Copy keeps the 3-letter army code while omitting legacy Safety, and Load #1 matches arrangedLineup order.
  const { copied } = browserAddress(t)
  const workers = []
  const client = await clientView(t, class { constructor() { workers.push(this) } postMessage() {} terminate() {} })
  const multiResult = compareMinionOptions(defaultPublicJournal, research, { overrides: { ...publicDefaultInputs, spirit: 200, effective_level: 10 } })
  workers.at(-1).onmessage({ data: { result: multiResult } })
  await client.nodes().find(n => n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied[0], /^PoE2 minion combination #1 \([A-Z]{3}\) · default\n/, 'Copy preserves the 3-letter army code')
  assert.doesNotMatch(copied[0], /\bSafety\b/, 'Copy omits legacy composite Safety')
  assert.ok(copied[0].includes(fitBreakdownLine(multiResult.rows[0], multiResult.objective)), 'Copy includes active Priority formula')
  client.control('sandbox-load-top').props.onClick()
  const topCard = client.nodes().find(n => n.type === 'article' && n.props?.class === 'army-card generated-card')
  const topCardLineup = topCard.children.find(n => n.type === 'details').children.find(n => n.props?.class === 'generated-detail').children.find(n => n.props?.class === 'generated-lineup')
  const expectedRows = topCardLineup.children.filter(n => n.type === 'li').map(li => ({
    group: li.children.find(n => n.props?.class === 'minion-attribution').props['data-group'],
    supports: li.children.find(n => n.props?.class === 'generated-supports').children.filter(n => n.type === 'li').map(slot => {
      const label = text(slot)
      return label === 'Empty slot' ? '' : label
    }),
  }))
  expectedRows.forEach((row, i) => {
    assert.equal(client.control(`sandbox-group-${i}`).props.value, row.group, `Load #1 row ${i} matches card #1 arrangedLineup order`)
    row.supports.forEach((name, j) => assert.equal(client.control(`sandbox-support-${i}-${j}`).props.value, name, `Load #1 row ${i} slot ${j} matches card #1 support order`))
  })
})

test('plain hero badge, monochrome setup input SVG icons, and collapsed Bones of Ullr drawer render cleanly', async t => {
  const ssr = await views(t)
  const page = render(() => ssr.MinionOptions())
  assert.match(page, /<p class="patch-badge">Updated for 1\.0\.0 game data\. Spectre scaling is an estimate, Vaal Guard and Plague Harvester Spirit use 1\.0 creator observations, and other Spectre costs are pre-1\.0\.<\/p>/)
  assert.ok(page.includes(`Patch ${research.planning_catalog.source.game_patch}`), 'Exact patch provenance remains in assumptions panel')
  assert.ok(page.includes(`Checked ${research.checked_on}`), 'Checked date remains in assumptions panel')

  browserStorage(t)
  const view = await clientView(t)
  const descendants = node => (node?.children ?? []).flatMap(child => [child, ...descendants(child)])
  const gearDrawer = view.nodes().find(n => n.type === 'details' && n.props?.class === 'gear-reservation army-guidance')
  assert.ok(gearDrawer, 'Bones of Ullr sits inside a collapsed Step 1 gear-reservation details')
  assert.equal(gearDrawer.props.open, undefined, 'Gear reservation drawer starts collapsed')
  assert.ok(descendants(gearDrawer).includes(view.control('bones-of-ullr-efficiency')), 'Bones of Ullr input lives inside gear-reservation')
  const iconTargets = [
    ['spirit', 'Total Spirit'],
    ['bones-of-ullr-efficiency', 'Bones of Ullr efficiency %'],
    ['effective-level', 'Gem level'],
    ['gem-level-bonus', '+ Minion skill levels'],
    ['quality', 'Common gem quality %'],
    ['support-sockets', 'Default support sockets per skill'],
  ]
  for (const [controlName, expectedLabel] of iconTargets) {
    const control = view.control(controlName)
    assert.ok(control, `Control ${controlName} exists`)
    let label = control.parent
    while (label && label.type !== 'label') label = label.parent
    assert.ok(label, `Control ${controlName} is inside a label`)
    const fieldLabel = descendants(label).find(n => n.props?.class === 'field-label')
    assert.ok(fieldLabel, `${controlName} has a field-label wrapper`)
    assert.equal(text(fieldLabel), expectedLabel, `${controlName} keeps exact label text`)
    const svg = descendants(fieldLabel).find(n => n.type === 'svg')
    assert.ok(svg, `${controlName} renders an inline SVG icon`)
    assert.equal(svg.props.width, '15')
    assert.equal(svg.props.height, '15')
    assert.equal(svg.props.stroke, 'currentColor')
    assert.equal(svg.props.fill, 'none')
    assert.equal(svg.props['stroke-width'], '1.75')
    assert.equal(svg.props['aria-hidden'], 'true')
  }
  const sceptreLegend = view.nodes().find(n => n.type === 'fieldset' && n.props?.class === 'sceptre-group')?.children.find(c => c.type === 'legend')
  assert.ok(sceptreLegend, 'Your sceptre fieldset renders a legend')
  const sceptreFieldLabel = descendants(sceptreLegend).find(n => n.props?.class === 'field-label')
  assert.equal(text(sceptreFieldLabel), 'Your sceptre')
  const sceptreSvg = descendants(sceptreFieldLabel).find(n => n.type === 'svg')
  assert.ok(sceptreSvg, 'Your sceptre legend renders an inline SVG icon')
  assert.equal(sceptreSvg.props.width, '15')
  assert.equal(sceptreSvg.props.height, '15')
  assert.equal(sceptreSvg.props.stroke, 'currentColor')
  assert.equal(sceptreSvg.props.fill, 'none')
  assert.equal(sceptreSvg.props['stroke-width'], '1.75')
  assert.equal(sceptreSvg.props['aria-hidden'], 'true')
})

test('explicit Compare shows Comparing... for at least the minimum delay, reveals results only after it, announces HH:MM updated/unchanged, and cleans up timers', async t => {
  browserStorage(t)
  browserAddress(t)
  const workers = [], requests = []
  const WorkerClass = class {
    constructor() { this.terminated = false; workers.push(this) }
    postMessage(request) { this.request = request; requests.push(request) }
    terminate() { this.terminated = true }
  }
  const view = await clientView(t, WorkerClass, 'default', { compareFeedbackMinMs: 60 })
  const form = () => view.nodes().find(n => n.type === 'form')
  const submitCompare = () => form().props.onSubmit({ preventDefault() {}, submitter: { name: '' } })
  const sidebarCompare = () => view.nodes().find(n => n.type === 'button' && n.props?.type === 'submit' && !n.props?.name && n.parent?.props?.class === 'setup-sidebar-buttons')
  const feedbackNode = () => view.nodes().find(n => n.props?.class === 'setup-sidebar-feedback compare-feedback-status')
  const statusText = () => text(feedbackNode())
  const generatedStatus = () => {
    const node = view.nodes().find(n => n.props?.class === 'generated-status')
    return node ? text(node) : ''
  }

  // Complete initial default search (220 Spirit) and cache it.
  const firstReq = requests.at(-1)
  const res100 = compareMinionOptions(firstReq.journal, firstReq.research, firstReq.options)
  workers.at(-1).onmessage({ data: { result: res100, requestId: firstReq.requestId } })
  assert.match(generatedStatus(), /for 220 Spirit/)
  assert.equal(statusText(), '', 'No Compare feedback before an explicit Compare click')
  assert.equal(feedbackNode().props.role, 'status')
  assert.equal(feedbackNode().props['aria-live'], 'polite')

  // 1. Explicit Compare on unchanged inputs (cache hit): shows Comparing... for >= minMs, then announces unchanged.
  const t0 = performance.now()
  submitCompare()
  assert.equal(text(sidebarCompare()), 'Comparing...')
  assert.equal(sidebarCompare().props.disabled, true)
  assert.equal(sidebarCompare().props['aria-busy'], true)
  assert.equal(statusText(), '', 'Status stays silent until the minimum delay completes')
  await new Promise(resolve => setTimeout(resolve, 25))
  assert.equal(text(sidebarCompare()), 'Comparing...', 'Still in working state before minimum delay finishes')
  assert.equal(statusText(), '')
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.ok(performance.now() - t0 >= 55)
  assert.equal(text(sidebarCompare()), 'Compare')
  assert.equal(sidebarCompare().props.disabled, false)
  assert.equal(sidebarCompare().props['aria-busy'], undefined)
  assert.match(statusText(), /^Compared \d{2}:\d{2} · results unchanged$/)

  // 2. Explicit Compare with changed inputs + fast worker: never reveals new results before minimum delay!
  view.control('spirit').props.onInput(inputEvent('150'))
  submitCompare()
  const req150 = requests.at(-1)
  const res150 = compareMinionOptions(req150.journal, req150.research, req150.options)
  workers.at(-1).onmessage({ data: { result: res150, requestId: req150.requestId } })
  assert.equal(text(sidebarCompare()), 'Comparing...', 'Fast worker still waits for minimum feedback delay')
  assert.match(generatedStatus(), /for 220 Spirit/, 'Updated results are NOT revealed before the minimum delay elapses')
  assert.equal(statusText(), '', 'Status line is NOT revealed before the minimum delay elapses')
  await new Promise(resolve => setTimeout(resolve, 85))
  assert.equal(text(sidebarCompare()), 'Compare')
  assert.match(generatedStatus(), /for 150 Spirit/, 'Updated results reveal once minimum delay completes')
  assert.match(statusText(), /^Compared \d{2}:\d{2} · results updated$/)

  // 3. Slow explicit Compare (worker answers after minMs): clears held stale rows once minMs elapses and reveals new results when worker completes.
  view.control('spirit').props.onInput(inputEvent('180'))
  submitCompare()
  const req180 = requests.at(-1)
  assert.equal(text(sidebarCompare()), 'Comparing...')
  assert.match(generatedStatus(), /for 150 Spirit/, 'Old result stays held during the initial minimum window')
  await new Promise(resolve => setTimeout(resolve, 85))
  assert.equal(generatedStatus(), '', 'Held stale result is cleared once minimum delay elapses while a slow search is still running')
  assert.equal(text(sidebarCompare()), 'Comparing...', 'Working state remains active while slow worker is still running')
  const res180 = compareMinionOptions(req180.journal, req180.research, req180.options)
  workers.at(-1).onmessage({ data: { result: res180, requestId: req180.requestId } })
  assert.equal(text(sidebarCompare()), 'Compare')
  assert.match(generatedStatus(), /for 180 Spirit/, 'Slow worker result renders immediately once minMs has already elapsed')
  assert.match(statusText(), /^Compared \d{2}:\d{2} · results updated$/)

  // 4. Cancelling during a held explicit Compare clears held stale rows instead of leaving them on screen.
  view.control('spirit').props.onInput(inputEvent('210'))
  submitCompare()
  assert.match(generatedStatus(), /for 180 Spirit/)
  const cancelButton = view.nodes().find(n => n.type === 'button' && text(n) === 'Cancel search')
  assert.ok(cancelButton, 'Cancel search is available during an active explicit Compare')
  cancelButton.props.onClick()
  assert.equal(generatedStatus(), '', 'Cancelling a held explicit Compare clears stale rows immediately')
  assert.equal(text(sidebarCompare()), 'Compare')
  assert.equal(statusText(), '')
  await new Promise(resolve => setTimeout(resolve, 85))
  assert.equal(generatedStatus(), '', 'Stale rows stay cleared after minimum delay passes')
  assert.equal(statusText(), '', 'Cancelled compare never announces completion')

  // 4b. Fast worker reply followed by Cancel inside the minimum delay ends loading and offers Search again.
  view.control('spirit').props.onInput(inputEvent('225'))
  submitCompare()
  const req225 = requests.at(-1)
  const res225 = compareMinionOptions(req225.journal, req225.research, req225.options)
  workers.at(-1).onmessage({ data: { result: res225, requestId: req225.requestId } })
  const fastCancelButton = view.nodes().find(n => n.type === 'button' && text(n) === 'Cancel search')
  assert.ok(fastCancelButton, 'Cancel search stays available during the hold window after a fast reply')
  fastCancelButton.props.onClick()
  assert.equal(generatedStatus(), '', 'Cancelling after a fast reply during hold clears held rows')
  assert.equal(text(sidebarCompare()), 'Compare')
  assert.equal(statusText(), '')
  assert.ok(view.nodes().find(n => n.type === 'button' && text(n) === 'Search again'), 'Cancelling after a fast reply during hold ends loading and shows Search again')
  await new Promise(resolve => setTimeout(resolve, 85))
  assert.equal(generatedStatus(), '', 'Held fast result never leaks after Cancel')
  assert.equal(statusText(), '', 'Cancelled fast compare never announces completion')

  // 5. Reset cleans up a pending feedback timer cleanly.
  submitCompare()
  assert.equal(text(sidebarCompare()), 'Comparing...')
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(text(sidebarCompare()), 'Compare')
  assert.equal(statusText(), '')
  await new Promise(resolve => setTimeout(resolve, 85))
  assert.equal(statusText(), '', 'Cancelled pending timer never fires after Reset')
})

test('MinionPool Enable all and Disable all respect eligibility, Companion limit, sceptre Warriors, Loyal Pack, pins, all-disabled No minions state, and persistence', async t => {
  const { items } = browserStorage(t)
  const { location } = browserAddress(t)
  const workers = [], requests = []
  const WorkerClass = class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request; requests.push(request) }
    terminate() {}
  }
  const respond = (view) => {
    const req = requests.at(-1)
    const result = compareMinionOptions(req.journal, req.research, req.options)
    workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })
    return result
  }

  let view = await clientView(t, WorkerClass, 'default', { compareFeedbackMinMs: 25 })
  const form = () => view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning')
  const submit = save => form().props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const enableBtn = () => view.control('minion-pool-enable-all')
  const disableBtn = () => view.control('minion-pool-disable-all')
  const poolNode = () => view.nodes().find(n => n.type === 'details' && n.props?.['aria-labelledby'] === 'minion-pool-title')
  const allSkills = research.planning_catalog.skills.filter(s => !s.disabled_reason)
  const level7Eligible = allSkills.filter(s => s.min_cut_level === null || s.min_cut_level <= 7).map(s => s.id)
  const level7Locked = allSkills.filter(s => s.min_cut_level !== null && s.min_cut_level > 7).map(s => s.id)

  // Initial level 7 neutral state (non-Infernalist): Hound is locked while opt-in level-7 skills remain unchecked, so Enable all starts enabled.
  assert.equal(enableBtn().props.type, 'button')
  assert.equal(enableBtn().props.class, 'journal-button')
  assert.equal(text(enableBtn()), 'Enable all')
  assert.equal(enableBtn().props.disabled, false, 'Enable all starts enabled at level 7 because opt-in level-7 minions are unchecked')
  assert.equal(disableBtn().props.type, 'button')
  assert.equal(disableBtn().props.class, 'journal-button')
  assert.equal(text(disableBtn()), 'Disable all')
  assert.equal(disableBtn().props.disabled, false, 'Disable all starts enabled at level 7 because 6 minions are checked')
  assertAbsent(view.control('hound-presence'), 'Infernal Hound starts locked and hidden for non-Infernalists')
  assert.equal(view.nodes().filter(n => n.type === 'input' && n.props?.name?.endsWith('-presence')).length, 12)
  const poolNote = text(poolNode())
  assert.ok(poolNote.includes('Disable all clears any pins.'), 'Helper text explains that Disable all clears pins')
  assert.ok(!poolNote.includes(';'), 'MinionPool copy contains no semicolons')

  // Complete initial default search before editing.
  respond(view)

  // Selecting Infernalist unlocks Hound (opt-in unchecked) so level-7 Enable all includes Hound too.
  view.control('ascendancy-class').props.onChange({ currentTarget: { value: 'infernalist' } })
  assert.ok(view.control('hound-presence'), 'Selecting Infernalist unlocks Hound in Step 2')
  assert.equal(view.control('hound-presence').props.checked, false)

  // 1. Enable all at level 7: enables all eligible minions, preserves free_warriors_from_sceptre = 0 and loyal_pack.
  selectSceptreOption(view, 'other')
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  enableBtn().props.onClick()
  for (const id of level7Eligible) {
    assert.equal(view.control(`${id}-presence`).props.checked, true, `Enable all enables eligible ${id}`)
  }
  for (const id of level7Locked) {
    assert.equal(view.control(`${id}-presence`).props.checked, false, `Enable all never enables locked ${id}`)
    assert.equal(view.control(`${id}-presence`).props.disabled, true, `Locked ${id} stays disabled`)
  }
  assert.equal(sceptreRadio(view, 'other').props.checked, true, 'Enable all preserves free_warriors_from_sceptre = 0')
  assert.equal(view.control('loyal-pack').props.checked, false, 'Enable all leaves loyal_pack unchanged (false)')
  assert.equal(enableBtn().props.disabled, true, 'Enable all disables itself once every eligible minion is enabled')
  assert.equal(disableBtn().props.disabled, false)

  // Verify Loyal Pack stays true if already checked and another eligible minion is re-enabled via Enable all.
  view.control('loyal-pack').props.onChange({ currentTarget: { checked: true } })
  view.control('sniper-presence').props.onChange({ currentTarget: { checked: false } })
  assert.equal(enableBtn().props.disabled, false)
  enableBtn().props.onClick()
  assert.equal(view.control('sniper-presence').props.checked, true)
  assert.equal(view.control('loyal-pack').props.checked, true, 'Enable all preserves existing loyal_pack = true')

  // Save and verify locked skills were NOT written as summoned: true, and share URL + localStorage round-trip.
  submit(true)
  const savedAfterEnableAll = JSON.parse(items.get(savedInputsKey))
  assert.equal(savedAfterEnableAll.free_warriors_from_sceptre, 0)
  assertAbsent(view.control('powered-zealot-presence'))
  assert.equal(savedAfterEnableAll.groups['powered-zealot'], undefined)
  assertAbsent(view.control('forgotten-stag-presence'))
  assert.equal(savedAfterEnableAll.groups['forgotten-stag'], undefined)
  for (const id of level7Eligible) assert.equal(savedAfterEnableAll.groups[id]?.summoned, true)
  for (const id of level7Locked) assert.equal(savedAfterEnableAll.groups[id]?.summoned, undefined, `Locked ${id} has no summoned override`)
  const enableShareQuery = encodeShareUrl({ overrides: savedAfterEnableAll, metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false })
  const enableDecoded = decodeShareUrl(enableShareQuery, research, defaultPublicJournal)
  assert.equal(enableDecoded.error, undefined)
  for (const id of level7Eligible) assert.equal(enableDecoded.state.overrides.groups[id]?.summoned, true)
  for (const id of level7Locked) assert.equal(enableDecoded.state.overrides.groups[id]?.summoned, undefined)

  // 2. Enable all at launch-day Spirit levels (level 14 at 200/300 Spirit and level 20 at 350 Spirit, all 13 skills enabled):
  // search stays legal, returns 10 ranked rows, and enforces <= 1 Companion per lineup.
  view.control('gem-level-bonus').props.onInput(inputEvent('0'))
  view.control('effective-level').props.onInput(inputEvent('14'))
  view.control('spirit').props.onInput(inputEvent('200'))
  selectSceptreOption(view, 'rattling')
  assert.equal(enableBtn().props.disabled, false, 'Raising level unlocks opt-in Companions so Enable all re-enables')
  enableBtn().props.onClick()
  for (const skill of allSkills) {
    assert.equal(view.control(`${skill.id}-presence`).props.checked, true, `Level 14 Enable all checks ${skill.id}`)
  }
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true, 'Enable all preserves free_warriors_from_sceptre = 2')
  assert.equal(enableBtn().props.disabled, true)
  for (const [level, spirit] of [[14, 200], [14, 300], [20, 350]]) {
    view.control('effective-level').props.onInput(inputEvent(String(level)))
    view.control('spirit').props.onInput(inputEvent(String(spirit)))
    submit(false)
    const launchResult = respond(view)
    await new Promise(resolve => setTimeout(resolve, 40))
    assert.equal(launchResult.completion, 'complete', `Level ${level} / ${spirit} Spirit all-enabled search completes`)
    assert.equal(launchResult.rows.length, 10, `Level ${level} / ${spirit} Spirit all-enabled search returns 10 ranked lineups`)
    for (const row of launchResult.rows) {
      const companionCount = row.candidate.allocations.filter(a => ['wolf-pack', 'rhoa-companion'].includes(a.group)).length
      assert.ok(companionCount <= 1, `Level ${level} / ${spirit} Spirit lineup respects Companion limit (got ${companionCount})`)
    }
  }
  // Reset back to level 14 / 100 Spirit for the rest of the flow.
  view.control('effective-level').props.onInput(inputEvent('14'))
  view.control('spirit').props.onInput(inputEvent('100'))

  // Also check with only Wolf Pack and Rhoa Companion enabled at 200 Spirit (enough Spirit for both, so Companion cap is actively binding).
  const companionOnlyResult = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      ...defaultInputs,
      spirit: 200,
      effective_level: 14,
      groups: Object.fromEntries(allSkills.map(s => [s.id, { summoned: ['wolf-pack', 'rhoa-companion'].includes(s.id) }])),
    },
  })
  assert.ok(companionOnlyResult.rows.length > 0)
  for (const row of companionOnlyResult.rows) {
    const companionCount = row.candidate.allocations.filter(a => ['wolf-pack', 'rhoa-companion'].includes(a.group)).length
    assert.ok(companionCount <= 1, 'Search enforces at most 1 Companion even when Spirit could afford both')
  }

  // 3. Disable all: disables every eligible minion, clears loyal_pack and pins, disables itself, shows No minions with zero errors.
  view.control('sniper-pin').props.onClick()
  view.control('brute-pin').props.onClick()
  assert.equal(view.control('sniper-pin').props['aria-pressed'], true)
  assert.equal(view.control('brute-pin').props['aria-pressed'], true)
  assert.equal(view.control('loyal-pack').props.checked, true)
  disableBtn().props.onClick()
  for (const skill of allSkills) {
    assert.equal(view.control(`${skill.id}-presence`).props.checked, false, `Disable all unchecks ${skill.id}`)
  }
  assertAbsent(view.control('loyal-pack'), 'Disable all clears Loyal Pack and hides its suboption')
  assert.equal(view.control('sniper-pin').props['aria-pressed'], false, 'Disable all clears Sniper pin')
  assert.equal(view.control('brute-pin').props['aria-pressed'], false, 'Disable all clears Brute pin')
  assert.equal(disableBtn().props.disabled, true, 'Disable all disables itself once nothing is enabled and no pins remain')
  assert.equal(enableBtn().props.disabled, false, 'Enable all re-enables once minions are disabled')
  assert.match(text(view.nodes().find(n => n.type === 'details' && n.props?.['data-step'] === 'step2').children[0]), /0 minions enabled/)
  assert.equal(text(view.nodes().find(n => n.props?.class === 'setup-sidebar-summary').children[3].children[1].children.find(c => c.props?.class === 'setup-sidebar-static')), '0 enabled')
  assert.equal(view.control('sidebar-open-minion-pool').props['aria-label'], 'Open Minion pool (0 enabled)')

  // 4. Stale pin on a locked skill keeps Disable all enabled even when all eligible skills are disabled, and clicking Disable all clears it.
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: false } })
  view.control('brute-presence').props.onChange({ currentTarget: { checked: true } })
  view.control('brute-pin').props.onClick()
  assert.equal(view.control('brute-pin').props['aria-pressed'], true)
  view.control('effective-level').props.onInput(inputEvent('7'))
  // Now brute is locked (min_cut_level 13) and all level-7 eligible skills are already unchecked, yet brute remains pinned.
  assert.equal(disableBtn().props.disabled, false, 'Disable all stays enabled when a stale pin remains')
  disableBtn().props.onClick()
  assertAbsent(view.control('brute-pin'), 'Stale pin cleared (hidden since unavailable and unpinned)')
  assert.equal(disableBtn().props.disabled, true, 'Disable all disables once stale pin is cleared')

  // 5. Invalid snapshot (cleared required common gem level) disables both buttons safely.
  view.control('effective-level').props.onInput(inputEvent(''))
  assert.equal(enableBtn().props.disabled, true, 'Enable all disables when snapshot is unavailable')
  assert.equal(disableBtn().props.disabled, true, 'Disable all disables when snapshot is unavailable')
  view.control('effective-level').props.onInput(inputEvent('7'))
  assert.equal(enableBtn().props.disabled, false)
  assert.equal(disableBtn().props.disabled, true)

  // 6. Explicit Compare in all-disabled state shows no-lineup explanation with zero cards, zero errors + pos-ix09 Compare feedback.
  submit(false)
  const allDisabledResult = respond(view)
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(allDisabledResult.completion, 'complete')
  assert.equal(allDisabledResult.rows.length, 0)
  assert.equal(view.nodes().some(n => n.props?.role === 'alert'), false, 'All-disabled state produces zero error alerts')
  assert.equal(view.nodes().some(n => n.props?.class?.includes('army-card')), false, 'All-disabled state renders zero ranked cards')
  assert.match(text(view.nodes().find(n => n.props?.class === 'generated-status')), /^No feasible lineups for these inputs$/)
  assert.ok(view.nodes().some(n => n.props?.class === 'generated-limit' && /No minions are enabled in the minion pool/.test(text(n))))
  assert.match(text(view.nodes().find(n => n.props?.class === 'mobile-top-shortcut')), /No feasible lineup/)
  assert.match(text(view.nodes().find(n => n.props?.class === 'setup-sidebar-empty')), /No feasible lineup/)
  assert.match(text(view.nodes().find(n => n.props?.class === 'setup-sidebar-feedback compare-feedback-status')), /^Compared \d{2}:\d{2} · results updated$/)

  // 7. Save bar, Save inputs, and share URL round-trip cleanly in the all-disabled state.
  assert.ok(view.nodes().some(n => n.props?.class === 'floating-action-bar'), 'Floating Save bar appears for unsaved all-disabled state')
  submit(true)
  assert.equal(view.nodes().some(n => n.props?.class === 'floating-action-bar'), false, 'Floating Save bar hides once all-disabled state is saved')
  const savedAllDisabled = JSON.parse(items.get(savedInputsKey))
  assert.equal(savedAllDisabled.loyal_pack, undefined)
  assert.equal(savedAllDisabled.required_groups, undefined)
  for (const id of level7Eligible) assert.equal(savedAllDisabled.groups[id]?.summoned, false)
  const disabledShareQuery = encodeShareUrl({ overrides: savedAllDisabled, metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false })
  assert.equal(location.search, disabledShareQuery, 'Address bar syncs all-disabled share URL')
  const disabledDecoded = decodeShareUrl(disabledShareQuery, research, defaultPublicJournal)
  assert.equal(disabledDecoded.error, undefined)
  for (const id of level7Eligible) assert.equal(disabledDecoded.state.overrides.groups[id]?.summoned, false)
  assert.equal(disabledDecoded.state.overrides.loyal_pack, undefined)
  assert.equal(disabledDecoded.state.overrides.required_groups, undefined)
  const reEncoded = encodeShareUrl(disabledDecoded.state)
  assert.equal(reEncoded, disabledShareQuery, 'All-disabled share URL round-trips identically')

  // Reload from localStorage: restores all-disabled state and keeps Step 2 open when no lineups exist.
  view.dispose()
  view = await clientView(t, WorkerClass, 'default', { compareFeedbackMinMs: 0 })
  for (const id of level7Eligible) assert.equal(view.control(`${id}-presence`).props.checked, false, `Restored ${id} stays unchecked`)
  assert.equal(view.control('minion-pool-disable-all').props.disabled, true, 'Disable all stays disabled after restoring all-disabled save')
  assert.equal(view.control('minion-pool-enable-all').props.disabled, false, 'Enable all stays enabled after restoring all-disabled save')
  const restoredResult = respond(view)
  assert.equal(restoredResult.rows.length, 0)
  assert.equal(view.nodes().find(n => n.type === 'details' && n.props?.['data-step'] === 'step2').props.open, true, 'Step 2 stays open when restored all-disabled search yields no lineups')
})

test('Custom base Spirit overrides work for every modeled minion and companion, update ranked lineups, reset cleanly, save and share', async t => {
  const { items } = browserStorage(t)
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass, 'default', { share: decodeShareUrl('?v=3', research) })
  const descendants = node => (node.children ?? []).flatMap(child => [child, ...descendants(child)])
  const badge = id => { const found = descendants(view.control(`${id}-presence`).parent).find(n => n.props?.class === 'minion-cost-badge'); return found && text(found) }
  const edit = (name, value) => view.control(name).props.onInput(inputEvent(value))
  const submit = (save = false) => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const panel = () => view.nodes().find(n => n.type === 'details' && n.props?.class === 'calibration-inputs custom-base-spirit')
  const summary = () => text(panel().children.find(n => n.type === 'summary'))
  const resetCosts = () => view.control('reset-base-spirit')
  const baseSpiritFieldCaption = id => text(view.control(`${id}-base-spirit`).parent.children.find(n => n.type === 'small'))
  const group = id => normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides).groups.find(g => g.id === id)

  // Every selectable skill appears in catalog order with level-scaled placeholders.
  const allSkills = research.planning_catalog.skills.filter(s => !s.disabled_reason)
  assert.equal(allSkills.length, 19)
  assert.equal(panel().props.open, undefined, 'Custom base Spirit disclosure starts collapsed')
  assert.equal(summary(), 'Custom base Spirit on your gems')
  assert.equal(resetCosts().props.disabled, true)
  const panelInputs = descendants(panel()).filter(n => n.type === 'input' && typeof n.props?.name === 'string' && n.props.name.endsWith('-base-spirit'))
  assert.deepEqual(panelInputs.map(n => n.props.name), allSkills.map(s => `${s.id}-base-spirit`), 'Base Spirit inputs follow catalog order')
  assert.equal(view.control('frost-mage-base-spirit').props.placeholder, '46', 'Frost Mage placeholder tracks level 7 table cost')
  assert.equal(view.control('warrior-base-spirit').props.placeholder, '23', 'Warrior placeholder tracks level 7 table cost')
  assert.equal(view.control('hound-base-spirit').props.placeholder, '0', 'Infernal Hound placeholder shows constant 0')
  assert.equal(view.control('wolf-pack-base-spirit').props.placeholder, '60', 'Wolf Pack placeholder shows constant 60')
  assert.equal(view.control('rhoa-companion-base-spirit').props.placeholder, '100', 'Rhoa Companion placeholder shows constant 100')
  assert.equal(view.control('ravenous-swarm-base-spirit').props.placeholder, '30', 'Ravenous Swarm placeholder shows constant 30')
  for (const skill of allSkills) {
    const expectedCaption = skill.species !== null
      ? skill.reservation.source === 'ghazzy_10_spectres'
        ? 'Blank uses 1.0 creator observation (base vs build-reduced unknown)'
        : 'Blank uses pre-1.0 Spectre cost'
      : skill.reservation.constant
        ? 'Blank uses fixed Spirit cost'
        : 'Blank uses 1.0 table cost'
    assert.equal(baseSpiritFieldCaption(skill.id), expectedCaption, `${skill.name} default base Spirit caption matches its cost source`)
  }
  assert.equal(baseSpiritFieldCaption('frost-mage'), 'Blank uses 1.0 table cost')
  assert.equal(baseSpiritFieldCaption('frost-wraith'), 'Blank uses pre-1.0 Spectre cost')
  assert.equal(baseSpiritFieldCaption('lightning-wraith'), 'Blank uses pre-1.0 Spectre cost')
  assert.equal(baseSpiritFieldCaption('vaal-guard'), 'Blank uses 1.0 creator observation (base vs build-reduced unknown)')
  assert.equal(baseSpiritFieldCaption('plague-harvester'), 'Blank uses 1.0 creator observation (base vs build-reduced unknown)')
  assertAbsent(view.control('forgotten-stag-base-spirit'))
  assertAbsent(view.control('powered-zealot-base-spirit'))
  assert.equal(baseSpiritFieldCaption('hound'), 'Blank uses fixed Spirit cost')
  assert.equal(baseSpiritFieldCaption('wolf-pack'), 'Blank uses fixed Spirit cost')
  assert.equal(baseSpiritFieldCaption('rhoa-companion'), 'Blank uses fixed Spirit cost')

  // Placeholders react to Gem level, per-skill effective level, and manual Warrior level.
  edit('effective-level', '10')
  assert.equal(view.control('frost-mage-base-spirit').props.placeholder, '43', 'Frost Mage placeholder updates to level 10 table cost')
  assert.equal(view.control('warrior-base-spirit').props.placeholder, '22', 'Warrior placeholder tracks common level when following')
  for (let i = 0; i < 9; i++) view.control('frost-mage-level-decrease').props.onClick()
  assert.equal(view.control('frost-mage-base-spirit').props.placeholder, '120', 'Frost Mage placeholder tracks its per-skill effective level')
  view.control('frost-mage-level-reset').props.onClick()
  edit('effective-level', '8')
  assert.equal(view.control('frost-mage-base-spirit').props.placeholder, '46')

  // Non-Spectre (Frost Mage) and Companion (Wolf Pack) overrides update badges, summary count, reservation, and ranked lineups.
  edit('frost-mage-base-spirit', '25')
  assert.equal(badge('frost-mage'), '25 Spirit · max 4', 'Overridden Frost Mage base Spirit updates live pool badge')
  assert.equal(summary(), 'Custom base Spirit on your gems · 1 custom')
  assert.equal(resetCosts().props.disabled, false)
  view.control('wolf-pack-presence').props.onChange({ currentTarget: { checked: true } })
  edit('wolf-pack-base-spirit', '40')
  assert.equal(badge('wolf-pack'), '40 Spirit · max 1', 'Overridden Wolf Pack base Spirit updates live pool badge')
  assert.equal(summary(), 'Custom base Spirit on your gems · 2 custom')
  submit(true)
  assert.deepEqual(requests.at(-1).options.overrides.groups['frost-mage'], { base_spirit: [25, 25] })
  assert.deepEqual(requests.at(-1).options.overrides.groups['wolf-pack'], { summoned: true, base_spirit: [40, 40] })
  assert.deepEqual(group('frost-mage').inputs.baseSpirit.value, [25, 25])
  assert.equal(group('frost-mage').inputs.baseSpirit.source, 'planning override: frost-mage base Spirit')
  assert.deepEqual(group('wolf-pack').inputs.baseSpirit.value, [40, 40])
  assert.equal(group('wolf-pack').inputs.baseSpirit.source, 'planning override: wolf-pack base Spirit')

  // Verify ranked lineups reflect the lowered Frost Mage cost (4 Frost Mages fit in 100 Spirit, vs max 2 at pre-1.0 cost 46).
  const frostOnly = baseSpiritOverride => ({
    ...publicDefaultInputs,
    spirit: 100,
    effective_level: 7,
    gem_level_bonus: 0,
    free_warriors_from_sceptre: 0,
    groups: {
      ...Object.fromEntries(allSkills.map(s => [s.id, { summoned: s.id === 'frost-mage' }])),
      warrior: { effective_level: 7, summoned: false },
      'frost-mage': baseSpiritOverride === undefined ? { summoned: true } : { summoned: true, base_spirit: [baseSpiritOverride, baseSpiritOverride] },
    },
  })
  const defaultRanked = compareMinionOptions(defaultPublicJournal, research, { metric: 'averageDps', case: 'default', overrides: frostOnly(undefined) })
  const customRanked = compareMinionOptions(defaultPublicJournal, research, { metric: 'averageDps', case: 'default', overrides: frostOnly(25) })
  const topCount = res => res.rows[0].candidate.allocations.find(a => a.group === 'frost-mage')?.count ?? 0
  assert.equal(topCount(defaultRanked), 2, 'Default pre-1.0 table cost (46) fits at most 2 Frost Mages in 100 Spirit')
  assert.equal(topCount(customRanked), 4, 'Custom 25 base Spirit fits 4 Frost Mages in 100 Spirit and updates ranked lineups')
  assert.equal(customRanked.rows[0].candidate.resources.spirit.max, 100)
  // Bones of Ullr efficiency applies on top of the custom base Spirit: round(25 / 1.25) = 20 -> 5 Frost Mages in 100 Spirit.
  const customWithUllr = compareMinionOptions(defaultPublicJournal, research, { metric: 'averageDps', case: 'default', overrides: { ...frostOnly(25), bones_of_ullr_efficiency_percent: 25 } })
  assert.equal(topCount(customWithUllr), 5, 'Bones of Ullr reservation efficiency applies on top of custom base Spirit')

  // Saved localStorage inputs and share URLs round-trip both non-Spectre overrides cleanly.
  const saved = JSON.parse(items.get(savedInputsKey))
  assert.deepEqual(saved.groups['frost-mage'], { base_spirit: [25, 25] })
  assert.deepEqual(saved.groups['wolf-pack'], { summoned: true, base_spirit: [40, 40] })
  const query = encodeShareUrl({ overrides: requests.at(-1).options.overrides, metric: 'averageDps', case: 'default', includeSupportVariants: false })
  const decoded = decodeShareUrl(query, research)
  assert.equal(decoded.error, undefined)
  assert.deepEqual(decoded.state.overrides.groups['frost-mage'], { base_spirit: [25, 25] })
  assert.deepEqual(decoded.state.overrides.groups['wolf-pack'], { summoned: true, base_spirit: [40, 40] })
  view.dispose()
  view = await clientView(t, WorkerClass, 'default', { share: decoded })
  assert.equal(valueOf(view.control('frost-mage-base-spirit')), 25)
  assert.equal(valueOf(view.control('wolf-pack-base-spirit')), 40)
  assert.equal(summary(), 'Custom base Spirit on your gems · 2 custom')
  assert.equal(badge('frost-mage'), '25 Spirit · max 4')
  assert.equal(badge('wolf-pack'), '40 Spirit · max 1')

  // Reload from localStorage restores both non-Spectre overrides.
  view = await reloadSavedInputs(t, view, items, saved, WorkerClass)
  assert.equal(valueOf(view.control('frost-mage-base-spirit')), 25)
  assert.equal(valueOf(view.control('wolf-pack-base-spirit')), 40)
  assert.equal(summary(), 'Custom base Spirit on your gems · 2 custom')

  // Reset base Spirit costs clears all base Spirit overrides (non-Spectre and Spectre) in one click while keeping other group settings.
  edit('frost-wraith-base-spirit', '42')
  for (let i = 0; i < 4; i++) view.control('frost-mage-level-increase').props.onClick()
  assert.equal(summary(), 'Custom base Spirit on your gems · 3 custom')
  resetCosts().props.onClick()
  assert.equal(summary(), 'Custom base Spirit on your gems')
  assert.equal(resetCosts().props.disabled, true)
  for (const skill of allSkills) assert.equal(valueOf(view.control(`${skill.id}-base-spirit`)), '')
  submit()
  const afterReset = requests.at(-1).options.overrides.groups
  assert.deepEqual(afterReset['frost-mage'], { effective_level: 12 }, 'Reset base Spirit keeps per-skill effective level')
  assert.deepEqual(afterReset['wolf-pack'], { summoned: true }, 'Reset base Spirit keeps pool inclusion')
  assert.equal(afterReset['frost-wraith'], undefined, 'Reset base Spirit removes emptied group')
  assert.deepEqual(group('frost-mage').inputs.baseSpirit.value, [43, 43], 'Frost Mage falls back to level-12 pre-1.0 table cost')
  assert.deepEqual(group('wolf-pack').inputs.baseSpirit.value, [60, 60], 'Wolf Pack falls back to constant 60')

  // Imported [min, max] range on a non-Spectre skill stays intact until replaced or reset.
  const nonSpectreRanged = { ...publicDefaultInputs, groups: { ...publicDefaultInputs.groups, 'frost-mage': { base_spirit: [30, 35] } } }
  view = await reloadSavedInputs(t, view, items, nonSpectreRanged, WorkerClass)
  assert.equal(valueOf(view.control('frost-mage-base-spirit')), '')
  assert.equal(view.control('frost-mage-base-spirit').props.placeholder, '30–35')
  assert.equal(baseSpiritFieldCaption('frost-mage'), 'Imported range · type a single cost to replace')
  assert.equal(baseSpiritFieldCaption('frost-wraith'), 'Blank uses pre-1.0 Spectre cost')
  assert.equal(baseSpiritFieldCaption('hound'), 'Blank uses fixed Spirit cost')
  assert.equal(baseSpiritFieldCaption('warrior'), 'Blank uses 1.0 table cost')
  assert.equal(summary(), 'Custom base Spirit on your gems · 1 custom')
  assert.equal(badge('frost-mage'), '30–35 Spirit · max 6')
  submit()
  assert.deepEqual(requests.at(-1).options.overrides.groups['frost-mage'], { base_spirit: [30, 35] })
  edit('frost-mage-base-spirit', '32')
  assert.equal(baseSpiritFieldCaption('frost-mage'), 'Blank uses 1.0 table cost')
})

test('issue-link helpers validate GitHub issue URLs, default to REPO_URL, and keep large 5-socket lineups within URL budget', () => {
  assert.equal(REPO_URL, 'https://github.com/luccahuguet/summoner-of-exile')
  assert.equal(DEFAULT_ISSUES_URL, 'https://github.com/luccahuguet/summoner-of-exile/issues/new')
  assert.equal(readConfiguredIssuesUrl(), DEFAULT_ISSUES_URL)
  assert.equal(readConfiguredIssuesUrl(undefined), DEFAULT_ISSUES_URL)
  assert.equal(readConfiguredIssuesUrl(''), DEFAULT_ISSUES_URL)
  assert.equal(readConfiguredIssuesUrl('   '), DEFAULT_ISSUES_URL)
  assert.equal(readConfiguredIssuesUrl('https://github.com/example/summoner-of-exile/issues/new/'), 'https://github.com/example/summoner-of-exile/issues/new')
  assert.equal(readConfiguredIssuesUrl('javascript:alert(1)'), null)
  assert.equal(readConfiguredIssuesUrl('https://evil.example/a/b/issues/new'), null)

  assert.equal(resolveIssuesUrl(undefined), null)
  assert.equal(resolveIssuesUrl(null), null)
  assert.equal(resolveIssuesUrl(''), null)
  assert.equal(resolveIssuesUrl('   '), null)
  assert.equal(resolveIssuesUrl('javascript:alert(1)'), null)
  assert.equal(resolveIssuesUrl('http://github.com/example/summoner-of-exile/issues/new'), null)
  assert.equal(resolveIssuesUrl('https://evil.example/example/summoner-of-exile/issues/new'), null)
  assert.equal(resolveIssuesUrl('https://github.com/example/summoner-of-exile/issues'), null)
  assert.equal(resolveIssuesUrl('https://github.com/example/../issues/new'), null)
  assert.equal(resolveIssuesUrl('https://github.com/example/repo/issues/new?foo=bar'), null)
  assert.equal(resolveIssuesUrl('https://github.com/example/repo/issues/new#frag'), null)
  assert.equal(
    resolveIssuesUrl('  https://github.com/example/summoner-of-exile/issues/new/  '),
    'https://github.com/example/summoner-of-exile/issues/new',
  )

  assert.equal(formatBrowserContext({ userAgent: 'TestBrowser/1.0' }, { width: 1280, height: 900 }), 'TestBrowser/1.0 (1280x900)')
  assert.equal(formatBrowserContext({ userAgent: 'TestBrowser/1.0' }, null), 'TestBrowser/1.0')
  assert.equal(formatBrowserContext(null, { width: 390, height: 844 }), '390x844')
  assert.equal(formatBrowserContext(null, null), 'unknown')

  assert.equal(
    buildWrongNumberIssueUrl('javascript:alert(1)', { shareLink: 'https://example.com/', gamePatch: '1.0.0', browser: 'Test' }),
    null,
  )
  const built = buildWrongNumberIssueUrl('https://github.com/example/summoner-of-exile/issues/new', {
    shareLink: 'https://summoner-of-exile.vercel.app/?v=1&spirit=150',
    gamePatch: '1.0.0 notes (0.5.5 base tables)',
    browser: 'TestBrowser/1.0 (1280x900)',
  })
  assert.ok(typeof built === 'string')
  const parsed = new URL(built)
  assert.equal(parsed.origin + parsed.pathname, 'https://github.com/example/summoner-of-exile/issues/new')
  assert.equal(parsed.searchParams.get('template'), WRONG_NUMBER_ISSUE_TEMPLATE)
  assert.equal(parsed.searchParams.get('share-link'), 'https://summoner-of-exile.vercel.app/?v=1&spirit=150')
  assert.equal(parsed.searchParams.get('game-patch'), '1.0.0 notes (0.5.5 base tables)')
  assert.equal(parsed.searchParams.get('browser'), 'TestBrowser/1.0 (1280x900)')

  // Large multi-group 5-socket lineup with full assumptions + long share URL stays <= maxIssueUrlLength
  // and preserves share-link, game-patch, browser, and lineup.
  const allGroups = Object.fromEntries(research.planning_catalog.skills.map(skill => [
    skill.id,
    { ...(skill.id === 'hound' ? { unlocked: true } : {}), summoned: true, effective_level: 20, quality: 20, support_sockets: 5 },
  ]))
  const bigOverrides = {
    spirit: 1200,
    free_warriors_from_sceptre: 0,
    discipline_level: 20,
    sceptre_mods: {
      ally_damage_percent: 120,
      ally_attack_speed_percent: 30,
      ally_cast_speed_percent: 25,
      ally_added_attack_physical: [20, 40],
      ally_added_attack_fire: [15, 30],
      ally_added_attack_cold: [12, 24],
      ally_added_attack_lightning: [5, 50],
      minion_life_percent: 45,
    },
    effective_level: 20,
    gem_level_bonus: 4,
    quality: 20,
    support_sockets: 5,
    loyal_pack: true,
    combat: { ice_armour_uptime: 0.667, armour_break_horizon_seconds: 15 },
    groups: allGroups,
  }
  const bigResult = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      ...bigOverrides,
      groups: Object.fromEntries(research.planning_catalog.skills.map(skill => [
        skill.id,
        { summoned: ['warrior', 'frost-mage'].includes(skill.id), effective_level: 20, quality: 20, support_sockets: 5 },
      ])),
    },
  })
  const bigContext = {
    ...bigResult,
    snapshot: compareMinionOptions(defaultPublicJournal, research, {
      overrides: {
        ...bigOverrides,
        spirit: 25,
        groups: allGroups,
      },
    }).snapshot,
  }
  const bigArmy = compareCustomArmy(
    { ...bigContext, snapshot: { ...bigContext.snapshot, resources: { ...bigContext.snapshot.resources, spirit: { ...bigContext.snapshot.resources.spirit, value: 1200 } } } },
    [
      { group: 'warrior', count: 2, supports: ['Muster', 'Brutality II', 'Rage I', 'Rapid Attacks II', 'Heavy Swing'] },
      { group: 'sniper', count: 2, supports: ['Muster', 'Brutality II', 'Rapid Attacks II', 'Heft', 'Multishot II'] },
      { group: 'frost-mage', count: 2, supports: ['Muster', 'Cold Attunement', 'Rapid Casting II', 'Controlled Destruction', 'Multishot II'] },
      { group: 'storm-mage', count: 2, supports: ['Muster', 'Lightning Attunement', 'Rapid Casting II', 'Controlled Destruction', 'Elemental Army'] },
      { group: 'arsonist', count: 2, supports: ['Muster', 'Fire Attunement', 'Elemental Armament II', 'Rapid Attacks II', 'Multishot II'] },
      { group: 'reaver', count: 2, supports: ['Muster', 'Brutality II', 'Rage I', 'Rapid Attacks II', 'Heavy Swing'] },
      { group: 'brute', count: 1, supports: ['Muster', 'Brutality II', 'Rage I', 'Rapid Attacks II', 'Heavy Swing'] },
      { group: 'cleric', count: 1, supports: ['Meat Shield II', 'Elemental Army', 'Last Gasp'] },
      { group: 'ravenous-swarm', count: 1, supports: ['Armour Demolisher II', 'Corrosion', 'Rapid Attacks II', 'Brutality II', 'Rage I'] },
      { group: 'hound', count: 1, supports: ['Meat Shield II', 'Elemental Army', 'Last Gasp', 'Brutality II', 'Rapid Attacks II'] },
      { group: 'wolf-pack', count: 1, supports: ['Brutality II', 'Rage I', 'Rapid Attacks II', 'Heavy Swing', 'Loyalty'] },
      { group: 'vaal-guard', count: 1, supports: ['Muster', 'Fire Attunement', 'Elemental Armament II', 'Multishot II', 'Heft'] },
    ],
  )
  assert.equal(bigArmy.status, 'feasible', bigArmy.messages.join(' · '))
  const bigTrace = compactTraceLines(bigContext, bigArmy.candidate, 10, 'BIG5')
  assert.ok(bigTrace.length >= 16, 'Large 12-group 5-socket lineup produces a multi-line compact trace')
  const bigShare = `https://summoner-of-exile.vercel.app/${encodeShareUrl({ overrides: bigOverrides, metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: true })}`
  const bigUrl = buildWrongNumberIssueUrl(DEFAULT_ISSUES_URL, {
    shareLink: bigShare,
    gamePatch: research.planning_catalog.source.game_patch,
    browser: 'Mozilla/5.0 Chrome/130 (1607x900)',
    lineup: '#10 (BIG5)',
    trace: bigTrace,
  })
  assert.ok(typeof bigUrl === 'string' && bigUrl.length <= maxIssueUrlLength, `Large 12-group 5-socket URL fits budget (${bigUrl?.length} <= ${maxIssueUrlLength})`)
  const bigParsed = new URL(bigUrl)
  assert.equal(bigParsed.searchParams.get('template'), WRONG_NUMBER_ISSUE_TEMPLATE)
  assert.equal(bigParsed.searchParams.get('share-link'), bigShare)
  assert.equal(bigParsed.searchParams.get('game-patch'), research.planning_catalog.source.game_patch)
  assert.equal(bigParsed.searchParams.get('browser'), 'Mozilla/5.0 Chrome/130 (1607x900)')
  assert.equal(bigParsed.searchParams.get('lineup'), '#10 (BIG5)')

  // Even when a huge share link forces trimming on that 12-group 5-socket trace, URL stays <= 8000 and keeps core fields intact.
  const paddedShare = `${bigShare}&note=${'x'.repeat(3500)}`
  const trimmedBigUrl = buildWrongNumberIssueUrl(DEFAULT_ISSUES_URL, {
    shareLink: paddedShare,
    gamePatch: research.planning_catalog.source.game_patch,
    browser: 'Mozilla/5.0 Chrome/130 (1607x900)',
    lineup: '#10 (BIG5)',
    trace: bigTrace,
  })
  assert.ok(typeof trimmedBigUrl === 'string' && trimmedBigUrl.length <= maxIssueUrlLength, `Trimmed large lineup URL fits budget (${trimmedBigUrl?.length} <= ${maxIssueUrlLength})`)
  const trimmedParsed = new URL(trimmedBigUrl)
  assert.equal(trimmedParsed.searchParams.get('share-link'), paddedShare)
  assert.equal(trimmedParsed.searchParams.get('game-patch'), research.planning_catalog.source.game_patch)
  assert.equal(trimmedParsed.searchParams.get('browser'), 'Mozilla/5.0 Chrome/130 (1607x900)')
  assert.equal(trimmedParsed.searchParams.get('lineup'), '#10 (BIG5)')
  assert.ok(trimmedParsed.searchParams.get('calculation-trace')?.endsWith(traceTrimmedNote), 'Trimmed trace appends traceTrimmedNote')

  // When a valid setup carries a huge custom reservation source name so the share link alone exceeds 8,000 chars,
  // buildWrongNumberIssueUrl falls back to shareLinkTrimmedNote and stays strictly within maxIssueUrlLength.
  const hugeCustomResOverrides = {
    spirit: 200,
    reservation_efficiency: {
      custom: [
        { source: `Custom reservation ${'A'.repeat(8150)}`, scope: 'minion_skills', efficiency_percent: 10 },
      ],
    },
  }
  const hugeShare = `https://summoner-of-exile.vercel.app/${encodeShareUrl({ overrides: hugeCustomResOverrides, metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false })}`
  assert.ok(hugeShare.length > maxIssueUrlLength, 'Encoded share link alone exceeds 8,000 chars')
  const fallbackUrl = buildWrongNumberIssueUrl(DEFAULT_ISSUES_URL, {
    shareLink: hugeShare,
    gamePatch: research.planning_catalog.source.game_patch,
    browser: 'Mozilla/5.0 Chrome/130 (1607x900)',
    lineup: '#10 (BIG5)',
    trace: bigTrace,
  })
  assert.ok(typeof fallbackUrl === 'string' && fallbackUrl.length <= maxIssueUrlLength, `Oversized share-link fallback stays within budget (${fallbackUrl?.length} <= ${maxIssueUrlLength})`)
  const fallbackParsed = new URL(fallbackUrl)
  assert.equal(fallbackParsed.searchParams.get('template'), WRONG_NUMBER_ISSUE_TEMPLATE)
  assert.equal(fallbackParsed.searchParams.get('share-link'), shareLinkTrimmedNote)
  assert.equal(fallbackParsed.searchParams.get('game-patch'), research.planning_catalog.source.game_patch)
  assert.equal(fallbackParsed.searchParams.get('lineup'), '#10 (BIG5)')
  assert.ok(Boolean(fallbackParsed.searchParams.get('calculation-trace')), 'Fallback URL still carries the compact trace within budget')

  // When both share-link AND trace exceed the budget, the trace uses traceTrimmedWithoutShareNote (no conflicting instruction).
  const hugeTrace = Array.from({ length: 40 }, () => bigTrace).flat()
  const bothTrimmedUrl = buildWrongNumberIssueUrl(DEFAULT_ISSUES_URL, {
    shareLink: hugeShare,
    gamePatch: research.planning_catalog.source.game_patch,
    browser: 'Mozilla/5.0 Chrome/130 (1607x900)',
    lineup: '#10 (BIG5)',
    trace: hugeTrace,
  })
  assert.ok(typeof bothTrimmedUrl === 'string' && bothTrimmedUrl.length <= maxIssueUrlLength, `Both-trimmed URL fits budget (${bothTrimmedUrl?.length} <= ${maxIssueUrlLength})`)
  const bothTrimmedParsed = new URL(bothTrimmedUrl)
  assert.equal(bothTrimmedParsed.searchParams.get('share-link'), shareLinkTrimmedNote)
  assert.ok(bothTrimmedParsed.searchParams.get('calculation-trace')?.endsWith(traceTrimmedWithoutShareNote), 'Both-trimmed URL uses non-conflicting traceTrimmedWithoutShareNote')

  // An oversized base URL that cannot even fit the minimal template URL within maxIssueUrlLength returns null.
  const oversizedBase = `https://github.com/example/${'r'.repeat(maxIssueUrlLength)}/issues/new`
  assert.equal(buildWrongNumberIssueUrl(oversizedBase, { shareLink: 'https://summoner-of-exile.vercel.app/', gamePatch: '1.0.0', browser: 'Test' }), null)
})

test('issue links default to REPO_URL/issues/new on sidebar and every lineup card, hide for issuesUrl=null or unsafe URLs, and update live', async t => {
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originalInnerWidth = Object.getOwnPropertyDescriptor(globalThis, 'innerWidth')
  const originalInnerHeight = Object.getOwnPropertyDescriptor(globalThis, 'innerHeight')
  const restoreProp = (key, descriptor) => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
  t.after(() => {
    restoreProp('location', originalLocation)
    restoreProp('navigator', originalNavigator)
    restoreProp('innerWidth', originalInnerWidth)
    restoreProp('innerHeight', originalInnerHeight)
  })
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { origin: 'https://summoner-of-exile.vercel.app', pathname: '/', search: '', hash: '' },
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { userAgent: 'MockChrome/130' },
  })
  Object.defineProperty(globalThis, 'innerWidth', { configurable: true, value: 1607 })
  Object.defineProperty(globalThis, 'innerHeight', { configurable: true, value: 900 })

  const sampleResult = compareMinionOptions(defaultPublicJournal, research, { overrides: { spirit: 120 } })
  const workers = []
  class CapturingWorker {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() {}
  }
  const descendants = root => root ? [root, ...(root.children ?? []).flatMap(descendants)] : []

  // Default public mode (issuesUrl unset): falls back to DEFAULT_ISSUES_URL (REPO_URL/issues/new) on sidebar AND every lineup card.
  const defaultView = await clientView(t, CapturingWorker, 'default')
  workers.at(-1).onmessage({ data: { result: sampleResult } })
  assertAbsent(defaultView.nodes().find(n => n.type === 'a' && n.props?.class === 'issue-report-link'), 'Step 3 toolbar omits duplicate issue link')
  const defaultSidebarLink = defaultView.nodes().find(n => n.type === 'a' && n.props?.class === 'setup-sidebar-issue-link')
  assert.ok(Boolean(defaultSidebarLink), 'Sidebar issue link renders by default using REPO_URL/issues/new')
  const defaultSidebarParsed = new URL(defaultSidebarLink.props.href)
  assert.equal(defaultSidebarParsed.origin + defaultSidebarParsed.pathname, DEFAULT_ISSUES_URL)
  assert.equal(defaultSidebarParsed.searchParams.get('template'), 'wrong-number.yml')

  const defaultCards = defaultView.nodes().filter(n => n.type === 'article' && n.props?.class === 'army-card generated-card')
  assert.equal(defaultCards.length, sampleResult.rows.length, 'Every ranked lineup card renders')
  const defaultCardLinks = defaultView.nodes().filter(n => n.type === 'a' && n.props?.class === 'card-issue-link')
  assert.equal(defaultCardLinks.length, sampleResult.rows.length, 'Every ranked lineup card shows a Report a problem link without opening theorycrafter details')
  defaultCardLinks.forEach((link, idx) => {
    assert.equal(text(link), 'Report a problem')
    assert.equal(link.props.target, '_blank')
    assert.equal(link.props.rel, 'noopener noreferrer')
    assert.match(link.props['aria-label'], new RegExp(`#${idx + 1}.*GitHub.*free GitHub account`, 'i'))
    assert.ok(link.props.href.length <= maxIssueUrlLength, `Card #${idx + 1} issue URL fits budget`)
    const parsed = new URL(link.props.href)
    assert.equal(parsed.origin + parsed.pathname, DEFAULT_ISSUES_URL)
    assert.equal(parsed.searchParams.get('template'), 'wrong-number.yml')
    assert.equal(parsed.searchParams.get('share-link'), 'https://summoner-of-exile.vercel.app/')
    assert.equal(parsed.searchParams.get('game-patch'), research.planning_catalog.source.game_patch)
    assert.equal(parsed.searchParams.get('browser'), 'MockChrome/130 (1607x900)')
    assert.match(parsed.searchParams.get('lineup'), new RegExp(`^#${idx + 1} \\(`))
    assert.match(parsed.searchParams.get('calculation-trace'), new RegExp(`^Lineup #${idx + 1} \\(`))
  })
  const defaultPageText = text(defaultView.nodes()[0])
  assert.equal(defaultPageText.includes('@'), false, 'Default page contains no email address')
  assert.equal(defaultPageText.includes('github.com'), false, 'Visible page text does not print repository URL or account name')
  defaultView.dispose()

  // Explicit issuesUrl={null}: hides sidebar and per-card issue links cleanly.
  const nullView = await clientView(t, CapturingWorker, 'default', { issuesUrl: null })
  workers.at(-1).onmessage({ data: { result: sampleResult } })
  assertAbsent(nullView.nodes().find(n => n.type === 'a' && n.props?.class === 'issue-report-link'), 'Step 3 omits issue link when issuesUrl is null')
  assertAbsent(nullView.nodes().find(n => n.type === 'a' && n.props?.class === 'setup-sidebar-issue-link'), 'Sidebar hides issue link when issuesUrl is null')
  assert.equal(nullView.nodes().filter(n => n.type === 'a' && n.props?.class === 'card-issue-link').length, 0, 'Cards hide Report a problem link when issuesUrl is null')
  nullView.dispose()

  // Non-https / unsafe issuesUrl is rejected safely on both sidebar and lineup cards.
  for (const unsafeUrl of ['javascript:alert(1)', 'http://github.com/example/summoner-of-exile/issues/new', 'https://evil.example/a/b/issues/new']) {
    const unsafeView = await clientView(t, CapturingWorker, 'default', { issuesUrl: unsafeUrl })
    workers.at(-1).onmessage({ data: { result: sampleResult } })
    assertAbsent(unsafeView.nodes().find(n => n.type === 'a' && n.props?.class === 'issue-report-link'), `Step 3 omits issue link for unsafe issuesUrl: ${unsafeUrl}`)
    assertAbsent(unsafeView.nodes().find(n => n.type === 'a' && n.props?.class === 'setup-sidebar-issue-link'), `Sidebar rejects unsafe issuesUrl: ${unsafeUrl}`)
    assert.equal(unsafeView.nodes().filter(n => n.type === 'a' && n.props?.class === 'card-issue-link').length, 0, `Cards reject unsafe issuesUrl: ${unsafeUrl}`)
    unsafeView.dispose()
  }

  // Valid custom GitHub issuesUrl override: rendered on sidebar and lineup cards with live prefilled params.
  const configuredUrl = 'https://github.com/example/summoner-of-exile/issues/new'
  const view = await clientView(t, CapturingWorker, 'default', { issuesUrl: configuredUrl })
  workers.at(-1).onmessage({ data: { result: sampleResult } })
  const step3Section = view.nodes().find(n => n.type === 'section' && n.props?.class === 'planner-step planner-results')
  const sidebarSection = view.nodes().find(n => n.type === 'aside' && n.props?.class === 'setup-sidebar')
  const step3Link = () => descendants(step3Section).find(n => n.type === 'a' && n.props?.class === 'issue-report-link')
  const sidebarLink = () => descendants(sidebarSection).find(n => n.type === 'a' && n.props?.class === 'setup-sidebar-issue-link')
  const firstCardLink = () => view.nodes().find(n => n.type === 'a' && n.props?.class === 'card-issue-link')

  assertAbsent(step3Link(), 'Step 3 toolbar omits duplicate Number looks wrong link')
  assert.equal(text(sidebarLink()), 'Number looks wrong')
  assert.equal(view.nodes().filter(n => n.type === 'a' && text(n) === 'Number looks wrong').length, 1, 'Exactly one Number looks wrong link renders on the page')
  assert.equal(text(view.nodes()[0]).split('Number looks wrong').length - 1, 1, 'Number looks wrong text appears once on the page')
  assert.equal(sidebarLink().props.target, '_blank')
  assert.equal(sidebarLink().props.rel, 'noopener noreferrer')
  assert.equal(text(view.nodes()[0]).includes('@'), false, 'Visible page text contains no email address')
  assert.equal(text(view.nodes()[0]).includes('github.com'), false, 'Visible page text does not print repository URL or account name')

  const initialHref = sidebarLink().props.href
  const initialParsed = new URL(initialHref)
  assert.equal(initialParsed.origin + initialParsed.pathname, configuredUrl)
  assert.equal(initialParsed.searchParams.get('template'), 'wrong-number.yml')
  assert.equal(initialParsed.searchParams.get('share-link'), 'https://summoner-of-exile.vercel.app/')
  assert.equal(initialParsed.searchParams.get('game-patch'), research.planning_catalog.source.game_patch)
  assert.equal(initialParsed.searchParams.get('browser'), 'MockChrome/130 (1607x900)')
  assert.equal(new URL(firstCardLink().props.href).origin + new URL(firstCardLink().props.href).pathname, configuredUrl)

  // Updating applied inputs (Spirit=150 via Compare + toggling support variants) dynamically updates both sidebar and card links.
  const spiritControl = view.control('spirit')
  spiritControl.props.onInput(inputEvent('150'))
  const form = view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning')
  form.props.onSubmit({ preventDefault() {}, submitter: null })
  view.control('support-variants').props.onChange({ currentTarget: { checked: true } })
  workers.at(-1).onmessage({ data: { result: sampleResult } })

  const updatedHref = sidebarLink().props.href
  const updatedParsed = new URL(updatedHref)
  assert.equal(updatedParsed.searchParams.get('template'), 'wrong-number.yml')
  assert.equal(updatedParsed.searchParams.get('share-link'), 'https://summoner-of-exile.vercel.app/?v=4&spirit=150&variants=1')
  assert.equal(updatedParsed.searchParams.get('game-patch'), research.planning_catalog.source.game_patch)
  assert.equal(updatedParsed.searchParams.get('browser'), 'MockChrome/130 (1607x900)')

  const updatedCardParsed = new URL(firstCardLink().props.href)
  assert.equal(updatedCardParsed.searchParams.get('template'), 'wrong-number.yml')
  assert.equal(updatedCardParsed.searchParams.get('share-link'), 'https://summoner-of-exile.vercel.app/?v=4&spirit=150&variants=1')
  assert.match(updatedCardParsed.searchParams.get('lineup'), /^#1 \(/)
  assert.match(updatedCardParsed.searchParams.get('calculation-trace'), /^Lineup #1 \(/)

  // Held-worker Compare transition: while the previous cards remain visible during Compare feedback,
  // their Report a problem link must keep the share link of the displayed result instead of the pending setup.
  const holdView = await clientView(t, CapturingWorker, 'default', { issuesUrl: configuredUrl, compareFeedbackMinMs: 250 })
  workers.at(-1).onmessage({ data: { result: sampleResult } })
  const holdCardLink = () => holdView.nodes().find(n => n.type === 'a' && n.props?.class === 'card-issue-link')
  assert.equal(new URL(holdCardLink().props.href).searchParams.get('share-link'), 'https://summoner-of-exile.vercel.app/')

  const copiedLinks = []
  const replacedUrls = []
  const prevClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')
  const prevHistory = Object.getOwnPropertyDescriptor(globalThis, 'history')
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async text => { copiedLinks.push(text) } },
  })
  Object.defineProperty(globalThis, 'history', {
    configurable: true,
    value: {
      replaceState: (_state, _title, next) => {
        const parsedNext = new URL(String(next), globalThis.location.origin)
        globalThis.location.pathname = parsedNext.pathname
        globalThis.location.search = parsedNext.search
        globalThis.location.hash = parsedNext.hash
        replacedUrls.push(parsedNext.pathname + parsedNext.search + parsedNext.hash)
      },
    },
  })
  try {
    holdView.control('spirit').props.onInput(inputEvent('240'))
    const holdForm = holdView.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning')
    holdForm.props.onSubmit({ preventDefault() {}, submitter: null })
    assert.equal(globalThis.location.search, '?v=4&spirit=240', 'Applying Compare updates the browser address bar to the new applied setup')
    // Previous cards stay visible while worker is pending and compareFeedbackMinMs has not elapsed.
    assert.ok(Boolean(holdCardLink()), 'Previous cards remain visible during held Compare transition')
    assert.equal(
      new URL(holdCardLink().props.href).searchParams.get('share-link'),
      'https://summoner-of-exile.vercel.app/',
      'Card report link stays pinned to the displayed result setup until the new search result commits',
    )
    // Copy share link copies the displayed lineup's setup while Compare is still pending,
    // without rewinding the browser address bar away from ?v=4&spirit=240.
    const replaceCountBeforeCopy = replacedUrls.length
    const copyShareBtn = holdView.nodes().find(n => n.type === 'button' && text(n) === 'Copy share link')
    assert.ok(Boolean(copyShareBtn), 'Copy share link button exists')
    await copyShareBtn.props.onClick()
    assert.equal(copiedLinks.at(-1), 'https://summoner-of-exile.vercel.app/?v=4', 'Copy share link carries explicit ?v=4 for the displayed default lineup during held Compare')
    assert.equal(replacedUrls.length, replaceCountBeforeCopy, 'Copy share link during held Compare does not call replaceState')
    assert.equal(globalThis.location.search, '?v=4&spirit=240', 'Address bar stays on ?v=4&spirit=240 after Copy share link during held Compare')

    const nextResult = compareMinionOptions(defaultPublicJournal, research, { overrides: { spirit: 240 } })
    workers.at(-1).onmessage({ data: { result: nextResult } })
    // Still held until compareFeedbackMinMs elapses: card report link still matches the still-displayed previous result.
    assert.equal(
      new URL(holdCardLink().props.href).searchParams.get('share-link'),
      'https://summoner-of-exile.vercel.app/',
      'Card report link remains on previous result while new result is held for compareFeedbackMinMs',
    )
    await new Promise(resolve => setTimeout(resolve, 300))
    assert.equal(
      new URL(holdCardLink().props.href).searchParams.get('share-link'),
      'https://summoner-of-exile.vercel.app/?v=4&spirit=240',
      'Card report link updates to the new setup once the new result is revealed',
    )
    assert.equal(globalThis.location.search, '?v=4&spirit=240', 'Address bar remains synced to ?v=4&spirit=240 after held Compare completes')
  } finally {
    if (prevClipboard) Object.defineProperty(globalThis.navigator, 'clipboard', prevClipboard)
    else delete globalThis.navigator.clipboard
    if (prevHistory) Object.defineProperty(globalThis, 'history', prevHistory)
    else delete globalThis.history
  }
  holdView.dispose()
})

test('static guard: no strict assert in web/test-*.mjs receives a mock renderer DOM node', () => {
  const webDir = new URL('.', import.meta.url)
  const strictMethods = new Set(['equal', 'notEqual', 'strictEqual', 'notStrictEqual', 'deepEqual', 'deepStrictEqual'])
  const unwrap = expr => ts.isParenthesizedExpression(expr) ? unwrap(expr.expression) : expr
  const isNodeCall = (expr, nodeHelpers) => {
    const e = unwrap(expr)
    if (!ts.isCallExpression(e)) return false
    const callee = unwrap(e.expression)
    if (ts.isPropertyAccessExpression(callee)) {
      const prop = callee.name.text
      if (prop === 'control') return true
      if (prop === 'find') {
        const recv = unwrap(callee.expression)
        if (ts.isCallExpression(recv)) {
          const rCallee = unwrap(recv.expression)
          if (ts.isPropertyAccessExpression(rCallee) && rCallee.name.text === 'nodes') return true
          if (ts.isIdentifier(rCallee) && rCallee.text === 'descendants') return true
        }
        if (ts.isPropertyAccessExpression(recv) && recv.name.text === 'children') return true
      }
      return false
    }
    return ts.isIdentifier(callee) && nodeHelpers.has(callee.text)
  }
  const isDomNodeExpr = (expr, nodeHelpers, nodeVars) => {
    const e = unwrap(expr)
    if (isNodeCall(e, nodeHelpers)) return true
    if (ts.isPropertyAccessExpression(e) && e.name.text === 'parent') return true
    if (ts.isIdentifier(e) && nodeVars.has(e.text)) return true
    return false
  }
  const violations = []
  for (const name of readdirSync(webDir).filter(f => /^test-.*\.mjs$/.test(f)).sort()) {
    const content = readFileSync(new URL(name, webDir), 'utf8')
    const sourceFile = ts.createSourceFile(name, content, ts.ScriptTarget.Latest, true)
    const walk = (n, outerHelpers, outerVars) => {
      const createsScope = ts.isSourceFile(n) || ts.isBlock(n) || ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n)
      const helpers = createsScope ? new Set(outerHelpers) : outerHelpers
      const vars = createsScope ? new Set(outerVars) : outerVars
      if (createsScope && 'statements' in n && Array.isArray(n.statements)) {
        // Collect declarations inside this lexical block (two passes for helpers calling sibling helpers).
        const declare = () => {
          for (const stmt of n.statements) {
            if (!ts.isVariableStatement(stmt)) continue
            for (const decl of stmt.declarationList.declarations) {
              if (!ts.isIdentifier(decl.name) || !decl.initializer) continue
              const id = decl.name.text
              const init = unwrap(decl.initializer)
              if (ts.isArrowFunction(init) && !ts.isBlock(init.body) && isDomNodeExpr(init.body, helpers, vars)) {
                helpers.add(id)
                vars.delete(id)
              } else if (isDomNodeExpr(init, helpers, vars)) {
                vars.add(id)
                helpers.delete(id)
              } else {
                helpers.delete(id)
                vars.delete(id)
              }
            }
          }
        }
        declare()
        declare()
      }
      if (ts.isCallExpression(n)) {
        const callee = unwrap(n.expression)
        if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'assert' && strictMethods.has(callee.name.text)) {
          for (const arg of n.arguments.slice(0, 2)) {
            if (isDomNodeExpr(arg, helpers, vars)) {
              const { line } = sourceFile.getLineAndCharacterOfPosition(n.getStart(sourceFile))
              violations.push(`${name}:${line + 1}: ${n.getText(sourceFile)}`)
            }
          }
        }
      }
      ts.forEachChild(n, child => walk(child, helpers, vars))
    }
    walk(sourceFile, new Set(), new Set())
  }
  assert.deepEqual(violations, [], `Strict assert received mock DOM node(s) — use assertAbsent/assertSameNode or assert on primitives:\n${violations.join('\n')}`)
})

test('calculation trace renders collapsed in every lineup and its body links a trimmed per-lineup issue', async t => {
  const view = await views(t)
  const result = compareMinionOptions(journal, research, { overrides: { spirit: 200 } })
  const html = render(() => view.GeneratedResults({ result }))
  assert.equal((html.match(/class="calculation-trace"/g) ?? []).length, result.rows.length, 'One collapsed trace per lineup')
  assert.doesNotMatch(html, /class="trace-body"/, 'Closed traces render no body')
  const trace = await view.server.ssrLoadModule('/src/CalculationTrace.tsx')
  const issueUrl = (lineup, lines) => buildWrongNumberIssueUrl('https://github.com/example/path-of-summoner/issues/new', { shareLink: 'https://pathofsummoner.example/?v=1', gamePatch: '1.0.0', browser: 'Test', lineup, trace: lines })
  const body = render(() => trace.TraceBody({ context: result, candidate: result.rows[1].candidate, rank: 2, code: 'ABC', issueUrl }))
  assert.match(body, /Base hit at gem level \d+/)
  assert.match(body, /Sources and assumptions/)
  assert.match(body, /data-kind="assumption"/)
  assert.doesNotMatch(body.replace(/&[a-z]+;|&#\d+;/g, ''), /;/)
  const href = body.match(/class="trace-issue-link" href="([^"]+)"/)?.[1]?.replaceAll('&amp;', '&')
  assert.ok(href, 'Report link renders when issues are configured')
  const params = new URL(href).searchParams
  assert.equal(params.get('lineup'), '#2 (ABC)')
  assert.match(params.get('calculation-trace'), /^Lineup #2 \(ABC\)/)
  assert.doesNotMatch(render(() => trace.TraceBody({ context: result, candidate: result.rows[1].candidate, rank: 2, code: 'ABC' })), /trace-issue-link/, 'No report link without a configured issues URL')
})

test('fresh Early campaign Copy PoB and Import PoB preserve effective levels without the stage bonus', async t => {
  browserStorage(t)
  const { copied } = browserAddress(t)
  const workers = []
  const WorkerClass = class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() {}
  }
  const view = await clientView(t, WorkerClass)
  assert.equal(valueOf(view.control('gem-level-bonus')), 1)
  const worker = workers.at(-1)
  const { journal, research, options, requestId } = worker.request
  const result = compareMinionOptions(journal, research, options)
  const top = result.rows[0].candidate
  const untouched = ['frost-mage', 'arsonist', 'sniper'].find(id => !top.allocations.some(allocation => allocation.group === id))
  assert.ok(untouched, 'The exported lineup leaves at least one ordinary minion untouched')
  worker.onmessage({ data: { result, requestId } })
  await view.control('copy-pob-code').props.onClick()
  assert.equal(copied.length, 1)
  view.control('pob-import-code').props.onInput({ currentTarget: { value: copied[0] } })
  await view.control('import-pob-code').props.onClick()

  assert.equal(valueOf(view.control('effective-level')), 8)
  assert.equal(valueOf(view.control('gem-level-bonus')), 0)
  assert.equal(valueOf(view.control('spirit')), 220)
  const report = view.nodes().find(node => node.props?.class === 'pob-import-report')
  assert.match(text(report), /Common gem level: 8/)
  assert.doesNotMatch(text(report), /Kept your existing .* gem level bonus/)
  const { groups } = prepareMinionComparison(journal, research, workers.at(-1).request.options).snapshot
  for (const id of [untouched, ...top.allocations.map(allocation => allocation.group)]) {
    assert.equal(groups.find(group => group.id === id).inputs.effectiveLevel.value, 8, `${id} remains at effective level 8`)
  }
})

test('PoB2 import prefills inputs, reports ignored items, loads sandbox, and Copy PoB exports a round-trippable code', async t => {
  browserStorage(t)
  browserAddress(t)
  const copied = []
  const originalClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async value => { copied.push(value) } },
  })
  t.after(() => {
    if (originalClipboard) Object.defineProperty(globalThis.navigator, 'clipboard', originalClipboard)
    else delete globalThis.navigator.clipboard
  })

  const workers = []
  const WorkerClass = class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() {}
  }
  const view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  const node = predicate => view.nodes().find(predicate)
  const pobInput = () => view.control('pob-import-code')
  const importButton = () => view.control('import-pob-code')
  assert.equal(pobInput().props.form, 'pob-import-form')
  assert.equal(importButton().props.disabled, true)

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build targetVersion="0_1" level="42" className="Witch" ascendClassName="Infernalist">
		<PlayerStat stat="Spirit" value="120"/>
	</Build>
	<Tree activeSpec="1">
		<Spec treeVersion="1_0" classId="0" ascendClassId="1" nodes="33240,52971"/>
	</Tree>
	<Skills activeSkillSet="1">
		<SkillSet id="1">
			<Skill enabled="true" label="Frost Mages">
				<Gem nameSpec="Skeletal Frost Mage" skillId="SummonSkeletalFrostMagesPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalFrostMage" variantId="SkeletalFrostMage" level="8" quality="12" enabled="true" count="2"/>
				<Gem nameSpec="Cold Attunement" skillId="SupportAddedColdDamagePlayer" gemId="Metadata/Items/Gems/SupportGemColdInfusion" variantId="AddedColdDamageSupport" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Rapid Casting I" skillId="SupportRapidCastingPlayer" gemId="Metadata/Items/Gems/SupportGemArcaneTempo" variantId="RapidCastingSupport" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Pinpoint Critical" skillId="SupportPinpointCriticalPlayer" gemId="Metadata/Items/Gems/SupportGemPinpointCritical" variantId="PinpointCriticalSupport" level="1" quality="0" enabled="true" count="1"/>
			</Skill>
			<Skill enabled="true">
				<Gem nameSpec="Spectre: Powered Zealot" skillId="SummonSpectrePlayer" skillMinion="Metadata/Monsters/VaalMonsters/Zealots/VaalZealotSpearLightning" level="19" quality="20" count="2"/>
			</Skill>
			<Skill enabled="true">
				<Gem nameSpec="Spectre: Forgotten Stag" skillId="SummonSpectrePlayer" skillMinion="Metadata/Monsters/FallenGods/FallenStag" level="19" quality="20" count="2"/>
			</Skill>
			<Skill enabled="true" label="Curse">
				<Gem nameSpec="Despair" skillId="DespairPlayer" level="8" quality="0" enabled="true" count="1"/>
			</Skill>
		</SkillSet>
	</Skills>
</PathOfBuilding2>`
  const fixtureCode = await encodeXmlToPobCode(xml)

  // Set non-PoB inputs before importing, hide default Lv 1, and seed a skill inventory count
  // to verify PoB import restores hidden defaults while preserving configured counts.
  view.control('bones-of-ullr-efficiency').props.onInput(inputEvent('25'))
  selectSceptreOption(view, 'other')
  view.control('gem-level-bonus').props.onInput(inputEvent('2'))
  view.control('skill-level-1-remove').props.onClick()
  view.control('skill-level-3').props.onInput(inputEvent('2'))
  assert.deepEqual(view.nodes().filter(n => n.props?.['data-skill-level'] !== undefined).map(n => n.props['data-skill-level']), [2, 3, 4, 5])

  pobInput().props.onInput({ currentTarget: { value: fixtureCode } })
  assert.equal(importButton().props.disabled, false)
  await importButton().props.onClick()

  // Inputs prefilled from PoB2 while non-PoB inputs are preserved and hidden default Lv 1 is restored.
  assert.equal(valueOf(view.control('spirit')), 120)
  assert.equal(valueOf(view.control('effective-level')), 8)
  assert.equal(valueOf(view.control('quality')), 12)
  assert.equal(valueOf(view.control('support-sockets')), '3')
  assert.equal(view.control('reservation-passive-33240').props.checked, true)
  assert.equal(valueOf(view.control('bones-of-ullr-efficiency')), 25)
  assert.equal(sceptreRadio(view, 'other').props.checked, true)
  assert.equal(workers.at(-1).request.options.overrides.free_warriors_from_sceptre, 0)
  assert.equal(valueOf(view.control('gem-level-bonus')), 2)
  assert.deepEqual(
    view.nodes().filter(n => n.props?.['data-skill-level'] !== undefined).map(n => n.props['data-skill-level']).sort((a, b) => a - b),
    [1, 2, 3, 4, 5],
    'PoB import restores hidden default Lv 1 row',
  )
  assert.equal(valueOf(view.control('skill-level-3')), 2, 'PoB import preserves configured skill inventory count')
  assert.deepEqual(workers.at(-1).request.options.overrides.skill_gems_by_level, { 3: 2 })

  // Import report shows applied summary, Count note and ignored items clearly.
  const reportText = text(node(n => n.props?.class === 'pob-import-report'))
  assert.match(reportText, /Imported from PoB2 · Witch \(Infernalist\), level 42/)
  assert.match(reportText, /Total Spirit: 120/)
  assert.match(reportText, /PoB's Count field/)
  assert.match(reportText, /Ignored from this PoB/)
  assert.match(reportText, /Pinpoint Critical/)
  assert.match(reportText, /The Soul Meridian/)
  assert.match(reportText, /Despair/)
  for (const [id, name] of [['powered-zealot', 'Powered Zealot'], ['forgotten-stag', 'Forgotten Stag']]) {
    const notice = `${name} was omitted from this import because it is currently hidden in the calculator.`
    assert.equal(reportText.split(notice).length, 2)
    assert.equal(workers.at(-1).request.options.overrides.groups?.[id], undefined)
  }
  assert.doesNotMatch(reportText, /;|Unmodeled Spectres/)
  assert.equal(node(n => n.props?.class === 'pob-import-report').props.role, 'status')

  // Complete the worker search with a fast subset result so GeneratedResults + sandbox + Copy PoB render.
  const worker = workers.at(-1)
  const subsetGroups = Object.fromEntries(research.planning_catalog.skills.map(s => [
    s.id,
    { ...(worker.request.options.overrides.groups?.[s.id] ?? {}), summoned: s.id === 'frost-mage' || s.id === 'warrior' },
  ]))
  const fastResult = compareMinionOptions(worker.request.journal, worker.request.research, {
    ...worker.request.options,
    overrides: { ...worker.request.options.overrides, groups: subsetGroups },
  })
  worker.onmessage({ data: { result: fastResult, requestId: worker.request.requestId } })

  // Sandbox automatically opened with imported Frost Mages.
  const sandboxDetails = node(n => n.type === 'details' && n.props?.class?.includes('custom-army-sandbox'))
  assert.equal(sandboxDetails.props.open, true)
  assert.equal(valueOf(view.control('sandbox-group-0')), 'frost-mage')
  assert.equal(view.control('sandbox-count-0').props.value, 2)

  // Click Copy PoB on the #1 ranked card and verify round-trip back through importPobCode.
  const copyPobButton = view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-pob-code')
  assert.ok(Boolean(copyPobButton), 'Expected Copy PoB button on ranked lineup card')
  await copyPobButton.props.onClick()
  assert.equal(copied.length, 1)
  const roundTrip = await importPobCode(copied[0], research)
  assert.equal(roundTrip.ok, true)
  assert.equal(roundTrip.spirit, 120)
  assert.equal(roundTrip.commonQuality, 12)
  assert.ok(roundTrip.sandboxRows.length > 0)

  // Click Copy PoB in the sandbox too.
  await view.control('sandbox-copy-pob').props.onClick()
  assert.equal(copied.length, 2)
  const sandboxRoundTrip = await importPobCode(copied[1], research)
  assert.equal(sandboxRoundTrip.ok, true)
  assert.deepEqual(sandboxRoundTrip.sandboxRows, [{ group: 'frost-mage', count: 2, supports: ['Cold Attunement', 'Rapid Casting I'] }])
})

test('pos-r5um: require_full_supports defaults OFF, warns when limit < sockets, never ranks empty armies, and one-click button fixes impossible full sets', async t => {
  const { items } = browserStorage(t)
  const requests = [], workers = []
  const WorkerClass = class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request; requests.push(request) }
    terminate() {}
  }
  const view = await clientView(t, WorkerClass, 'default', { compareFeedbackMinMs: 0 })
  const submit = (save = false) => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const respond = () => {
    const worker = workers.at(-1)
    const result = compareMinionOptions(worker.request.journal, worker.request.research, worker.request.options)
    worker.onmessage({ data: { result, requestId: worker.request.requestId } })
    return result
  }

  // Fresh setup defaults Require full support sets OFF.
  assert.equal(view.control('require-full-supports').props.checked, false)
  assert.equal(view.nodes().some(n => n.props?.class === 'support-limit-warning'), false)

  // Repro setup: Spirit 100, 0 free Warriors, gem level 1 + bonus 1, 2 sockets, support limit 1, Require full support sets ON.
  view.control('spirit').props.onInput(inputEvent('100'))
  selectSceptreOption(view, 'other')
  view.control('effective-level').props.onInput(inputEvent('1'))
  view.control('gem-level-bonus').props.onInput(inputEvent('1'))
  view.control('support-sockets').props.onChange({ currentTarget: { value: '2' } })
  view.control('max-support-gems').props.onInput(inputEvent('1'))
  // Partial mode with limit 1 < 2 sockets shows no warning.
  assert.equal(view.nodes().some(n => n.props?.class === 'support-limit-warning'), false)
  view.control('require-full-supports').props.onChange({ currentTarget: { checked: true } })
  // Turning ON Require full support sets warns once in Step 2 next to Support gem limit without silently unchecking it.
  assert.equal(view.control('require-full-supports').props.checked, true)
  const warnings = view.nodes().filter(n => n.props?.class === 'support-limit-warning')
  assert.equal(warnings.length, 1, 'Warns once in Step 2 next to Support gem limit')
  assert.equal(warnings[0].props?.role, 'status', 'The Step 2 warning carries role=status')
  assert.match(text(warnings[0]), /Full support sets need 2 support gems per minion, but your support gem limit is 1\./)
  assert.doesNotMatch(text(warnings[0]), /;/)

  submit(false)
  const impossible = respond()
  assert.equal(impossible.rows.length, 0, 'Impossible full support sets never rank an empty #1 lineup')
  assert.equal(view.nodes().some(n => n.props?.class?.includes('army-card')), false, 'No ranked cards render for impossible full sets')
  assert.match(text(view.nodes().find(n => n.props?.class === 'generated-status')), /^No feasible lineups for these inputs$/)
  const fixRow = view.nodes().find(n => n.props?.class === 'generated-limit no-lineup-fix')
  assert.ok(fixRow, 'Shows explanation with one-click fix button')
  assert.match(text(fixRow), /Full support sets need 2 support gems per minion, but your support gem limit is 1\./)
  assert.doesNotMatch(text(fixRow), /;/)
  const fixButton = view.control('disable-full-supports')
  assert.ok(fixButton, 'One-click fix button exists')
  assert.equal(text(fixButton), 'Turn off Require full support sets')

  // Clicking the one-click button turns off Require full support sets, clears the warning, and immediately ranks real lineups.
  const requestsBeforeFix = requests.length
  fixButton.props.onClick()
  assert.equal(view.control('require-full-supports').props.checked, false)
  assert.equal(view.nodes().some(n => n.props?.class === 'support-limit-warning'), false)
  assert.equal(requests.length, requestsBeforeFix + 1)
  assert.equal(requests.at(-1).options.overrides.require_full_supports, false)
  const fixed = respond()
  assert.equal(fixed.rows.length, 6, 'Ranks only the 6 real nonempty lineups with no empty card')
  assert.ok(fixed.rows.every(row => row.candidate.allocations.length > 0))
  assert.deepEqual(fixed.rows[0].candidate.allocations, [{ group: 'sniper', count: 2, supports: ['Minion Mastery'] }])
  assert.deepEqual(fixed.rows[1].candidate.allocations, [{ group: 'warrior', count: 3, supports: ['Minion Mastery'] }])
  assert.equal(view.nodes().filter(n => n.props?.class?.includes('army-card')).length, 6)

  // Explicit saved require_full_supports: true keeps its value across reload, and Reset returns it to OFF.
  view.control('require-full-supports').props.onChange({ currentTarget: { checked: true } })
  submit(true)
  assert.equal(JSON.parse(items.get(savedInputsKey)).require_full_supports, true)
  view.dispose()
  const reloaded = await clientView(t, WorkerClass, 'default', { compareFeedbackMinMs: 0 })
  assert.equal(reloaded.control('require-full-supports').props.checked, true, 'Explicit saved require_full_supports: true survives reload')
  reloaded.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(reloaded.control('require-full-supports').props.checked, false, 'Reset returns Require full support sets to OFF')
  reloaded.dispose()

  // Mixed per-skill sockets and all-disabled pool trust fullSupportsLimitIssue instead of false-warning from global sockets.
  const mixedSaved = {
    spirit: 100,
    effective_level: 7,
    support_sockets: 3,
    max_support_gems: 2,
    require_full_supports: true,
    groups: { warrior: { support_sockets: 2 } },
  }
  items.set(savedInputsKey, JSON.stringify(mixedSaved))
  const mixedView = await clientView(t, WorkerClass, 'default', { compareFeedbackMinMs: 0 })
  assert.equal(mixedView.nodes().some(n => n.props?.class === 'support-limit-warning'), false, 'Mixed per-skill sockets (global 3, Warrior 2, limit 2) must not false-warn when Warriors are legal')
  mixedView.control('max-support-gems').props.onInput(inputEvent('1'))
  const mixedWarnings = mixedView.nodes().filter(n => n.props?.class === 'support-limit-warning')
  assert.equal(mixedWarnings.length, 1)
  assert.match(text(mixedWarnings[0]), /Full support sets need at least 2 support gems per minion, but your support gem limit is 1\./)
  mixedView.control('minion-pool-disable-all').props.onClick()
  assert.equal(mixedView.nodes().some(n => n.props?.class === 'support-limit-warning'), false, 'All-disabled pool suppresses support-limit warning')
  // When draftComparison() is unavailable (blank required Gem level), fallback uses global support_sockets.
  mixedView.control('effective-level').props.onInput(inputEvent(''))
  const fallbackWarnings = mixedView.nodes().filter(n => n.props?.class === 'support-limit-warning')
  assert.equal(fallbackWarnings.length, 1)
  assert.match(text(fallbackWarnings[0]), /Full support sets need 3 support gems per minion, but your support gem limit is 1\./)
  mixedView.dispose()
})

test('Support gems by level UI, lineup usage display, sidebar jump, Clear button and updated FAQ copy', async t => {
  const { items } = browserStorage(t)
  const workers = []
  const requests = []
  const WorkerClass = class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request; requests.push(request) }
    terminate() {}
  }
  const view = await clientView(t, WorkerClass, 'default', { compareFeedbackMinMs: 0 })
  const respond = () => {
    const worker = workers.at(-1)
    const result = compareMinionOptions(worker.request.journal, worker.request.research, worker.request.options)
    worker.onmessage({ data: { result, requestId: worker.request.requestId } })
    return result
  }
  const submit = () => view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning').props.onSubmit({ preventDefault() {} })

  // Blank by default: Support gem limit is enabled, Lv1..Lv5 are blank, sidebar shows Support gem limit stepper.
  assert.equal(view.control('max-support-gems').props.disabled, false)
  for (const level of [1, 2, 3, 4, 5]) {
    assert.equal(valueOf(view.control(`support-level-${level}`)), '')
    assert.equal(view.control(`support-level-${level}-decrease`).props.disabled, true)
  }
  assert.ok(view.control('sidebar-support-limit'))
  assertAbsent(view.control('clear-support-inventory'))

  // Enter Lucca's case via steppers: Lv1 x1 + Lv2 x1.
  view.control('support-level-1-increase').props.onClick()
  view.control('support-level-2-increase').props.onClick()
  assert.equal(valueOf(view.control('support-level-1')), 1)
  assert.equal(valueOf(view.control('support-level-2')), 1)
  assert.equal(view.control('max-support-gems').props.disabled, true, 'Flat Support gem limit disables when by-level inventory is active')
  assert.equal(valueOf(view.control('max-support-gems')), 2, 'Disabled Support gem limit displays the inventory sum')
  assert.ok(view.control('clear-support-inventory'))
  assert.ok(view.control('sidebar-open-support-inventory'), 'Sidebar switches to by-level summary jump button')
  assert.match(text(view.control('sidebar-open-support-inventory')), /Lv1 ×1 · Lv2 ×1/)

  submit()
  assert.deepEqual(requests.at(-1).options.overrides.support_gems_by_level, { 1: 1, 2: 1 })
  const result = respond()
  assert.ok(result.rows.length > 0)

  // Every lineup card renders used vs owned per level.
  const usageNodes = view.nodes().filter(n => n.props?.['data-support-inventory'])
  assert.equal(usageNodes.length, result.rows.length)
  for (const node of usageNodes) {
    assert.match(node.props['data-support-inventory'], /^Lv1 [01]\/1 · Lv2 [01]\/1$/)
    assert.match(text(node), /\/2/)
    assert.match(text(node), /Lv1 [01]\/1 · Lv2 [01]\/1/)
  }

  // Copy text includes used vs owned per level and inventory summary.
  let copied = ''
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value } } } })
  t.after(() => { if (clipboardDescriptor) Object.defineProperty(globalThis, 'navigator', clipboardDescriptor); else delete globalThis.navigator })
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied, /Support gems owned: Lv1 ×1 · Lv2 ×1 \(2 total\)/)
  assert.match(copied, /support gems \(Lv1 [01]\/1 · Lv2 [01]\/1\)/)

  // Clear button returns to blank inventory and re-enables Support gem limit.
  view.control('clear-support-inventory').props.onClick()
  assert.equal(view.control('max-support-gems').props.disabled, false)
  assert.equal(valueOf(view.control('support-level-1')), '')
  assert.equal(valueOf(view.control('support-level-2')), '')
  assert.ok(view.control('sidebar-support-limit'))

  // Stepping the last gem down to 0 keeps an explicit zero inventory, not a blank (unlimited) one.
  view.control('support-level-1-increase').props.onClick()
  view.control('support-level-1-decrease').props.onClick()
  assert.equal(valueOf(view.control('support-level-1')), 0)
  assert.equal(view.control('max-support-gems').props.disabled, true, 'A zero inventory still replaces the flat limit')
  submit()
  assert.deepEqual(requests.at(-1).options.overrides.support_gems_by_level, { 1: 0 })
  respond()
  view.control('clear-support-inventory').props.onClick()
  assert.equal(view.control('max-support-gems').props.disabled, false)

  // FAQ removes the old "not checked yet" caveat and explains Support gems by level in Step 2.
  const faqSource = readFileSync(new URL('./src/FaqSection.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(faqSource, /Support gem levels are not checked yet/)
  assert.match(faqSource, /Support gems by level in Step 2/)

  assert.equal(items.size, 0)
  view.dispose()
})

test('Support gems by level Unlimited toggle, finite typing, usage copy, Clear, localStorage and JSON/YAML round-trip', async t => {
  const { items } = browserStorage(t)
  const workers = []
  const requests = []
  const WorkerClass = class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request; requests.push(request) }
    terminate() {}
  }
  const view = await clientView(t, WorkerClass, 'default', { compareFeedbackMinMs: 0 })
  const respond = () => {
    const worker = workers.at(-1)
    const result = compareMinionOptions(worker.request.journal, worker.request.research, worker.request.options)
    worker.onmessage({ data: { result, requestId: worker.request.requestId } })
    return result
  }
  const submit = (save = false) => view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })

  // All 5 levels start with Unlimited off.
  for (const level of [1, 2, 3, 4, 5]) {
    assert.equal(view.control(`support-level-${level}-unlimited`).props['aria-pressed'], false)
  }

  // Toggle Lv1 Unlimited and Lv2 x1 (Lucca's HC case).
  view.control('support-level-1-unlimited').props.onClick()
  view.control('support-level-2-increase').props.onClick()
  assert.equal(view.control('support-level-1-unlimited').props['aria-pressed'], true)
  assert.equal(view.control('support-level-1-decrease').props.disabled, true)
  assert.equal(view.control('support-level-1-increase').props.disabled, true)
  assert.equal(valueOf(view.control('support-level-1')), '')
  assert.equal(view.control('support-level-1').props.placeholder, '∞')
  assert.equal(valueOf(view.control('support-level-2')), 1)
  assert.equal(view.control('max-support-gems').props.disabled, true)
  assert.equal(valueOf(view.control('max-support-gems')), '', 'Disabled Support gem limit stays empty (placeholder Unlimited) rather than Infinity')
  assert.match(text(view.control('sidebar-open-support-inventory')), /Lv1 unlimited · Lv2 ×1/)

  submit(true)
  assert.deepEqual(requests.at(-1).options.overrides.support_gems_by_level, { 1: 'unlimited', 2: 1 })
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).support_gems_by_level, { 1: 'unlimited', 2: 1 })
  const result = respond()
  assert.ok(result.rows.length > 0)

  // Every lineup card renders "Lv1 unlimited (N used) · Lv2 M/1" without "Infinity" or "of N".
  const usageNodes = view.nodes().filter(n => n.props?.['data-support-inventory'])
  assert.equal(usageNodes.length, result.rows.length)
  for (const node of usageNodes) {
    assert.match(node.props['data-support-inventory'], /^Lv1 unlimited \(\d+ used\) · Lv2 [01]\/1$/)
    assert.match(text(node), /Lv1 unlimited \(\d+ used\) · Lv2 [01]\/1/)
    assert.doesNotMatch(text(node), /Infinity|\/Infinity/)
  }
  const detailNodes = view.nodes().filter(n => n.props?.class === 'support-inventory-detail')
  assert.equal(detailNodes.length, result.rows.length)
  for (const detail of detailNodes) {
    assert.match(text(detail), /Lv1 unlimited \(\d+ used\) · Lv2 [01]\/1 \(\d+ total\)/)
    assert.doesNotMatch(text(detail), /Infinity|of \d+ owned/)
  }

  // Copy text shows Lv1 unlimited and zero Infinity.
  let copied = ''
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value } } } })
  t.after(() => { if (clipboardDescriptor) Object.defineProperty(globalThis, 'navigator', clipboardDescriptor); else delete globalThis.navigator })
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied, /Support gems owned: Lv1 unlimited · Lv2 ×1/)
  assert.match(copied, /support gems \(Lv1 unlimited \(\d+ used\) · Lv2 [01]\/1\)/)
  assert.doesNotMatch(copied, /Infinity|\/Infinity/)

  // Planning JSON and YAML export/re-parse preserve { 1: 'unlimited', 2: 1 }.
  const blobs = []
  t.mock.method(URL, 'createObjectURL', blob => { blobs.push(blob); return 'blob:planning' })
  t.mock.method(URL, 'revokeObjectURL', () => {})
  const previousDocument = globalThis.document
  globalThis.document = { createElement: () => ({ click() {} }) }
  t.after(() => { if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument })
  for (const format of ['json', 'yaml']) {
    await view.control(`export-planning-${format}`).props.onClick()
    const parsed = parse(await blobs.at(-1).text())
    assert.deepEqual(parsed.support_gems_by_level, { 1: 'unlimited', 2: 1 })
    assert.deepEqual(normalizeMinionPlanning(journal, research, parsed).resources.supportGemsByLevel, [Infinity, 1, 0, 0, 0])
  }

  // Fresh clientView restores { 1: 'unlimited', 2: 1 } from localStorage cleanly.
  const restored = await clientView(t, WorkerClass, 'default', { compareFeedbackMinMs: 0 })
  assert.equal(restored.control('support-level-1-unlimited').props['aria-pressed'], true)
  assert.equal(valueOf(restored.control('support-level-2')), 1)
  assert.match(text(restored.control('sidebar-open-support-inventory')), /Lv1 unlimited · Lv2 ×1/)
  restored.dispose()

  // Typing a finite number clears Unlimited cleanly.
  view.control('support-level-1').props.onInput({ currentTarget: { value: '3', valueAsNumber: 3, validity: { badInput: false } } })
  assert.equal(view.control('support-level-1-unlimited').props['aria-pressed'], false)
  assert.equal(valueOf(view.control('support-level-1')), 3)
  assert.equal(view.control('support-level-1-decrease').props.disabled, false)
  assert.equal(view.control('support-level-1-increase').props.disabled, false)

  // Toggling Unlimited on then off clears Lv1, and Clear clears all levels including Unlimited.
  view.control('support-level-1-unlimited').props.onClick()
  assert.equal(view.control('support-level-1-unlimited').props['aria-pressed'], true)
  view.control('support-level-1-unlimited').props.onClick()
  assert.equal(view.control('support-level-1-unlimited').props['aria-pressed'], false)
  assert.equal(valueOf(view.control('support-level-1')), '')
  view.control('support-level-1-unlimited').props.onClick()
  view.control('clear-support-inventory').props.onClick()
  assert.equal(view.control('support-level-1-unlimited').props['aria-pressed'], false)
  assert.equal(valueOf(view.control('support-level-2')), '')
  assert.equal(view.control('max-support-gems').props.disabled, false)

  view.dispose()
})

test('Support attribute limits UI pairs with Support gems by level, shows unmet warnings, sidebar jump, cards, Copy and Save/Reset', async t => {
  const { items } = browserStorage(t)
  const workers = []
  const requests = []
  const WorkerClass = class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request; requests.push(request) }
    terminate() {}
  }
  const view = await clientView(t, WorkerClass, 'default', { compareFeedbackMinMs: 0 })
  const respond = () => {
    const worker = workers.at(-1)
    const result = compareMinionOptions(worker.request.journal, worker.request.research, worker.request.options)
    worker.onmessage({ data: { result, requestId: worker.request.requestId } })
    return result
  }
  const form = () => view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning')
  const submit = (save = false) => form().props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })

  // Blank by default: all three attribute inputs are empty, no Clear button, no sidebar Attributes row, no card attribute stat.
  for (const attr of ['strength', 'dexterity', 'intelligence']) {
    assert.equal(valueOf(view.control(`attribute-${attr}`)), '')
  }
  assertAbsent(view.control('clear-attribute-limits'))
  assertAbsent(view.control('sidebar-open-attribute-limits'))
  const initialResult = respond()
  assert.equal(view.nodes().filter(n => n.props?.['data-support-attributes']).length, 0, 'Blank attribute limits keep lineup cards identical to default')
  assert.ok(initialResult.rows.length > 0)

  // Both Support gems by level and Support attribute limits sit together inside .support-constraints-grid.
  const constraintsGrid = view.nodes().find(n => n.props?.class === 'support-constraints-grid')
  assert.ok(constraintsGrid)
  const fieldsetIds = view.nodes().filter(n => n.type === 'fieldset' && n.props?.id).map(n => n.props.id)
  assert.ok(fieldsetIds.includes('support-gems-by-level') && fieldsetIds.includes('support-attribute-limits'))

  // Enter Str 4 and Int 15: Str 4 blocks all Strength supports (including Rage I) with a clear warning and SupportPool tags.
  view.control('attribute-strength').props.onInput(inputEvent('4'))
  view.control('attribute-intelligence').props.onInput(inputEvent('15'))
  assert.ok(view.control('clear-attribute-limits'))
  assert.ok(view.control('sidebar-open-attribute-limits'))
  assert.match(text(view.control('sidebar-open-attribute-limits')), /Str 4 · Int 15/)
  const warnings = view.nodes().filter(n => typeof n.props?.class === 'string' && n.props.class.includes('support-attribute-warning'))
  assert.equal(warnings.length, 1)
  assert.match(text(warnings[0]), /Strength 4 blocks .*Rage I.*needs \+5 Str each/)
  const unmetTags = view.nodes().filter(n => n.props?.class === 'support-unmet-tag')
  assert.equal(unmetTags.length, 13, 'All 13 modeled Strength supports are tagged as needing 5 Str in SupportPool')
  assert.ok(unmetTags.every(tag => text(tag) === 'needs 5 Str' && typeof tag.props.id === 'string'))
  const rageCheckbox = view.control('support-rage-i')
  assert.equal(rageCheckbox.props['aria-describedby'], 'support-rage-i-unmet', 'Blocked support checkbox references its unmet-attribute tag for screen readers')
  assert.ok(unmetTags.some(tag => tag.props.id === 'support-rage-i-unmet'))
  assert.equal(view.control('support-rage-ii').props['aria-describedby'], 'support-rage-ii-unmet')
  assert.ok(unmetTags.some(tag => tag.props.id === 'support-rage-ii-unmet'))
  assert.equal(view.control('support-cold-attunement').props['aria-describedby'], undefined, 'Unblocked support checkbox omits aria-describedby')
  const attrFieldset = view.nodes().find(n => n.type === 'fieldset' && n.props?.id === 'support-attribute-limits')
  assert.match(text(attrFieldset), /Enter your character's Strength, Dexterity and Intelligence\. Subtract 5 for each support on non-minion skills\./)

  submit(true)
  assert.deepEqual(requests.at(-1).options.overrides.attributes, { strength: 4, intelligence: 15 })
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).attributes, { strength: 4, intelligence: 15 }, 'Save inputs persists attributes')
  const limited = respond()
  assert.ok(limited.rows.length > 0)
  for (const row of limited.rows) {
    const allSupports = row.candidate.allocations.flatMap(a => a.supports)
    assert.ok(!allSupports.includes('Rage I'), 'Rage I is never ranked with Strength 4')
  }

  // Every lineup card displays cumulative support attribute usage versus limits.
  const attrStats = view.nodes().filter(n => n.props?.['data-support-attributes'])
  assert.equal(attrStats.length, limited.rows.length)
  for (const node of attrStats) {
    assert.match(node.props['data-support-attributes'], /^Str 0\/4 · Int \d+\/15$/)
  }

  // Copy text includes Support attributes usage and Support attribute limits constraint.
  let copied = ''
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value } } } })
  t.after(() => { if (clipboardDescriptor) Object.defineProperty(globalThis, 'navigator', clipboardDescriptor); else delete globalThis.navigator })
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied, /Support attributes: Str 0\/4 · Int \d+\/15/)
  assert.match(copied, /Support attribute limits: Str 4 · Int 15/)

  // Clear returns all three inputs to blank and removes the sidebar jump and warnings.
  view.control('clear-attribute-limits').props.onClick()
  for (const attr of ['strength', 'dexterity', 'intelligence']) {
    assert.equal(valueOf(view.control(`attribute-${attr}`)), '')
  }
  assertAbsent(view.control('clear-attribute-limits'))
  assertAbsent(view.control('sidebar-open-attribute-limits'))
  assert.equal(view.nodes().filter(n => n.props?.class === 'support-unmet-tag').length, 0)

  // FAQ mentions Support attribute limits beside Support gems by level.
  const faqSource = readFileSync(new URL('./src/FaqSection.tsx', import.meta.url), 'utf8')
  assert.match(faqSource, /Support attribute limits/)

  view.dispose()
})

test('Download .build on ranked cards downloads valid GGG .build JSON, notes omitted granted skills and revokes blob URLs cleanly', async t => {
  browserStorage(t)
  browserAddress(t)

  let created = 0
  const blobs = [], revoked = [], clicked = []
  t.mock.method(URL, 'createObjectURL', blob => {
    blobs.push(blob)
    return `blob:ggg-build-${++created}`
  })
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url))
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  let failClick = false
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => {
        const link = {
          click() {
            assert.ok(!revoked.includes(link.href), 'Blob URL remains alive during the download click')
            if (failClick) throw new Error('Build download blocked')
            clicked.push([link.href, link.download])
          },
        }
        return link
      },
    },
  })
  t.after(() => {
    if (documentDescriptor) Object.defineProperty(globalThis, 'document', documentDescriptor)
    else delete globalThis.document
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })

  const workers = []
  const WorkerClass = class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() {}
  }
  const view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  const worker = workers.at(-1)
  const subsetGroups = Object.fromEntries(research.planning_catalog.skills.map(s => [
    s.id,
    { summoned: s.id === 'frost-mage' || s.id === 'sniper' || s.id === 'warrior' },
  ]))
  const fastResult = compareMinionOptions(worker.request.journal, worker.request.research, {
    ...worker.request.options,
    overrides: {
      ...worker.request.options.overrides,
      spirit: 100,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      groups: subsetGroups,
    },
  })
  worker.onmessage({ data: { result: fastResult, requestId: worker.request.requestId } })

  const downloadButtons = view.nodes().filter(n => n.type === 'button' && n.props?.name === 'download-ggg-build')
  assert.equal(downloadButtons.length, fastResult.rows.length, 'Every ranked lineup card renders a Download .build button')
  assert.ok(downloadButtons.every(btn => btn.parent.props.class === 'combination-actions'), 'Download .build sits beside Copy PoB in combination-actions')
  assert.match(downloadButtons[0].props.title, /Documents\/My Games\/Path of Exile 2\/BuildPlanner/)
  assert.match(downloadButtons[0].props.title, /pathofexile2\.com\/my-account\/builds/)

  // Click Download .build on #1 lineup (includes 2 free sceptre Skeletal Warriors).
  downloadButtons[0].props.onClick()
  assert.deepEqual(clicked, [['blob:ggg-build-1', 'summoner-of-exile-rank-1.build']])
  assert.deepEqual(revoked, [], 'Blob URL is not revoked synchronously during the click')

  const rawJson = await blobs[0].text()
  assert.ok(!rawJson.includes(';'), 'Downloaded .build JSON contains zero semicolons')
  const parsed = JSON.parse(rawJson)
  assert.equal('version' in parsed, false)
  assert.equal(parsed.author, 'Summoner of Exile')
  assert.match(parsed.link, /^https?:\/\//)
  assert.ok(parsed.skills.every(skill => skill.id !== 'Metadata/Items/Gems/SkillGemSkeletalWarriorWeaponSkill'), 'Sceptre-granted Skeletal Warrior is omitted from skills[]')
  assert.match(parsed.description, /Skeletal Warrior \(sceptre-granted\)/)

  // Accessible status announcement is visible and notes Skeletal Warrior when omitted from skills[].
  const statusNodes = view.nodes().filter(n => typeof n.props?.class === 'string' && n.props.class.includes('build-export-status'))
  assert.equal(statusNodes[0].props.role, 'status')
  assert.match(text(statusNodes[0]), /Downloaded summoner-of-exile-rank-1\.build for PoE2 Build Planner \(Skeletal Warrior noted in description\)/)
  assert.ok(!statusNodes[0].props.class.includes('sr-only'), 'Status announcement becomes visible after download')

  // Delayed revocation after downloadRevokeDelayMs.
  t.mock.timers.tick(view.downloadRevokeDelayMs - 1)
  assert.deepEqual(revoked, [])
  t.mock.timers.tick(1)
  assert.deepEqual(revoked, ['blob:ggg-build-1'])

  // Second download stays pending until unmount, and failed click revokes immediately with error status.
  downloadButtons[0].props.onClick()
  assert.equal(clicked.length, 2)
  failClick = true
  downloadButtons[0].props.onClick()
  assert.deepEqual(revoked, ['blob:ggg-build-1', 'blob:ggg-build-3'], 'Failed download revokes its blob URL immediately')
  assert.match(text(statusNodes[0]), /Build Planner download failed/)

  // Unmounting flushes the remaining pending blob URL cleanly without double revocation.
  view.dispose()
  assert.deepEqual(revoked, ['blob:ggg-build-1', 'blob:ggg-build-3', 'blob:ggg-build-2'])
  t.mock.timers.tick(view.downloadRevokeDelayMs * 2)
  assert.equal(revoked.length, 3, 'Flushed timers never revoke twice')
})

test('Skill gems by level compact UI, sidebar jump, lineup cards, Copy text, share URL, and impossible pin notice', async t => {
  browserStorage(t)
  const address = browserAddress(t, '?v=1&spirit=120&fw=0&skinv=1x1,2x1,3x1')
  const workers = []
  const WorkerClass = class {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() {}
  }
  const view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))

  // Restored share link keeps pre-shown Lv 1–5 rows with Lv 1–3 set and Lv 4–5 blank (not all 20 levels).
  const activeRows = view.nodes().filter(n => n.props?.['data-skill-level'] !== undefined)
  assert.deepEqual(activeRows.map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5], 'Compact control renders pre-shown Lv 1–5 rows')
  assert.equal(valueOf(view.control('skill-level-1')), 1)
  assert.equal(valueOf(view.control('skill-level-2')), 1)
  assert.equal(valueOf(view.control('skill-level-3')), 1)
  assert.equal(valueOf(view.control('skill-level-4')), '')
  assert.equal(valueOf(view.control('skill-level-5')), '')
  assert.equal(view.control('skill-level-4').props.placeholder, '—')
  assert.equal(view.control('skill-level-5').props.placeholder, '—')
  for (const row of activeRows) {
    const level = row.props['data-skill-level']
    assert.equal(Boolean(row.props.classList?.['is-set']), level <= 3)
  }
  assert.ok(view.control('clear-skill-inventory'), 'Clear button renders when inventory is active')
  assert.ok(view.control('skill-level-add-select'), 'Add-level selector renders')
  assert.equal(valueOf(view.control('skill-level-add-select')), '6')
  assert.ok(view.control('skill-level-add'), 'Add level button renders')

  // Explicit UI note names per-species Bind Spectre, Spirit-gem companions, and granted skills with zero semicolons.
  const skillFieldset = view.nodes().find(n => n.props?.id === 'skill-gems-by-level')
  assert.ok(skillFieldset)
  const fieldsetText = text(skillFieldset)
  assert.match(fieldsetText, /one Level 7\+ gem per Spectre species/)
  assert.match(fieldsetText, /Wolf Pack, Rhoa Companion \(Spirit gems\), sceptre Warriors, and Infernal Hound do not use these gems/)
  assert.doesNotMatch(fieldsetText, /;/)

  // Sidebar displays Skill gems summary and jump link.
  const sidebarLink = view.control('sidebar-open-skill-inventory')
  assert.ok(sidebarLink, 'Sidebar shows jump link when Skill gems by level is set')
  assert.match(text(sidebarLink), /Lv1 ×1 · Lv2 ×1 · Lv3 ×1/)

  // Run worker response for restored setup (Sniper + Arsonist active).
  const req = workers.at(-1).request
  const result = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    overrides: {
      ...req.options.overrides,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' || s.id === 'arsonist' }])),
    },
  })
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })

  // Lineup cards show skill gem usage stat and detail with zero semicolons.
  const skillStats = view.nodes().filter(n => n.props?.['data-skill-inventory'])
  assert.equal(skillStats.length, result.rows.length)
  for (const node of skillStats) assert.match(node.props['data-skill-inventory'], /^Lv1 \d\/1 · Lv2 \d\/1 · Lv3 \d\/1$/)
  const skillDetails = view.nodes().filter(n => n.props?.class === 'skill-inventory-detail')
  assert.equal(skillDetails.length, result.rows.length)
  assert.match(text(skillDetails[0]), /Skill gems used:/)
  assert.match(text(skillDetails[0]), /Lv3 gem/)

  // Copy text includes skill gems usage, per-minion skill gem label, and zero semicolons.
  let copied = ''
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value } } } })
  t.after(() => { if (clipboardDescriptor) Object.defineProperty(globalThis, 'navigator', clipboardDescriptor); else delete globalThis.navigator })
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied, /Gems: \d\/3 skill gems \(Lv1 \d\/1 · Lv2 \d\/1 · Lv3 \d\/1/)
  assert.match(copied, /Skill gems owned: Lv1 ×1 · Lv2 ×1 · Lv3 ×1 \(3 total\)/)
  assert.match(copied, /Lv [123] skill gem/)
  assert.doesNotMatch(copied, /;/)

  // Load a mixed Arsonist (Lv 3) + Sniper (Lv 2) combination into Sandbox, verify per-minion gem assignment text,
  // and verify Sandbox Copy PoB exports the matched effective level (Sniper Lv 2, NOT best-owned Lv 3).
  const mixedIdx = result.rows.findIndex(r => r.candidate.allocations.some(a => a.group === 'sniper' && a.skillGemLevel === 2) && r.candidate.allocations.some(a => a.group === 'arsonist' && a.skillGemLevel === 3))
  assert.ok(mixedIdx >= 0, 'Found mixed Arsonist Lv 3 + Sniper Lv 2 lineup')
  const loadButtons = view.nodes().filter(n => n.type === 'button' && n.props?.name === 'load-into-sandbox')
  loadButtons[mixedIdx].props.onClick()
  const sandboxResult = view.nodes().find(n => n.props?.class === 'sandbox-result')
  assert.match(text(sandboxResult), /Skeletal Arsonist \(Lv3 gem\), Skeletal Sniper \(Lv2 gem\)/)
  copied = ''
  await view.control('sandbox-copy-pob').props.onClick()
  assert.ok(copied.length > 0, 'Sandbox Copy PoB wrote encoded PoB2 code')
  const decodedPob = await importPobCode(copied, research)
  assert.equal(decodedPob.ok, true)
  const importedMinions = decodedPob.importedSummary.find(line => /Skeletal Sniper/.test(line))
  assert.match(importedMinions, /Skeletal Sniper \(L2\b/, 'Sandbox Copy PoB exports Sniper at matched L2, not best owned L3')
  assert.match(importedMinions, /Skeletal Arsonist \(L3\b/, 'Sandbox Copy PoB exports Arsonist at matched L3')

  // Pool auto-level tooltips clarify owned skill gems when inventory is set (not common Gem level).
  const sniperAutoBtn = view.control('sniper-level-custom')
  assert.match(sniperAutoBtn.props.title, /Uses owned skill gems \(shown at best owned gem, Lv 3\)/)

  // Add level adds Lv 6 (next level not currently visible), remove button removes it, Clear restores blank Lv 1–5 defaults and hides sidebar link.
  view.control('skill-level-add').props.onClick()
  assert.equal(valueOf(view.control('skill-level-6')), 1)
  view.control('skill-level-6-remove').props.onClick()
  assertAbsent(view.control('skill-level-6'))
  view.control('skill-level-4-remove').props.onClick()
  assertAbsent(view.control('skill-level-4'))
  view.control('clear-skill-inventory').props.onClick()
  const skillGrid = view.nodes().find(n => n.props?.class?.includes('skill-inventory-grid'))
  const rowsAfterClear = skillGrid.children.filter(n => n.props?.['data-skill-level'] !== undefined)
  assert.deepEqual(rowsAfterClear.map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5])
  for (const level of [1, 2, 3, 4, 5]) assert.equal(valueOf(view.control(`skill-level-${level}`)), '')
  assertAbsent(view.control('clear-skill-inventory'))
  assertAbsent(view.control('sidebar-open-skill-inventory'))

  // Impossible pin explanation renders cleanly in GeneratedResults with zero ranked cards.
  const impossible = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 200, skill_gems_by_level: { 7: 1 }, required_groups: ['frost-wraith', 'lightning-wraith'] },
  })
  const ssr = await views(t)
  const impossibleHtml = render(() => ssr.GeneratedResults({ result: impossible }))
  assert.match(impossibleHtml, /No feasible lineups for these inputs/)
  assert.match(impossibleHtml, /cannot fit in your owned skill gems/)
  assert.doesNotMatch(impossibleHtml.replace(/<[^>]*>/g, ''), /;/)

  // FAQ mentions Skill gems by level and Spirit-gem / granted-skill exclusions.
  const faqSource = readFileSync(new URL('./src/FaqSection.tsx', import.meta.url), 'utf8')
  assert.match(faqSource, /Skill gems by level/)
  assert.match(faqSource, /Uncut Spirit Gems/)

  assert.ok(Array.isArray(address.replaced))
  view.dispose()
})

test('opt-in Ice Armour uptime UI edits, presets, card detail, Copy, trace, save/reset, and share URL round-trip', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t)
  const workers = []
  class ControlledWorker {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() { this.terminated = true }
  }

  const view = await clientView(t, ControlledWorker)
  const iceInput = view.control('ice-armour-uptime')
  assert.ok(iceInput, 'Ice Armour uptime input renders in Advanced assumptions')
  assert.equal(iceInput.props.placeholder, '0', 'Ice Armour defaults to 0% (off)')
  assertAbsent(view.control('ice-armour-off'), 'Off preset button hidden while uptime is 0')

  // Clicking 66.7% (4/6 recast) sets draft combat.ice_armour_uptime to 0.667 and reveals Off button.
  view.control('ice-armour-recast').props.onClick()
  assert.equal(valueOf(view.control('ice-armour-uptime')), 66.7)
  assert.ok(view.control('ice-armour-off'), 'Off preset button appears when Ice Armour uptime > 0')

  // Save inputs stores combat.ice_armour_uptime and persists cleanly.
  view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  assert.equal(JSON.parse(items.get(savedInputsKey)).combat.ice_armour_uptime, 0.667)

  // Worker receives combat.ice_armour_uptime and URL encodes it.
  const req = workers.at(-1).request
  assert.equal(req.options.overrides.combat.ice_armour_uptime, 0.667)
  assert.match(address.location.search, /combat=ice_armour_uptime:0\.667/)

  // Run worker response with Frost Mage + Warrior so Frost Mage lineups show Ice Armour card detail, Copy, and trace.
  const scopedResult = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    objective: 'defensive',
    overrides: {
      ...req.options.overrides,
      spirit: 120,
      free_warriors_from_sceptre: 2,
      support_sockets: 2,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'frost-mage' || s.id === 'warrior' }])),
    },
  })
  workers.at(-1).onmessage({ data: { result: scopedResult, requestId: req.requestId } })

  const iceDetails = view.nodes().filter(n => n.props?.class === 'ice-armour-detail')
  assert.ok(iceDetails.length > 0, 'Ranked Frost Mage card renders Ice Armour detail')
  assert.match(text(iceDetails[0]), /Ice Armour \(opt-in command\): ×[\d.]+ Durability \(66\.7% uptime · 40% less Hit damage taken\)/)
  assert.doesNotMatch(text(iceDetails[0]), /;/)

  // Copy text includes Ice Armour detail, Enables Ice Armour tag, and zero semicolons.
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  const copied = address.copied.at(-1)
  assert.match(copied, /Ice Armour \(opt-in command\): ×[\d.]+ Durability \(66\.7% uptime, 40% less Hit damage taken, 4 m area assumed, retaliation and cast time unscored\)/)
  assert.match(copied, /66\.7% opt-in Ice Armour \(Durability only\)/)
  assert.match(copied, /Enables Ice Armour/)
  assert.doesNotMatch(copied, /;/)

  // Calculation trace renders Ice Armour lines cleanly when opened.
  const traceDetails = view.nodes().find(n => n.type === 'details' && n.props?.class === 'calculation-trace')
  assert.ok(traceDetails, 'Calculation trace toggle exists')
  traceDetails.props.onToggle({ currentTarget: { open: true } })
  const traceText = text(traceDetails)
  assert.match(traceText, /Ice Armour \(opt-in command\)/)
  assert.match(traceText, /Unscored Ice Armour assumptions/)
  assert.doesNotMatch(traceText, /;/)

  // Typing a custom value (e.g. 50%) updates cleanly, and Off clears it back to default.
  view.control('ice-armour-uptime').props.onInput(inputEvent('50'))
  assert.equal(valueOf(view.control('ice-armour-uptime')), 50)
  view.control('ice-armour-off').props.onClick()
  assertAbsent(view.control('ice-armour-off'), 'Off clears uptime and hides Off button')

  // Reset clears saved Ice Armour override.
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(items.get(savedInputsKey), undefined)

  // Shared URL with combat=ice_armour_uptime:0.667 restores the uptime cleanly.
  const shared = decodeShareUrl('?v=1&combat=ice_armour_uptime:0.667', research)
  assert.equal(shared.error, undefined)
  assert.equal(shared.state.overrides.combat.ice_armour_uptime, 0.667)

  view.dispose()
})

test('Sceptre ally mods (optional) drawer updates badge, Step 1 summary, worker requests, Copy, card detail, localStorage, smods URL, Clear, and Reset', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t, '')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const drawer = () => view.nodes().find(n => n.type === 'details' && n.props?.class?.includes('sceptre-mods-drawer'))
  const step1Summary = () => text(view.nodes().find(n => n.type === 'details' && n.props?.['data-step'] === 'step1').children[0].children[0].children.find(c => c.props?.class === 'step-collapsed-summary'))

  // Collapsed by default with no badge and no Clear button.
  assert.ok(drawer(), 'Sceptre ally mods drawer renders in Step 1')
  assert.equal(drawer().props.open, undefined, 'Sceptre ally mods drawer starts collapsed')
  assert.equal(text(drawer().children[0]), 'Sceptre ally mods (optional)')
  assertAbsent(view.control('clear-sceptre-mods'))
  assert.equal(requests.at(-1).options.overrides.sceptre_mods, undefined)

  // Enter Lucca's sceptre (+7% AS, +24% Life) plus added Attack Physical (2 to 4).
  view.control('sceptre-ally-attack-speed').props.onInput(inputEvent('7'))
  view.control('sceptre-minion-life').props.onInput(inputEvent('24'))
  view.control('sceptre-added-phys-min').props.onInput(inputEvent('2'))
  assert.equal(valueOf(view.control('sceptre-added-phys-max')), '', 'Entering min alone keeps max visually empty')
  view.control('sceptre-added-phys-max').props.onInput(inputEvent('4'))
  assert.equal(text(drawer().children[0]), 'Sceptre ally mods (optional) · +7% AS · +24% Life · +2–4 Phys')
  assert.match(step1Summary(), /\+7% AS · \+24% Life · \+2–4 Phys/)
  assert.ok(view.control('clear-sceptre-mods'), 'Clear button appears when any mod is set')

  // Save + Compare sends normalized sceptre_mods, updates URL with smods, and persists to localStorage.
  submit(true)
  assert.deepEqual(requests.at(-1).options.overrides.sceptre_mods, {
    ally_attack_speed_percent: 7,
    minion_life_percent: 24,
    ally_added_attack_physical: [2, 4],
  })
  assert.equal(address.location.search, '?v=4&smods=as:7,life:24,phys:2-4')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).sceptre_mods, {
    ally_attack_speed_percent: 7,
    minion_life_percent: 24,
    ally_added_attack_physical: [2, 4],
  })

  // Render worker result and check card detail + Copy text (zero semicolons).
  const req = workers.at(-1).request
  const result = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    overrides: {
      ...req.options.overrides,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' || s.id === 'sniper' }])),
    },
  })
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })
  const detailNodes = view.nodes().filter(n => n.props?.class === 'sceptre-mods-detail')
  assert.equal(detailNodes.length, result.rows.length)
  assert.match(text(detailNodes[0]), /Sceptre ally mods: \+7% ally Attack Speed · \+24% minion max Life · \+2–4 Attack Physical/)

  let copied = ''
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value } } } })
  t.after(() => { if (clipboardDescriptor) Object.defineProperty(globalThis, 'navigator', clipboardDescriptor); else delete globalThis.navigator })
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied, /Sceptre ally mods: \+7% ally Attack Speed · \+24% minion max Life · \+2–4 Attack Physical/)
  assert.doesNotMatch(copied, /;/)

  // Reload from localStorage restores sceptre_mods cleanly.
  view.dispose()
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  assert.equal(valueOf(view.control('sceptre-ally-attack-speed')), 7)
  assert.equal(valueOf(view.control('sceptre-minion-life')), 24)
  assert.equal(valueOf(view.control('sceptre-added-phys-min')), 2)
  assert.equal(valueOf(view.control('sceptre-added-phys-max')), 4)

  // Clear sceptre mods removes all values and badge cleanly.
  view.control('clear-sceptre-mods').props.onClick()
  assert.equal(valueOf(view.control('sceptre-ally-attack-speed')), '')
  assert.equal(valueOf(view.control('sceptre-minion-life')), '')
  assert.equal(valueOf(view.control('sceptre-added-phys-min')), '')
  assert.equal(valueOf(view.control('sceptre-added-phys-max')), '')
  assert.equal(text(drawer().children[0]), 'Sceptre ally mods (optional)')
  assertAbsent(view.control('clear-sceptre-mods'))
  submit(false)
  assert.equal(requests.at(-1).options.overrides.sceptre_mods, undefined)

  // Loading a share URL with smods restores all inputs cleanly without overwriting localStorage.
  view.dispose()
  address.location.search = '?v=1&smods=dmg:45,cs:12,cold:1-3'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  assert.equal(valueOf(view.control('sceptre-ally-damage')), 45)
  assert.equal(valueOf(view.control('sceptre-ally-cast-speed')), 12)
  assert.equal(valueOf(view.control('sceptre-added-cold-min')), 1)
  assert.equal(valueOf(view.control('sceptre-added-cold-max')), 3)
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(valueOf(view.control('sceptre-ally-damage')), '')
  assert.equal(requests.at(-1).options.overrides.sceptre_mods, undefined)
  view.dispose()
})

test('Armour Break horizon and optional manual uptime inputs, derived vs manual card/Copy/trace text, and URL round-trip work with zero semicolons', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t)
  const workers = []
  class ControlledWorker {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() { this.terminated = true }
  }
  const view = await clientView(t, ControlledWorker)

  const horizonInput = view.control('armour-break-horizon')
  const uptimeInput = view.control('armour-break-uptime')
  assert.ok(horizonInput, 'Armour Break fight horizon input renders under Target defenses & combat uptime')
  assert.ok(uptimeInput, 'Armour Break uptime override input renders under Target defenses & combat uptime')
  assert.equal(horizonInput.props.placeholder, '15', 'Armour Break horizon defaults to 15 s')
  assert.equal(valueOf(horizonInput), '')
  assert.equal(uptimeInput.props.placeholder, 'Auto (derived)', 'Armour Break uptime defaults to Auto (derived)')
  assert.equal(valueOf(uptimeInput), '')

  // Setting fight horizon to 10 s updates draft, saved storage, worker request, share URL, and derived card/Copy/trace text.
  horizonInput.props.onInput(inputEvent('10'))
  assert.equal(valueOf(view.control('armour-break-horizon')), 10)
  view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  assert.equal(JSON.parse(items.get(savedInputsKey)).combat.armour_break_horizon_seconds, 10)
  const derivedReq = workers.at(-1).request
  assert.equal(derivedReq.options.overrides.combat.armour_break_horizon_seconds, 10)
  assert.equal(derivedReq.options.overrides.combat.armour_break_uptime, undefined)
  assert.match(address.location.search, /combat=armour_break_horizon_seconds:10/)

  const derivedResult = compareMinionOptions(derivedReq.journal, derivedReq.research, {
    ...derivedReq.options,
    objective: 'dps',
    overrides: {
      ...derivedReq.options.overrides,
      spirit: 100,
      effective_level: 9,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      target: { armour: 364 },
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'ravenous-swarm' || s.id === 'sniper' }])),
    },
  })
  workers.at(-1).onmessage({ data: { result: derivedResult, requestId: derivedReq.requestId } })

  const derivedBreakDetails = view.nodes().filter(n => n.props?.class === 'armour-break-detail')
  assert.ok(derivedBreakDetails.length > 0, 'Ranked Ravenous Swarm card renders derived Armour Break detail')
  assert.match(text(derivedBreakDetails[0]), /Armour Break: [\d.]+\/s \(breaks 364 Armour in [\d.]+ s\) · Rare\/Unique 1x rate · 0 Armour \+ 25% Physical hit damage taken \(derived: [\d.]+% over 10 s horizon\)/)
  assert.doesNotMatch(text(derivedBreakDetails[0]), /;/)

  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  const derivedCopied = address.copied.at(-1)
  assert.match(derivedCopied, /Armour Break: [\d.]+\/s \(breaks 364 Armour in [\d.]+ s/)
  assert.match(derivedCopied, /derived: [\d.]+% over 10 s horizon/)
  assert.match(derivedCopied, /Fight horizon 10 s \(derived Armour Break & Rage\)/)
  assert.match(derivedCopied, /Enables Armour Break/)
  assert.doesNotMatch(derivedCopied, /;/)

  const traceDetails = view.nodes().find(n => n.type === 'details' && n.props?.class === 'calculation-trace')
  assert.ok(traceDetails, 'Calculation trace toggle exists')
  traceDetails.props.onToggle({ currentTarget: { open: true } })
  const derivedTraceText = text(traceDetails)
  assert.match(derivedTraceText, /Armour Break rate/)
  assert.match(derivedTraceText, /Fully Broken Armour/)
  assert.match(derivedTraceText, /derived: [\d.]+% over 10 s horizon/)
  assert.doesNotMatch(derivedTraceText, /;/)

  // Entering manual 50% uptime switches to manual mode in draft, storage, share URL, card detail, and Copy text.
  view.control('armour-break-horizon').props.onInput(inputEvent(''))
  view.control('armour-break-uptime').props.onInput(inputEvent('50'))
  assert.equal(valueOf(view.control('armour-break-uptime')), 50)
  view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  assert.equal(JSON.parse(items.get(savedInputsKey)).combat.armour_break_uptime, 0.5)
  const req = workers.at(-1).request
  assert.equal(req.options.overrides.combat.armour_break_uptime, 0.5)
  assert.match(address.location.search, /combat=armour_break_uptime:0\.5/)

  const scopedResult = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    objective: 'dps',
    overrides: {
      ...req.options.overrides,
      spirit: 100,
      effective_level: 9,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      target: { armour: 364 },
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'ravenous-swarm' || s.id === 'sniper' }])),
    },
  })
  workers.at(-1).onmessage({ data: { result: scopedResult, requestId: req.requestId } })

  const breakDetails = view.nodes().filter(n => n.props?.class === 'armour-break-detail')
  assert.ok(breakDetails.length > 0, 'Ranked Ravenous Swarm card renders manual Armour Break detail')
  assert.match(text(breakDetails[0]), /Armour Break: [\d.]+\/s \(breaks 364 Armour in [\d.]+ s\) · Rare\/Unique 1x rate · 0 Armour \+ 25% Physical hit damage taken \(manual: 50% uptime\)/)
  assert.doesNotMatch(text(breakDetails[0]), /;/)

  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  const copied = address.copied.at(-1)
  assert.match(copied, /Armour Break: [\d.]+\/s \(breaks 364 Armour in [\d.]+ s/)
  assert.match(copied, /manual: 50% uptime/)
  assert.match(copied, /manual 50% Armour Break uptime/)
  assert.match(copied, /Enables Armour Break/)
  assert.doesNotMatch(copied, /;/)

  // Setting manual 100% keeps explicit manual override (since derived mode is the default).
  view.control('armour-break-uptime').props.onInput(inputEvent('100'))
  view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  assert.equal(workers.at(-1).request.options.overrides.combat?.armour_break_uptime, 1)
  assert.match(address.location.search, /combat=armour_break_uptime:1/)

  // Clearing the uptime override returns cleanly to derived mode (omitted from share URL).
  view.control('armour-break-uptime').props.onInput(inputEvent(''))
  view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  assert.equal(workers.at(-1).request.options.overrides.combat?.armour_break_uptime, undefined)
  assert.doesNotMatch(address.location.search, /armour_break_uptime/)

  // Shared URLs with manual uptime or custom horizon restore cleanly.
  const sharedManual = decodeShareUrl('?v=1&combat=armour_break_uptime:0.5', research)
  assert.equal(sharedManual.error, undefined)
  assert.equal(sharedManual.state.overrides.combat.armour_break_uptime, 0.5)
  const sharedHorizon = decodeShareUrl('?v=1&combat=armour_break_horizon_seconds:10', research)
  assert.equal(sharedHorizon.error, undefined)
  assert.equal(sharedHorizon.state.overrides.combat.armour_break_horizon_seconds, 10)

  view.dispose()
})

test('Area-level kill and hold drawer opens cleanly, updates Rare threshold and area level live without worker round-trips, and contains zero semicolons or survivability claims', async t => {
  browserStorage(t)
  browserAddress(t, '')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }
  const view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  const req = workers.at(-1).request
  const result = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    overrides: {
      ...req.options.overrides,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' || s.id === 'frost-mage' }])),
    },
  })
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })
  const requestCountBefore = requests.length

  const drawers = () => view.nodes().filter(n => n.type === 'details' && n.props?.class === 'area-power-drawer')
  assert.equal(drawers().length, result.rows.length, 'Every ranked card renders an Area-level kill and hold drawer')
  const firstDrawer = drawers()[0]
  assert.equal(firstDrawer.props.open, undefined, 'Area-power drawer starts collapsed')
  const collapsedSummary = text(firstDrawer.children[0])
  assert.match(collapsedSummary, /Area-level kill and hold estimate/)
  assert.match(collapsedSummary, /Rare ≤ 5s up to L\d+ · offence and minion pool only/)
  assert.doesNotMatch(collapsedSummary, /;|can handle/i)

  // Opening the drawer renders disclaimer, controls, single-level readout, and compact table.
  firstDrawer.props.onToggle({ currentTarget: { open: true } })
  const openedText = text(firstDrawer)
  assert.match(openedText, /Offence and minion-pool estimate only — not a survival verdict/)
  assert.match(openedText, /Generic Unique uses the 29× rarity Life multiplier while real bosses and bespoke boss skills vary widely/)
  assert.match(openedText, /Cold 30% · Fire 30% · Lightning 30% · Chaos 0%/)
  assert.match(openedText, /Kills a Rare in under 5 s up to area level \d+/)
  assert.match(openedText, /Area level 24/)
  assert.doesNotMatch(openedText, /;|can handle/i)

  // Editing Rare kill-time threshold updates summary live with zero worker round-trips.
  const thresholdInput = view.control('area-power-threshold')
  assert.ok(thresholdInput)
  thresholdInput.props.onInput(inputEvent('15'))
  assert.equal(requests.length, requestCountBefore, 'Editing Rare kill-time target does not rerun the worker')
  const updatedText = text(firstDrawer)
  assert.match(updatedText, /Rare ≤ 15s up to L\d+ · offence and minion pool only/)
  assert.match(updatedText, /Kills a Rare in under 15 s up to area level \d+/)

  // Sliding/editing inspected area level updates the readout live with zero worker round-trips,
  // and clearing the level box stays blank while typing without jumping to level 1.
  const levelSlider = view.control('area-power-level-slider')
  const levelNumber = view.control('area-power-level')
  assert.ok(levelSlider && levelNumber)
  levelSlider.props.onInput(inputEvent('40'))
  assert.equal(requests.length, requestCountBefore, 'Sliding area level does not rerun the worker')
  assert.match(text(firstDrawer), /Area level 40/)
  assert.equal(levelNumber.props.value, '40')
  levelNumber.props.onInput(inputEvent(''))
  assert.equal(levelNumber.props.value, '', 'Clearing area-level box stays blank instead of clamping to 1')
  assert.match(text(firstDrawer), /Area level 40/, 'Blank area-level box preserves inspected level while typing')
  levelNumber.props.onInput(inputEvent('55'))
  assert.match(text(firstDrawer), /Area level 55/)
  levelNumber.props.onInput(inputEvent(''))
  levelNumber.props.onBlur()
  assert.equal(levelNumber.props.value, '55', 'Blurring blank area-level box restores inspected level')
  assert.doesNotMatch(text(firstDrawer), /;|can handle/i)

  // Loading #1 into Custom Army Sandbox also renders an Area-level kill and hold drawer.
  view.nodes().find(n => n.type === 'button' && n.props?.name === 'load-into-sandbox').props.onClick()
  assert.equal(drawers().length, result.rows.length + 1, 'Feasible Custom Army Sandbox includes an Area-level kill and hold drawer')
  view.dispose()
})

test('Discrete-hit cadence readout inside AreaPowerDrawer and opt-in Step 3 Results order selector work live with zero worker round-trips and zero semicolons', async t => {
  browserStorage(t)
  browserAddress(t, '')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }
  const view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  const req = workers.at(-1).request
  const result = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    includeSupportVariants: true,
    overrides: {
      ...req.options.overrides,
      spirit: 100,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' || s.id === 'frost-mage' || s.id === 'sniper' }])),
    },
  })
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })
  const requestCountBefore = requests.length

  // Default Results order starts on Score (default, average DPS) with exact default card order and zero cadence chips.
  const orderSelect = view.control('results-order')
  assert.ok(orderSelect, 'Opt-in Results order selector renders above ranked cards')
  assert.equal(orderSelect.props.value, 'score')
  const armyList = () => view.nodes().find(n => n.props?.id === 'generated-minion-options')
  const cards = () => (armyList()?.children ?? []).filter(n => n.type === 'article' && n.props?.['data-candidate-id'])
  const cardIds = () => cards().map(n => n.props['data-candidate-id'])
  const defaultIds = result.rows.map(r => r.candidate.id)
  const initialCardById = new Map(cards().map(c => [c.props['data-candidate-id'], c]))
  assert.deepEqual(cardIds(), defaultIds, 'Default order matches average-DPS Score ranking identically')
  assert.equal(view.nodes().filter(n => n.props?.class === 'cadence-order-chip').length, 0, 'No cadence chip shown in default Score order')

  // Opening the first AreaPowerDrawer reveals discrete-hit cadence & overkill metrics alongside continuous kill times.
  const firstDrawer = view.nodes().find(n => n.type === 'details' && n.props?.class === 'area-power-drawer')
  firstDrawer.props.onToggle({ currentTarget: { open: true } })
  const drawerText = text(firstDrawer)
  assert.match(drawerText, /Discrete-hit cadence and overkill/)
  assert.match(drawerText, /Expected first-hit wait/)
  assert.match(drawerText, /discrete/)
  assert.match(drawerText, /continuous/)
  assert.match(drawerText, /eff DPS/)
  assert.match(drawerText, /overkill/)
  assert.match(drawerText, /Average DPS remains the default ranking basis/)
  assert.doesNotMatch(drawerText, /;|can handle/i)

  // Switching Results order to Fastest Normal kill (discrete) re-sorts cards strictly ascending by discreteSeconds
  // without any worker round-trip or card remount, while preserving each card's original Score rank badge, top-scored class, and action labels.
  const scoreIndexById = new Map(result.rows.map((r, i) => [r.candidate.id, i]))
  orderSelect.props.onChange({ currentTarget: { value: 'discreteNormal' } })
  assert.equal(requests.length, requestCountBefore, 'Switching Results order never reruns the worker')
  assert.equal(orderSelect.props.value, 'discreteNormal')
  const normalChips = view.nodes().filter(n => n.props?.class === 'cadence-order-chip')
  assert.equal(normalChips.length, result.rows.length, 'Every card shows a Discrete Normal cadence chip when selected')
  const normalCards = cards()
  const activeLvl = result.target.level ?? result.assumptions.enemy_level ?? 12
  const normalTimes = normalCards.map(card => {
    const row = result.rows.find(r => r.candidate.id === card.props['data-candidate-id'])
    return estimateAreaCadence({ units: row.candidate.units, assumptions: result.assumptions, extraShield: result.snapshot.resources.extraShield }, activeLvl).byRarity.normal.discreteSeconds ?? Infinity
  })
  for (let i = 1; i < normalTimes.length; i++) {
    assert.ok(normalTimes[i] >= normalTimes[i - 1] - 1e-12, `Discrete Normal cards sorted ascending at position ${i}`)
  }
  assert.match(text(normalCards[0]), /Discrete Normal #1: .* eff DPS/)
  assert.doesNotMatch(text(normalCards[0]), /;/)
  assert.notDeepEqual(cardIds(), defaultIds, 'Discrete Normal order genuinely re-orders lineups when faster cadence beats Score order')
  for (const card of normalCards) {
    const id = card.props['data-candidate-id']
    assertSameNode(card, initialCardById.get(id), 'Re-ordering moves existing card DOM nodes without remounting')
    const scoreIdx = scoreIndexById.get(id)
    const expectedBadge = `#${String(scoreIdx + 1).padStart(2, '0')}`
    assert.equal(Boolean(card.props.classList?.['top-scored']), scoreIdx === 0, 'Only original Score #1 keeps top-scored highlight')
    assert.ok(text(card).includes(expectedBadge), `Card keeps preserved Score rank badge ${expectedBadge}`)
    const copyBtn = view.nodes().find(n => n.props?.name === 'copy-combination' && n.props?.['aria-label'] === `Copy combination ${scoreIdx + 1}`)
    assert.ok(copyBtn, `Copy button preserves Score rank ${scoreIdx + 1}`)
  }
  const orderBar = view.nodes().find(n => n.props?.class === 'results-order-bar')
  assert.match(text(orderBar), /Re-orders these top \d+ lineups by modeled discrete-hit Normal \(1×\) kill time/)
  assert.match(text(orderBar), /preserving each card's Score rank/)
  assert.match(text(orderBar), /Average DPS remains the default ranking basis/)
  assert.doesNotMatch(text(orderBar), /;/)

  // Switching to Fastest Rare kill (discrete) updates chips and explanatory note with zero worker round-trips.
  orderSelect.props.onChange({ currentTarget: { value: 'discreteRare' } })
  assert.equal(requests.length, requestCountBefore)
  const rareCards = cards()
  assert.match(text(rareCards[0]), /Discrete Rare #1: .* eff DPS/)
  assert.match(text(orderBar), /Rare \(8×\) kill time/)
  assert.doesNotMatch(text(orderBar), /;/)

  // Switching back to Score (default, average DPS) restores exact default order and removes cadence chips.
  orderSelect.props.onChange({ currentTarget: { value: 'score' } })
  assert.equal(requests.length, requestCountBefore)
  assert.deepEqual(cardIds(), defaultIds)
  assert.equal(view.nodes().filter(n => n.props?.class === 'cadence-order-chip').length, 0)

  view.dispose()
})

test('Data-driven minion context tips render in MinionPool and ranked lineup cards without empty tip nodes or semicolons', async t => {
  browserStorage(t)
  browserAddress(t, '')
  const workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request } terminate() {} }
  const view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  const skillById = new Map(research.planning_catalog.skills.map(s => [s.id, s]))
  const frostTip = skillById.get('frost-mage').context_tip
  const swarmTip = skillById.get('ravenous-swarm').context_tip
  assert.ok(typeof frostTip === 'string' && frostTip.length > 0)
  assert.ok(typeof swarmTip === 'string' && swarmTip.length > 0)
  assert.equal(skillById.get('arsonist').context_tip, undefined)

  // MinionPool renders exact catalog tips for tipped minions and omits tip DOM nodes for untipped minions.
  const poolTips = view.nodes().filter(n => n.type === 'p' && n.props?.class === 'minion-context-tip')
  const poolTipById = new Map(poolTips.map(n => [n.props['data-context-tip'], text(n)]))
  assert.equal(poolTipById.get('frost-mage'), frostTip, 'MinionPool renders Frost Mage context tip from catalog data')
  assert.equal(poolTipById.get('ravenous-swarm'), swarmTip, 'MinionPool renders Ravenous Swarm context tip from catalog data')
  assert.equal(poolTipById.has('arsonist'), false, 'MinionPool omits empty context tip node for Skeletal Arsonist')
  assert.equal(poolTipById.has('frost-wraith'), false, 'MinionPool omits empty context tip node for Frost Wraith')
  for (const [, tipText] of poolTipById) assert.doesNotMatch(tipText, /;/)

  // Ranked lineup cards render hover tooltips on summary chips and inline context lines inside expanded rows from snapshot skill data.
  const req = workers.at(-1).request
  const result = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    overrides: {
      ...req.options.overrides,
      spirit: 200,
      effective_level: 7,
      required_groups: ['frost-mage', 'ravenous-swarm', 'arsonist'],
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [
        s.id,
        { summoned: s.id === 'frost-mage' || s.id === 'ravenous-swarm' || s.id === 'arsonist' },
      ])),
    },
  })
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })

  const topCard = view.nodes().find(n => n.type === 'article' && n.props?.['data-candidate-id'])
  assert.ok(topCard, 'Top ranked card renders')
  const mixChips = view.nodes().filter(n => n.type === 'span' && n.props?.class === 'minion-type' && n.props?.['data-minion'])
  const frostChip = mixChips.find(n => n.props['data-minion'] === 'Skeletal Frost Mage')
  const swarmChip = mixChips.find(n => n.props['data-minion'] === 'Ravenous Swarm')
  const arsonistChip = mixChips.find(n => n.props['data-minion'] === 'Skeletal Arsonist')
  assert.equal(frostChip?.props?.title, frostTip, 'Summary chip sets Frost Mage context tip tooltip')
  assert.equal(swarmChip?.props?.title, swarmTip, 'Summary chip sets Ravenous Swarm context tip tooltip')
  assert.equal(arsonistChip?.props?.title, undefined, 'Summary chip omits tooltip for minion without context_tip')

  const topLineup = topCard.children.find(n => n.type === 'details').children.find(n => n.props?.class === 'generated-detail').children.find(n => n.props?.class === 'generated-lineup')
  const lineupRows = topLineup.children.filter(n => n.type === 'li')
  const rowTip = name => lineupRows.find(li => li.props?.['data-minion'] === name)?.children.find(c => c.type === 'p' && c.props?.class === 'minion-context-tip lineup-context-tip')
  assert.equal(text(rowTip('Skeletal Frost Mage')), frostTip, 'Expanded lineup renders Frost Mage context tip')
  assert.equal(text(rowTip('Ravenous Swarm')), swarmTip, 'Expanded lineup renders Ravenous Swarm context tip')
  assertAbsent(rowTip('Skeletal Arsonist'), 'Expanded lineup omits context tip DOM node for untipped minion')

  // Proves lineup tips come directly from data (not hardcoded in JSX) by injecting a custom context_tip on a cloned result.
  const customWorkers = []
  const CustomWorkerClass = class { constructor() { customWorkers.push(this) } postMessage(request) { this.request = request } terminate() {} }
  const customView = await clientView(t, CustomWorkerClass, 'default', {}, v => v.MinionOptions())
  const customReq = customWorkers.at(-1).request
  const customResult = structuredClone(result)
  const customArsonistTip = 'Custom data-driven Fire bomb context note.'
  customResult.snapshot.groups.find(g => g.id === 'arsonist').skill.context_tip = customArsonistTip
  customWorkers.at(-1).onmessage({ data: { result: customResult, requestId: customReq.requestId } })
  const updatedTopCard = customView.nodes().find(n => n.type === 'article' && n.props?.['data-candidate-id'])
  const updatedLineup = updatedTopCard.children.find(n => n.type === 'details').children.find(n => n.props?.class === 'generated-detail').children.find(n => n.props?.class === 'generated-lineup')
  const updatedArsonistRow = updatedLineup.children.find(li => li.type === 'li' && li.props?.['data-minion'] === 'Skeletal Arsonist')
  const updatedArsonistTip = updatedArsonistRow?.children.find(c => c.type === 'p' && c.props?.class === 'minion-context-tip lineup-context-tip')
  assert.equal(text(updatedArsonistTip), customArsonistTip, 'Lineup context tip updates directly from skill.context_tip data')

  customView.dispose()
  view.dispose()
})

test('Skill gems by level Unlimited toggle, compact rows, display copy, localStorage/share URL round-trip, and help text', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t, '?v=1&spirit=180&fw=0&skinv=6xinf,10x1')
  const workers = []
  class ControlledWorker {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request }
    terminate() {}
  }
  const view = await clientView(t, ControlledWorker, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))

  // Restored share link keeps pre-shown blank Lv 1–5 rows alongside Lv6 Unlimited and Lv10 finite compact rows.
  const activeRows = view.nodes().filter(n => n.props?.['data-skill-level'] !== undefined)
  assert.deepEqual(activeRows.map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5, 6, 10])
  for (const level of [1, 2, 3, 4, 5]) {
    assert.equal(valueOf(view.control(`skill-level-${level}`)), '')
    assert.equal(view.control(`skill-level-${level}`).props.placeholder, '—')
  }
  const lv6UnlimBtn = view.control('skill-level-6-unlimited')
  const lv10UnlimBtn = view.control('skill-level-10-unlimited')
  assert.ok(lv6UnlimBtn, 'Level 6 row renders Unlimited toggle button')
  assert.ok(lv10UnlimBtn, 'Level 10 row renders Unlimited toggle button')
  assert.equal(lv6UnlimBtn.props['aria-pressed'], true)
  assert.equal(lv10UnlimBtn.props['aria-pressed'], false)
  assert.equal(valueOf(view.control('skill-level-6')), '')
  assert.equal(view.control('skill-level-6').props.placeholder, '∞')
  assert.equal(view.control('skill-level-6-decrease').props.disabled, true)
  assert.equal(view.control('skill-level-6-increase').props.disabled, true)
  assert.equal(valueOf(view.control('skill-level-10')), 1)
  assert.equal(view.control('skill-level-10-increase').props.disabled, false)

  // Help text plainly states one skill gem summons one minion type with zero semicolons.
  const skillFieldset = view.nodes().find(n => n.props?.id === 'skill-gems-by-level')
  const fieldsetText = text(skillFieldset)
  assert.match(fieldsetText, /One skill gem summons one minion type/)
  assert.match(fieldsetText, /Lv6 unlimited · Lv10 ×1/)
  assert.doesNotMatch(fieldsetText, /Infinity|;/)

  // Step 2 summary and sidebar show "Lv6 unlimited · Lv10 ×1".
  const sidebarLink = view.control('sidebar-open-skill-inventory')
  assert.ok(sidebarLink)
  assert.match(text(sidebarLink), /Lv6 unlimited · Lv10 ×1/)
  const step2SummaryNode = view.nodes().find(n => n.type === 'details' && n.props?.['data-step'] === 'step2')?.children?.[0]
  assert.ok(step2SummaryNode)
  assert.match(text(step2SummaryNode), /Skill gems Lv6 unlimited · Lv10 ×1/)

  // Run worker response for restored unlimited setup.
  const req = workers.at(-1).request
  const result = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    overrides: {
      ...req.options.overrides,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['sniper', 'arsonist', 'frost-wraith'].includes(s.id) }])),
    },
  })
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })

  // Lineup card stat, detail, Sandbox, and Copy display unlimited usage cleanly with zero Infinity and zero semicolons.
  const skillStat = view.nodes().find(n => n.props?.['data-skill-inventory'])
  assert.ok(skillStat)
  assert.match(skillStat.props['data-skill-inventory'], /Lv6 unlimited \(\d+ used\) · Lv10 [01]\/1/)
  assert.doesNotMatch(text(skillStat), /Infinity|\/Infinity/)
  const skillDetail = view.nodes().find(n => n.props?.class === 'skill-inventory-detail')
  assert.match(text(skillDetail), /Lv6 unlimited \(\d+ used\) · Lv10 [01]\/1 \(\d+ total\)/)
  assert.doesNotMatch(text(skillDetail), /Infinity|of \d+ owned|;/)

  let copied = ''
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value } } } })
  t.after(() => { if (clipboardDescriptor) Object.defineProperty(globalThis, 'navigator', clipboardDescriptor); else delete globalThis.navigator })
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied, /Gems: \d+ skill gems \(Lv6 unlimited \(\d+ used\) · Lv10 [01]\/1/)
  assert.match(copied, /Skill gems owned: Lv6 unlimited · Lv10 ×1/)
  assert.doesNotMatch(copied, /Infinity|;/)

  // Load into Sandbox shows unlimited skill gem usage without Infinity.
  view.nodes().find(n => n.type === 'button' && n.props?.name === 'load-into-sandbox').props.onClick()
  const sandboxResult = view.nodes().find(n => n.props?.class === 'sandbox-result')
  assert.match(text(sandboxResult), /Lv6 unlimited \(\d+ used\)/)
  assert.doesNotMatch(text(sandboxResult), /Infinity/)

  // Toggling Lv6 Unlimited off switches cleanly to finite 1 (row remains), and toggling Lv10 (count 2 -> Unlimited -> 2) remembers finite count.
  lv6UnlimBtn.props.onClick()
  assert.equal(view.control('skill-level-6-unlimited').props['aria-pressed'], false)
  assert.equal(valueOf(view.control('skill-level-6')), 1, 'Toggling Unlimited off reverts cleanly to finite 1 without removing row')
  view.control('skill-level-10-increase').props.onClick()
  assert.equal(valueOf(view.control('skill-level-10')), 2)
  view.control('skill-level-10-unlimited').props.onClick()
  assert.equal(view.control('skill-level-10-unlimited').props['aria-pressed'], true)
  assert.equal(valueOf(view.control('skill-level-10')), '')
  view.control('skill-level-10-unlimited').props.onClick()
  assert.equal(view.control('skill-level-10-unlimited').props['aria-pressed'], false)
  assert.equal(valueOf(view.control('skill-level-10')), 2, 'Toggling Unlimited off restores previous finite count')

  // Typing a finite number directly while Unlimited switches cleanly to finite.
  view.control('skill-level-6-unlimited').props.onClick()
  assert.equal(view.control('skill-level-6-unlimited').props['aria-pressed'], true)
  view.control('skill-level-6').props.onInput({ currentTarget: { value: '3', valueAsNumber: 3, validity: { badInput: false } } })
  assert.equal(view.control('skill-level-6-unlimited').props['aria-pressed'], false)
  assert.equal(valueOf(view.control('skill-level-6')), 3)

  // Toggle Lv6 back to Unlimited, set Lv10 to 1, Save to localStorage, and verify JSON/YAML export + localStorage restore round-trip cleanly.
  view.control('skill-level-6-unlimited').props.onClick()
  view.control('skill-level-10-decrease').props.onClick()
  view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).skill_gems_by_level, { 6: 'unlimited', 10: 1 })

  const blobs = []
  t.mock.method(URL, 'createObjectURL', blob => { blobs.push(blob); return 'blob:planning' })
  t.mock.method(URL, 'revokeObjectURL', () => {})
  const previousDocument = globalThis.document
  globalThis.document = { createElement: () => ({ click() {} }) }
  t.after(() => { if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument })
  for (const format of ['json', 'yaml']) {
    await view.control(`export-planning-${format}`).props.onClick()
    const parsed = parse(await blobs.at(-1).text())
    assert.deepEqual(parsed.skill_gems_by_level, { 6: 'unlimited', 10: 1 })
    assert.equal(normalizeMinionPlanning(journal, research, parsed).resources.skillGemsByLevel[5], Infinity)
    assert.equal(normalizeMinionPlanning(journal, research, parsed).resources.skillGemsByLevel[9], 1)
  }

  // Clear button restores default blank Lv 1–5 rows and shows blank help text plainly stating one skill gem summons one minion type.
  view.control('clear-skill-inventory').props.onClick()
  const clearedRows = view.nodes().filter(n => n.props?.['data-skill-level'] !== undefined)
  assert.deepEqual(clearedRows.map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5])
  for (const level of [1, 2, 3, 4, 5]) assert.equal(valueOf(view.control(`skill-level-${level}`)), '')
  assertAbsent(view.control('clear-skill-inventory'))
  assertAbsent(view.control('sidebar-open-skill-inventory'))
  const blankFieldsetText = text(view.nodes().find(n => n.props?.id === 'skill-gems-by-level'))
  assert.match(blankFieldsetText, /One skill gem summons one minion type/)
  assert.doesNotMatch(blankFieldsetText, /;/)

  // Hide a default row, add a blank extra row (Lv 8), restore { 6: 'unlimited', 10: 1 }, and SAVE while that session state is active:
  // session-only hidden defaults and blank extra rows must NOT persist across reloads, while finite & Unlimited counts survive.
  view.control('skill-level-1-remove').props.onClick()
  view.control('skill-level-add-select').props.onChange({ currentTarget: { value: '6' } })
  view.control('skill-level-add').props.onClick()
  view.control('skill-level-6-unlimited').props.onClick()
  view.control('skill-level-add-select').props.onChange({ currentTarget: { value: '8' } })
  view.control('skill-level-add').props.onClick()
  view.control('skill-level-8').props.onInput(inputEvent(''))
  view.control('skill-level-add-select').props.onChange({ currentTarget: { value: '10' } })
  view.control('skill-level-add').props.onClick()
  assert.deepEqual(view.nodes().filter(n => n.props?.['data-skill-level'] !== undefined).map(n => n.props['data-skill-level']), [2, 3, 4, 5, 6, 8, 10])
  items.delete(savedInputsKey)
  assert.equal(items.has(savedInputsKey), false, 'Cleared prior saved key before second Save')
  view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).skill_gems_by_level, { 6: 'unlimited', 10: 1 }, 'Saving with hidden Lv 1 and blank extra Lv 8 writes a fresh payload with only configured counts')

  // Restoring from saved localStorage (without URL params) reloads { 6: 'unlimited', 10: 1 } cleanly with defaults Lv 1–5 restored and blank extra Lv 8 gone.
  const restoreAddress = browserAddress(t, '')
  const restored = await clientView(t, ControlledWorker, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.deepEqual(restored.nodes().filter(n => n.props?.['data-skill-level'] !== undefined).map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5, 6, 10])
  assert.equal(restored.control('skill-level-6-unlimited').props['aria-pressed'], true)
  assert.equal(valueOf(restored.control('skill-level-10')), 1)
  assertAbsent(restored.control('skill-level-8'))
  assert.ok(Array.isArray(address.replaced) && Array.isArray(restoreAddress.replaced))
  restored.dispose()

  // Clear localStorage so the shared URL (?v=1&skinv=6xinf,10x1) MUST hydrate strictly from URL params (not storage fallback).
  items.clear()
  browserAddress(t, '?v=1&skinv=6xinf,10x1')
  const sharedRestored = await clientView(t, ControlledWorker, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.deepEqual(sharedRestored.nodes().filter(n => n.props?.['data-skill-level'] !== undefined).map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5, 6, 10])
  assert.equal(sharedRestored.control('skill-level-6-unlimited').props['aria-pressed'], true)
  assert.equal(valueOf(sharedRestored.control('skill-level-10')), 1)
  assertAbsent(sharedRestored.control('skill-level-8'))
  sharedRestored.dispose()
  view.dispose()
})

test('Custom Target armour override honours 5,000 Armour on active level in AreaPowerDrawer and discrete Results order while labelling table Armour on other levels with zero semicolons', async t => {
  browserStorage(t)
  browserAddress(t, '')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }
  const view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))

  // Enter Target level 38 and custom Target armour 5000 via the planning inputs and submit Compare.
  view.control('enemy-level').props.onInput(inputEvent('38'))
  view.control('enemy-armour').props.onInput(inputEvent('5000'))
  view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning').props.onSubmit({ preventDefault() {}, submitter: { name: 'compare-inputs' } })

  const req = workers.at(-1).request
  assert.equal(req.options.overrides.target.level, 38)
  assert.equal(req.options.overrides.target.armour, 5000)

  const result = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    overrides: {
      ...req.options.overrides,
      spirit: 100,
      effective_level: 10,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' || s.id === 'frost-mage' }])),
    },
  })
  assert.equal(result.target.level, 38)
  assert.equal(result.target.armourSource, 'supplied')
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })
  const requestCountBefore = requests.length

  // Open AreaPowerDrawer on a Physical Sniper lineup (or first card) and verify active L38 displays custom 5,000 Armour matching card Boss DPS.
  const sniperRowIndex = result.rows.findIndex(r => r.candidate.allocations.some(a => a.group === 'sniper'))
  assert.ok(sniperRowIndex >= 0, 'At least one ranked lineup includes Physical Sniper')
  const sniperRow = result.rows[sniperRowIndex]
  const drawers = () => view.nodes().filter(n => n.type === 'details' && n.props?.class === 'area-power-drawer')
  const sniperDrawer = drawers()[sniperRowIndex]
  sniperDrawer.props.onToggle({ currentTarget: { open: true } })

  const fmtWhole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
  const expectedBossDps = fmtWhole.format(sniperRow.candidate.metrics.damage.singleTarget)
  const activeText = text(sniperDrawer)
  assert.match(activeText, /Area level 38/)
  assert.match(activeText, /Custom Target armour 5,000 \(active level\)/)
  assert.match(activeText, new RegExp(`Single-target DPS at this level ${expectedBossDps.replace(/,/g, ',')}`))
  assert.match(activeText, /Using your custom Target armour \(5,000\) on active level L38 to match Boss DPS\. Other area levels and the L1–85 Rare summary use table Armour\./)
  assert.doesNotMatch(activeText, /;/)

  // Stepping AreaPowerDrawer to L39 uses table Armour and displays the active-level override note.
  const levelSlider = view.control('area-power-level-slider')
  levelSlider.props.onInput(inputEvent('39'))
  assert.equal(requests.length, requestCountBefore, 'Stepping AreaPowerDrawer level never reruns the worker')
  const l39Text = text(sniperDrawer)
  const expectedL39Armour = fmtWhole.format(campaignTarget(39).enemy_armour)
  assert.match(l39Text, /Area level 39/)
  assert.match(l39Text, new RegExp(`Armour ${expectedL39Armour} \\(table Armour for this area level\\)`))
  assert.match(l39Text, /Using table Armour for this area level\. Your custom Target armour \(5,000\) applies only to active level L38\./)
  assert.doesNotMatch(l39Text, /;/)

  // Step 3 opt-in discrete Results order evaluates at L38 with custom 5,000 Armour.
  const orderSelect = view.control('results-order')
  for (const [mode, rarity] of [['discreteNormal', 'normal'], ['discreteRare', 'rare']]) {
    orderSelect.props.onChange({ currentTarget: { value: mode } })
    assert.equal(requests.length, requestCountBefore)
    const orderBar = view.nodes().find(n => n.props?.class === 'results-order-bar')
    assert.match(text(orderBar), /area level 38 with custom Target armour 5,000/)
    assert.doesNotMatch(text(orderBar), /;/)

    const armyList = view.nodes().find(n => n.props?.id === 'generated-minion-options')
    const cards = (armyList?.children ?? []).filter(n => n.type === 'article' && n.props?.['data-candidate-id'])
    const expectedIds = [...result.rows]
      .map((row, idx) => ({
        id: row.candidate.id,
        idx,
        t: estimateAreaCadence(
          { units: row.candidate.units, assumptions: result.assumptions, extraShield: result.snapshot.resources.extraShield, overrideArmour: 5000 },
          38,
        ).byRarity[rarity].discreteSeconds ?? Infinity,
      }))
      .sort((a, b) => (a.t !== b.t ? a.t - b.t : a.idx - b.idx))
      .map(entry => entry.id)
    assert.deepEqual(cards.map(c => c.props['data-candidate-id']), expectedIds, `${mode} order matches L38 cadence with 5,000 override Armour`)

    // Confirm the sniper card chip shows the exact 5,000-Armour effective DPS (not table-Armour effective DPS).
    const sniperCard = cards.find(c => c.props['data-candidate-id'] === sniperRow.candidate.id)
    const overrideEffDps = Math.round(estimateAreaCadence(
      { units: sniperRow.candidate.units, assumptions: result.assumptions, extraShield: result.snapshot.resources.extraShield, overrideArmour: 5000 },
      38,
    ).byRarity[rarity].effectiveDpsAfterOverkill)
    const tableEffDps = Math.round(estimateAreaCadence(
      { units: sniperRow.candidate.units, assumptions: result.assumptions, extraShield: result.snapshot.resources.extraShield },
      38,
    ).byRarity[rarity].effectiveDpsAfterOverkill)
    assert.notEqual(overrideEffDps, tableEffDps, 'Custom 5,000 Armour materially changes Sniper discrete eff DPS vs L38 table Armour')
    assert.match(text(sniperCard), new RegExp(`${fmtWhole.format(overrideEffDps)} eff DPS`))
    assert.doesNotMatch(text(sniperCard), /;/)
  }

  // Clearing custom Target armour submits a fresh search without target.armour and restores clean table-Armour labels with no override note.
  view.control('enemy-armour').props.onInput(inputEvent(''))
  view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning').props.onSubmit({ preventDefault() {}, submitter: { name: 'compare-inputs' } })
  const cleanReq = workers.at(-1).request
  assert.equal(cleanReq.options.overrides.target?.armour, undefined)
  const cleanResult = compareMinionOptions(cleanReq.journal, cleanReq.research, {
    ...cleanReq.options,
    overrides: {
      ...cleanReq.options.overrides,
      spirit: 100,
      effective_level: 10,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' || s.id === 'frost-mage' }])),
    },
  })
  assert.equal(cleanResult.target.armourSource, 'table')
  workers.at(-1).onmessage({ data: { result: cleanResult, requestId: cleanReq.requestId } })
  const cleanDrawer = drawers()[0]
  cleanDrawer.props.onToggle({ currentTarget: { open: true } })
  const cleanText = text(cleanDrawer)
  assert.doesNotMatch(cleanText, /Custom Target armour/)
  assert.doesNotMatch(cleanText, /table Armour for this area level/)
  assert.doesNotMatch(cleanText, /;/)

  view.dispose()
})

test('Absolute Power headline, limiter, relative Score label, confidence link, live threshold sync, and Highest Power level sort work with zero worker round-trips and zero semicolons', async t => {
  browserStorage(t)
  browserAddress(t, '')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }
  const view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  const req = workers.at(-1).request
  // Use Stoic (free_warriors_from_sceptre: 0) at L7 100sp so ranked cards include BOTH damage-limited and holding-limited lineups
  // AND Highest Power level genuinely re-orders against Score order.
  const result = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    overrides: {
      ...req.options.overrides,
      spirit: 100,
      free_warriors_from_sceptre: 0,
      effective_level: 7,
    },
  })
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })
  const requestCountBefore = requests.length

  const armyList = () => view.nodes().find(n => n.props?.id === 'generated-minion-options')
  const cards = () => (armyList()?.children ?? []).filter(n => n.type === 'article' && n.props?.['data-candidate-id'])
  const cardIds = () => cards().map(n => n.props['data-candidate-id'])
  const defaultIds = result.rows.map(r => r.candidate.id)
  const initialCardById = new Map(cards().map(c => [c.props['data-candidate-id'], c]))
  const scoreIndexById = new Map(result.rows.map((r, i) => [r.candidate.id, i]))

  // 1. Every ranked card renders Power: area level N, a limiter, relative Score label, tooltip with both thresholds/defaults, and low-medium confidence link.
  const powerBars = () => view.nodes().filter(n => n.type === 'div' && n.props?.class === 'power-headline-bar')
  assert.equal(powerBars().length, result.rows.length, 'Every ranked card renders a Power headline bar')
  const limitersSeen = new Set()
  for (const card of cards()) {
    const cardText = text(card)
    assert.match(cardText, /Power: (?:area level \d+\+?|below area level 1)/, 'Card renders Power headline')
    assert.match(cardText, /limited by (?:damage|holding|damage and holding)/, 'Card renders Power limiter')
    assert.match(cardText, /vs the best option for these inputs/, 'Card labels relative Score clearly')
    assert.match(cardText, /Low-medium confidence: monster DPS assumption/, 'Card surfaces low-medium confidence monster DPS notice')
    assert.doesNotMatch(cardText, /;|can handle/i, 'Card copy has zero semicolons and no survivability claims')
  }
  for (const bar of powerBars()) {
    limitersSeen.add(bar.props['data-power-limiter'])
    const tip = String(bar.props.title ?? '')
    assert.match(tip, /Rare ≤ 5s, default 5s/, 'Tooltip shows Rare kill threshold and default')
    assert.match(tip, /hold ≥ 30s, default 30s/, 'Tooltip shows Hold threshold and default')
    assert.match(tip, /Low-medium confidence: monster DPS assumption/, 'Tooltip explains low-medium confidence monster DPS assumption')
    assert.doesNotMatch(tip, /;|can handle/i)
  }
  assert.ok(limitersSeen.has('damage') && limitersSeen.has('holding'), 'Default Stoic L7 lineups include both damage-limited and holding-limited cards')

  const confidenceLinks = view.nodes().filter(n => n.type === 'a' && n.props?.class === 'power-confidence-link')
  assert.equal(confidenceLinks.length, result.rows.length)
  assert.equal(confidenceLinks[0].props.href, '#faq-area-power', 'Confidence link points to #faq-area-power')
  const faqSource = readFileSync(new URL('./src/FaqSection.tsx', import.meta.url), 'utf8')
  assert.match(faqSource, /id: 'faq-area-power'/, '#faq-area-power target exists in FaqSection')
  assert.match(faqSource, /Low-medium confidence monster DPS assumption/, '#faq-area-power explains the monster DPS assumption')

  // 2. Step 3 Results order defaults to Score, offers Highest Power level right next to Score, and re-orders cleanly while preserving Score rank badges and DOM nodes.
  const orderSelect = view.control('results-order')
  assert.equal(orderSelect.props.value, 'score')
  const optionValues = orderSelect.children.filter(c => c?.type === 'option').map(o => o.props.value)
  assert.deepEqual(optionValues, ['score', 'power', 'discreteNormal', 'discreteRare'], 'Highest Power level appears right next to Score (default)')

  const expectedPowerIds = (rareSec, holdSec) => [...result.rows]
    .map((row, idx) => ({
      id: row.candidate.id,
      idx,
      power: summarizePowerLevel(
        { units: row.candidate.units, assumptions: result.assumptions, extraShield: result.snapshot.resources.extraShield },
        { rareKillThresholdSeconds: rareSec, holdThresholdSeconds: holdSec },
        row.capacity.available,
      ),
    }))
    .sort((a, b) => comparePowerLevels(a.power, b.power) || (a.idx - b.idx))
    .map(entry => entry.id)

  orderSelect.props.onChange({ currentTarget: { value: 'power' } })
  assert.equal(requests.length, requestCountBefore, 'Sorting by Highest Power level never reruns the worker')
  assert.deepEqual(cardIds(), expectedPowerIds(5, 30), 'Highest Power level order matches comparePowerLevels + Score rank tie-break')
  assert.notDeepEqual(cardIds(), defaultIds, 'Highest Power level genuinely re-orders Stoic L7 lineups vs Score order')
  for (const card of cards()) {
    const id = card.props['data-candidate-id']
    assertSameNode(card, initialCardById.get(id), 'Power sort moves existing card nodes without remounting')
    const scoreIdx = scoreIndexById.get(id)
    assert.equal(Boolean(card.props.classList?.['top-scored']), scoreIdx === 0)
    assert.ok(text(card).includes(`#${String(scoreIdx + 1).padStart(2, '0')}`), 'Preserves original Score rank badge')
  }
  const orderBar = view.nodes().find(n => n.props?.class === 'results-order-bar')
  assert.match(text(orderBar), /Re-orders these top \d+ lineups by highest Power level/)
  assert.doesNotMatch(text(orderBar), /;|can handle/i)

  // 3. Editing Rare kill-time and Minion hold thresholds via toolbar updates EVERY card, Power sort, and synced AreaPowerDrawer with ZERO worker round-trips.
  const firstDrawer = view.nodes().find(n => n.type === 'details' && n.props?.class === 'area-power-drawer')
  firstDrawer.props.onToggle({ currentTarget: { open: true } })
  const rareToolbarInput = view.control('power-rare-threshold')
  const holdToolbarInput = view.control('power-hold-threshold')
  assert.ok(rareToolbarInput && holdToolbarInput)
  rareToolbarInput.props.onInput(inputEvent('15'))
  holdToolbarInput.props.onInput(inputEvent('25'))
  assert.equal(requests.length, requestCountBefore, 'Editing toolbar thresholds never reruns the worker')
  assert.deepEqual(cardIds(), expectedPowerIds(15, 25), 'Editing thresholds re-sorts Power order live')
  assert.match(String(powerBars()[0].props.title), /Rare ≤ 15s, default 5s/)
  assert.match(String(powerBars()[0].props.title), /hold ≥ 25s, default 30s/)
  const syncedDrawerText = text(firstDrawer)
  assert.match(syncedDrawerText, /Kills a Rare in under 15 s up to area level/)
  assert.match(syncedDrawerText, /Holds at least 25 s up to area level/)
  assert.doesNotMatch(syncedDrawerText, /;|can handle/i)

  // 4. Editing Hold threshold inside AreaPowerDrawer syncs back to toolbar and all cards with zero worker round-trips.
  const drawerHoldInput = view.control('area-power-hold-threshold')
  assert.ok(drawerHoldInput)
  drawerHoldInput.props.onInput(inputEvent('20'))
  assert.equal(requests.length, requestCountBefore)
  assert.equal(holdToolbarInput.props.value, '20')
  assert.match(String(powerBars()[0].props.title), /hold ≥ 20s, default 30s/)

  // 5. Loading #1 into Custom Army Sandbox also displays a live-synced Power headline bar.
  view.nodes().find(n => n.type === 'button' && n.props?.name === 'load-into-sandbox').props.onClick()
  assert.equal(powerBars().length, result.rows.length + 1, 'Feasible Custom Army Sandbox also renders Power headline bar')

  // Switching back to Score restores default order cleanly.
  orderSelect.props.onChange({ currentTarget: { value: 'score' } })
  assert.equal(requests.length, requestCountBefore)
  assert.deepEqual(cardIds(), defaultIds)

  view.dispose()
})

test('Ascendancy (optional) Infernalist drawer, scored/unscored toggles, Clear, Reset, Save, Share URL, card display, and Copy text work with zero semicolons', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t, '')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const drawer = () => view.nodes().find(n => n.type === 'details' && n.props?.class?.includes('ascendancy-drawer'))
  const step0Badge = () => text(view.nodes().find(n => n.props?.['data-ascendancy-badge'] !== undefined))
  const selectAsc = value => view.control('ascendancy-class').props.onChange({ currentTarget: { value: value === 'none' ? '' : value } })

  // Default Not ascended yet with no node drawer and no Clear button.
  assert.equal(view.control('ascendancy-class').props.value, '')
  assert.equal(step0Badge(), 'Not ascended yet')
  assertAbsent(drawer(), 'Node drawer is hidden when Not ascended yet')
  assertAbsent(view.control('clear-ascendancy'))
  assert.equal(requests.at(-1).options.overrides.ascendancy, undefined)

  // Select Infernalist and verify scored toggles, already-modeled callout, and unscored toggles.
  selectAsc('infernalist')
  assert.equal(view.control('ascendancy-class').props.value, 'infernalist')
  assert.equal(step0Badge(), 'Witch · Infernalist')
  assert.ok(drawer(), 'Infernalist nodes drawer renders in Step 0')
  assert.equal(text(drawer().children[0]), 'Infernalist nodes')
  assert.match(text(drawer()), /Beidat's Will.*Loyal Hellhound.*Loyal Pack/)
  assert.ok(view.control('clear-ascendancy'), 'Clear button appears when Infernalist is active')

  // Toggle scored + unscored nodes.
  view.control('ascendancy-minion-damage').props.onChange({ currentTarget: { checked: true } })
  view.control('ascendancy-minion-life').props.onChange({ currentTarget: { checked: true } })
  view.control('ascendancy-vassal-of-ktash').props.onChange({ currentTarget: { checked: true } })
  view.control('ascendancy-infernal-covenant').props.onChange({ currentTarget: { checked: true } })
  view.control('ascendancy-minion-revive-speed').props.onChange({ currentTarget: { checked: true } })
  assert.equal(text(drawer().children[0]), 'Infernalist nodes · +15% Dmg · +12% Life · 3 unscored')
  assert.doesNotMatch(text(drawer()), /;/)

  // Save + Compare sends normalized ascendancy, updates URL with asc, and persists to localStorage.
  submit(true)
  assert.deepEqual(requests.at(-1).options.overrides.ascendancy, {
    class: 'infernalist',
    minion_damage_node: true,
    minion_life_node: true,
    vassal_of_ktash: true,
    infernal_covenant: true,
    minion_revive_speed: true,
  })
  assert.equal(address.location.search, '?v=4&asc=inf.dmg.life.ktash.cov.rev')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).ascendancy, {
    class: 'infernalist',
    minion_damage_node: true,
    minion_life_node: true,
    vassal_of_ktash: true,
    infernal_covenant: true,
    minion_revive_speed: true,
  })

  // Render worker result and check card scored/unscored lines + Copy text (zero semicolons).
  const req = workers.at(-1).request
  const result = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    overrides: {
      ...req.options.overrides,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' || s.id === 'sniper' }])),
    },
  })
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })
  const ascDetailNodes = view.nodes().filter(n => n.props?.class === 'ascendancy-detail')
  const ascUnscoredNodes = view.nodes().filter(n => n.props?.class === 'ascendancy-unscored-detail')
  assert.equal(ascDetailNodes.length, result.rows.length)
  assert.equal(ascUnscoredNodes.length, result.rows.length)
  assert.match(text(ascDetailNodes[0]), /Ascendancy: Infernalist: \+15% increased Minion Damage · \+12% increased Minion max Life/)
  assert.match(text(ascUnscoredNodes[0]), /Unscored Infernalist nodes: Vassal of K'Tash \(Demon Magus\).*Infernal Covenant.*Minion Revive Speed/)
  assert.doesNotMatch(text(ascDetailNodes[0]), /;/)
  assert.doesNotMatch(text(ascUnscoredNodes[0]), /;/)

  let copied = ''
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value } } } })
  t.after(() => { if (clipboardDescriptor) Object.defineProperty(globalThis, 'navigator', clipboardDescriptor); else delete globalThis.navigator })
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied, /Ascendancy: Infernalist: \+15% increased Minion Damage · \+12% increased Minion max Life/)
  assert.match(copied, /Unscored Infernalist nodes: Vassal of K'Tash/)
  assert.doesNotMatch(copied, /;/)

  // Reload from localStorage restores Infernalist class and all toggled nodes.
  view.dispose()
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  assert.equal(view.control('ascendancy-class').props.value, 'infernalist')
  assert.equal(view.control('ascendancy-minion-damage').props.checked, true)
  assert.equal(view.control('ascendancy-minion-life').props.checked, true)
  assert.equal(view.control('ascendancy-vassal-of-ktash').props.checked, true)
  assert.equal(view.control('ascendancy-infernal-covenant').props.checked, true)
  assert.equal(view.control('ascendancy-minion-revive-speed').props.checked, true)

  // Clear ascendancy resets cleanly back to Not ascended yet.
  view.control('clear-ascendancy').props.onClick()
  assert.equal(view.control('ascendancy-class').props.value, '')
  assertAbsent(drawer())
  assertAbsent(view.control('clear-ascendancy'))
  submit(false)
  assert.equal(requests.at(-1).options.overrides.ascendancy, undefined)

  // Loading a share URL with asc restores Infernalist cleanly, and Reset clears it.
  view.dispose()
  address.location.search = '?v=1&asc=inf.dmg.rev'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  assert.equal(view.control('ascendancy-class').props.value, 'infernalist')
  assert.equal(view.control('ascendancy-minion-damage').props.checked, true)
  assert.equal(view.control('ascendancy-minion-life').props.checked, false)
  assert.equal(view.control('ascendancy-minion-revive-speed').props.checked, true)
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(view.control('ascendancy-class').props.value, '')
  assert.equal(requests.at(-1).options.overrides.ascendancy, undefined)
  view.dispose()
})

test('Ascendancy (optional) Lich drawer, explicit uptime presets, Blackened Heart Max Mana readout, unscored toggles, Clear, Reset, Save, Share URL, card display, and Copy text work with zero semicolons', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t, '')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const drawer = () => view.nodes().find(n => n.type === 'details' && n.props?.class?.includes('ascendancy-drawer'))
  const selectAsc = value => view.control('ascendancy-class').props.onChange({ currentTarget: { value: value === 'none' ? '' : value } })

  // Select Lich alongside Not ascended yet and Infernalist.
  assert.equal(view.control('ascendancy-class').props.value, '')
  selectAsc('lich')
  assert.equal(view.control('ascendancy-class').props.value, 'lich')
  assert.equal(text(drawer().children[0]), 'Lich nodes')
  assert.ok(view.control('clear-ascendancy'), 'Clear button appears when Lich is active')

  // Toggle Necromantic Conduit: uptime defaults to 0% with explicit prompt (never assumed 100%).
  view.control('ascendancy-necromantic-conduit').props.onChange({ currentTarget: { checked: true } })
  assert.equal(text(drawer().children[0]), 'Lich nodes · Unholy Might 0%')
  assert.match(text(drawer()), /Uptime is 0%/)
  assert.match(text(drawer()), /Above Low Mana \(35%\) and in Presence — explicit user input, never assumed/)

  // Toggle Blackened Heart while uptime is 0%: shows inactive warning and live readout.
  view.control('ascendancy-blackened-heart').props.onChange({ currentTarget: { checked: true } })
  assert.match(text(drawer()), /Blackened Heart applies only when Necromantic Conduit is active with uptime above 0%/)
  view.control('ascendancy-max-mana').props.onInput(inputEvent('1200'))
  assert.match(text(drawer()), /\+48% magnitude → \+44\.4% Extra Chaos at 100% uptime/)

  // Click 75% preset, then enter 80% directly, and toggle unscored Lich nodes.
  view.control('ascendancy-nc-uptime-75').props.onClick()
  assert.equal(text(drawer().children[0]), 'Lich nodes · +33.3% Chaos (75%)')
  view.control('ascendancy-necromantic-conduit-uptime').props.onInput(inputEvent('80'))
  view.control('ascendancy-rupture-the-soul').props.onChange({ currentTarget: { checked: true } })
  view.control('ascendancy-incessant-cacophony').props.onChange({ currentTarget: { checked: true } })
  view.control('ascendancy-crystalline-phylactery').props.onChange({ currentTarget: { checked: true } })
  assert.equal(text(drawer().children[0]), 'Lich nodes · +35.52% Chaos (80%) · 3 unscored')
  assert.doesNotMatch(text(drawer()), /;/)

  // Save + Compare sends normalized Lich ascendancy, updates URL with asc, and persists to localStorage.
  submit(true)
  assert.deepEqual(requests.at(-1).options.overrides.ascendancy, {
    class: 'lich',
    necromantic_conduit: true,
    necromantic_conduit_uptime: 0.8,
    blackened_heart: true,
    max_mana: 1200,
    rupture_the_soul: true,
    incessant_cacophony: true,
    crystalline_phylactery: true,
  })
  assert.equal(address.location.search, '?v=4&asc=lich.nc.u80.bh.m1200.rts.ic.cp')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).ascendancy, {
    class: 'lich',
    necromantic_conduit: true,
    necromantic_conduit_uptime: 0.8,
    blackened_heart: true,
    max_mana: 1200,
    rupture_the_soul: true,
    incessant_cacophony: true,
    crystalline_phylactery: true,
  })

  // Render worker result and check card scored/unscored lines + Copy text (zero semicolons).
  const req = workers.at(-1).request
  const result = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    overrides: {
      ...req.options.overrides,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' || s.id === 'sniper' }])),
    },
  })
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })
  const ascDetailNodes = view.nodes().filter(n => n.props?.class === 'ascendancy-detail')
  const ascUnscoredNodes = view.nodes().filter(n => n.props?.class === 'ascendancy-unscored-detail')
  assert.equal(ascDetailNodes.length, result.rows.length)
  assert.equal(ascUnscoredNodes.length, result.rows.length)
  assert.match(text(ascDetailNodes[0]), /Ascendancy: Lich · Unholy Might \+35\.52% Extra Chaos \(80% uptime/)
  assert.match(text(ascUnscoredNodes[0]), /Unscored Lich nodes: Rupture the Soul.*Incessant Cacophony.*Crystalline Phylactery/)
  assert.doesNotMatch(text(ascDetailNodes[0]), /;/)
  assert.doesNotMatch(text(ascUnscoredNodes[0]), /;/)

  let copied = ''
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value } } } })
  t.after(() => { if (clipboardDescriptor) Object.defineProperty(globalThis, 'navigator', clipboardDescriptor); else delete globalThis.navigator })
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied, /Ascendancy: Lich · Unholy Might \+35\.52% Extra Chaos \(80% uptime/)
  assert.match(copied, /Unscored Lich nodes: Rupture the Soul/)
  assert.doesNotMatch(copied, /;/)

  // Reload from localStorage restores Lich class, uptime, Max Mana, and unscored toggles.
  view.dispose()
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  assert.equal(view.control('ascendancy-class').props.value, 'lich')
  assert.equal(view.control('ascendancy-necromantic-conduit').props.checked, true)
  assert.equal(view.control('ascendancy-blackened-heart').props.checked, true)
  assert.equal(view.control('ascendancy-rupture-the-soul').props.checked, true)
  assert.equal(view.control('ascendancy-incessant-cacophony').props.checked, true)
  assert.equal(view.control('ascendancy-crystalline-phylactery').props.checked, true)

  // Clear ascendancy resets cleanly back to Not ascended yet.
  view.control('clear-ascendancy').props.onClick()
  assert.equal(view.control('ascendancy-class').props.value, '')
  assertAbsent(drawer())
  assertAbsent(view.control('clear-ascendancy'))
  submit(false)
  assert.equal(requests.at(-1).options.overrides.ascendancy, undefined)

  // Loading a share URL with Lich asc restores Lich cleanly, and Reset clears it.
  view.dispose()
  address.location.search = '?v=1&asc=lich.nc.u50.bh.m1000.cp'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  assert.equal(view.control('ascendancy-class').props.value, 'lich')
  assert.equal(view.control('ascendancy-necromantic-conduit').props.checked, true)
  assert.equal(view.control('ascendancy-blackened-heart').props.checked, true)
  assert.equal(view.control('ascendancy-crystalline-phylactery').props.checked, true)
  assert.equal(text(drawer().children[0]), 'Lich nodes · +21% Chaos (50%) · 1 unscored')
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(view.control('ascendancy-class').props.value, '')
  assert.equal(requests.at(-1).options.overrides.ascendancy, undefined)
  view.dispose()
})

test('Support pool Exclude all, bare-lineup note, require_full_supports diagnostic, 2-support pick, localStorage, nosup=all share URL, and Minion pool Enable/Disable all', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t, '')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const supportPool = () => view.nodes().find(n => n.type === 'details' && n.props?.class?.includes('support-pool'))
  const step2Summary = () => text(view.nodes().find(n => n.type === 'details' && n.props?.['data-step'] === 'step2').children[0])
  const allSupports = research.planning_catalog.supports.map(s => s.name).sort()
  const supportCheckboxNames = new Set(allSupports.map(name => `support-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`))
  const supportCheckboxes = () => view.nodes().filter(n => n.type === 'input' && n.props?.type === 'checkbox' && supportCheckboxNames.has(n.props?.name))

  // Verify MinionPool already provides Enable all and Disable all.
  assert.ok(view.control('minion-pool-enable-all'), 'MinionPool already provides Enable all')
  assert.ok(view.control('minion-pool-disable-all'), 'MinionPool already provides Disable all')

  // Verify Exclude all sits right beside Select all in SupportPool actions.
  const actionsDiv = view.nodes().find(n => n.type === 'div' && n.props?.class === 'support-pool-actions')
  const actionButtonNames = actionsDiv.children.filter(c => c?.type === 'button').map(c => c.props.name)
  assert.equal(actionButtonNames[0], 'support-pool-select-all')
  assert.equal(actionButtonNames[1], 'support-pool-exclude-all')
  assert.equal(view.control('support-pool-select-all').props.disabled, true)
  assert.equal(view.control('support-pool-exclude-all').props.disabled, false)
  assert.equal(supportCheckboxes().length, allSupports.length)
  assert.ok(supportCheckboxes().every(cb => cb.props.checked === true))

  // Click Exclude all: disables Exclude all and Exclude utility, enables Select all, unchecks every checkbox, updates summaries.
  view.control('support-pool-exclude-all').props.onClick()
  assert.equal(view.control('support-pool-exclude-all').props.disabled, true)
  assert.equal(view.control('exclude-utility-supports').props.disabled, true)
  assert.equal(view.control('support-pool-select-all').props.disabled, false)
  assert.ok(supportCheckboxes().every(cb => cb.props.checked === false))
  assert.match(text(supportPool()), /0 of 42 supports · all excluded/)
  assert.match(step2Summary(), /all supports off/)
  assert.doesNotMatch(text(supportPool()), /;/)

  // Save + Compare: encodes compact nosup=all, saves all 37 excluded supports, and ranks bare lineups with bare note.
  submit(true)
  assert.deepEqual(requests.at(-1).options.overrides.excluded_supports, allSupports)
  assert.equal(address.location.search, '?v=4&nosup=all')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).excluded_supports, allSupports)

  const bareReq = workers.at(-1).request
  const bareResult = compareMinionOptions(bareReq.journal, bareReq.research, bareReq.options)
  assert.ok(bareResult.rows.length > 0, 'Partial mode with 0 allowed supports still ranks bare lineups')
  for (const row of bareResult.rows) {
    assert.ok(row.candidate.allocations.every(a => a.supports.length === 0), 'Every ranked bare lineup uses 0 supports')
  }
  workers.at(-1).onmessage({ data: { result: bareResult, requestId: bareReq.requestId } })
  const bareNoteNode = view.nodes().find(n => n.type === 'p' && text(n) === 'All supports are excluded. Lineups are ranked bare with no support gems.')
  assert.ok(bareNoteNode, 'Step 3 shows plain-English bare-lineup note when all supports are excluded')
  assert.doesNotMatch(text(bareNoteNode), /;/)

  // Turning on Require full support sets with all 37 supports excluded shows full-supports-pool diagnostic and hides bare note.
  view.control('require-full-supports').props.onChange({ currentTarget: { checked: true } })
  submit(false)
  const fullReq = workers.at(-1).request
  const fullResult = compareMinionOptions(fullReq.journal, fullReq.research, fullReq.options)
  assert.equal(fullResult.rows.length, 0)
  assert.ok(fullResult.diagnostics.some(d => d.code === 'full-supports-pool'))
  workers.at(-1).onmessage({ data: { result: fullResult, requestId: fullReq.requestId } })
  assert.equal(view.nodes().some(n => n.type === 'p' && text(n) === 'All supports are excluded. Lineups are ranked bare with no support gems.'), false)
  assert.ok(view.nodes().some(n => n.type === 'p' && n.props?.class?.includes('no-lineup-fix') && text(n).includes('too few supports are available in the support pool')))
  assert.ok(view.control('disable-full-supports'))

  // Turn off Require full support sets and tick 2 supports: re-enables Exclude all and ranks using only those 2 supports.
  view.control('require-full-supports').props.onChange({ currentTarget: { checked: false } })
  view.control('support-cold-attunement').props.onChange({ currentTarget: { checked: true } })
  view.control('support-rapid-casting-i').props.onChange({ currentTarget: { checked: true } })
  assert.equal(view.control('support-pool-exclude-all').props.disabled, false)
  assert.equal(view.control('support-pool-select-all').props.disabled, false)
  assert.match(text(supportPool()), /2 of 42 supports · 40 excluded/)
  submit(true)
  const twoAllowed = new Set(['Cold Attunement', 'Rapid Casting I'])
  const expectedExcluded34 = allSupports.filter(name => !twoAllowed.has(name))
  assert.deepEqual(requests.at(-1).options.overrides.excluded_supports, expectedExcluded34)
  assert.ok(!address.location.search.includes('nosup=all'))
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).excluded_supports, expectedExcluded34)
  const twoReq = workers.at(-1).request
  const twoResult = compareMinionOptions(twoReq.journal, twoReq.research, twoReq.options)
  assert.ok(twoResult.rows.length > 0)
  assert.ok(twoResult.rows.some(row => row.candidate.allocations.some(a => a.supports.length > 0)), 'Ticked supports are used in ranked lineups')
  for (const row of twoResult.rows) {
    assert.ok(row.candidate.allocations.every(a => a.supports.every(name => twoAllowed.has(name))), 'Only the 2 ticked supports may appear')
  }
  workers.at(-1).onmessage({ data: { result: twoResult, requestId: twoReq.requestId } })
  assert.equal(view.nodes().some(n => n.type === 'p' && text(n) === 'All supports are excluded. Lineups are ranked bare with no support gems.'), false)

  // Reload from localStorage restores the 35-excluded / 2-allowed setup cleanly.
  view.dispose()
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(view.control('support-cold-attunement').props.checked, true)
  assert.equal(view.control('support-rapid-casting-i').props.checked, true)
  assert.equal(supportCheckboxes().filter(cb => cb.props.checked).length, 2)
  assert.match(text(supportPool()), /2 of 42 supports · 40 excluded/)

  // Exclude all again, Save, and reload from localStorage: restores all 37 excluded cleanly.
  view.control('support-pool-exclude-all').props.onClick()
  submit(true)
  assert.equal(address.location.search, '?v=4&nosup=all')
  view.dispose()
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(view.control('support-pool-exclude-all').props.disabled, true)
  assert.equal(view.control('support-pool-select-all').props.disabled, false)
  assert.ok(supportCheckboxes().every(cb => cb.props.checked === false))
  assert.match(text(supportPool()), /0 of 42 supports · all excluded/)

  // Load ?v=1&nosup=all share URL: restores all excluded supports, legacy v=1 fw=2 default, and legacy Hound unlock.
  view.dispose()
  address.location.search = '?v=1&nosup=all'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(view.control('support-pool-exclude-all').props.disabled, true)
  assert.equal(view.control('support-pool-select-all').props.disabled, false)
  assert.ok(supportCheckboxes().every(cb => cb.props.checked === false))
  assert.match(text(supportPool()), /0 of 42 supports · all excluded/)
  assert.ok(view.control('hound-presence'), 'Legacy v=1 share URL keeps Infernal Hound available in MinionPool')
  assert.equal(view.control('hound-presence').props.checked, false)
  view.control('support-pool-select-all').props.onClick()
  assert.equal(view.control('support-pool-select-all').props.disabled, true)
  assert.equal(view.control('support-pool-exclude-all').props.disabled, false)
  assert.ok(supportCheckboxes().every(cb => cb.props.checked === true))
  assert.match(text(supportPool()), /All 42 supports/)
  submit(false)
  assert.equal(requests.at(-1).options.overrides.excluded_supports, undefined)
  assert.match(address.location.search, /^\?v=4&spirit=100&bonus=0&groups=/)

  // Load ?v=4&nosup=all share URL and test pin-preservation parity cleanly on v=4 default setup.
  view.dispose()
  address.location.search = '?v=4&nosup=all'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  view.control('support-pool-select-all').props.onClick()
  submit(false)
  assert.equal(address.location.search, '')

  // Pin-preservation parity: Exclude all preserves pinned minions and matches unticking all supports individually.
  const warriorPin = view.control('warrior-pin')
  warriorPin.props.onClick()
  assert.equal(warriorPin.props['aria-pressed'], true)
  view.control('support-pool-exclude-all').props.onClick()
  assert.equal(warriorPin.props['aria-pressed'], true, 'Exclude all does not clear pinned minions')
  submit(true)
  const bulkWithPin = JSON.parse(items.get(savedInputsKey))
  assert.deepEqual(bulkWithPin.required_groups, ['warrior'])
  assert.equal(bulkWithPin.excluded_supports.length, allSupports.length)
  assert.equal(address.location.search, '?v=4&pin=warrior&nosup=all')

  view.control('support-pool-select-all').props.onClick()
  submit(true)
  assert.equal(address.location.search, '?v=4&pin=warrior')
  assert.equal(JSON.parse(items.get(savedInputsKey)).excluded_supports, undefined)
  for (const name of allSupports) {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    view.control(`support-${slug}`).props.onChange({ currentTarget: { checked: false } })
  }
  submit(true)
  assert.equal(address.location.search, '?v=4&pin=warrior&nosup=all', 'Unticking all supports individually produces the same compact URL as Exclude all')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)), bulkWithPin, 'Exclude all matches unticking every support one by one')
  assert.equal(warriorPin.props['aria-pressed'], true)
  assert.equal(view.control('support-pool-exclude-all').props.disabled, true)
  view.dispose()
})

test('ranked card summary bar and Copy align with active Priority weights across all Priorities and Encounter metrics', async t => {
  const ssr = await views(t)
  const { copied } = browserAddress(t)
  const metricLabels = { averageDps: 'Avg DPS', singleTarget: 'Boss DPS', multipleMobs: 'Pack DPS' }

  for (const objective of ['balanced', 'dps', 'dpsControl', 'defensive']) {
    const weights = rankingObjectives[objective]
    for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) {
      const result = compareMinionOptions(defaultPublicJournal, research, { metric, objective, overrides: publicDefaultInputs })
      const html = render(() => ssr.GeneratedResults({ result }))
      const statLists = [...html.matchAll(/<dl class="generated-stats">([\s\S]*?)<\/dl>/g)].map(m => m[1])
      assert.equal(statLists.length, result.rows.length, `${objective}/${metric} renders one stat bar per card`)
      result.rows.forEach((row, i) => {
        const stats = statLists[i]
        assert.ok(stats.includes(`<span class="army-stat-unit">${metricLabels[metric]}</span>`), `${objective}/${metric} card ${i + 1} shows active DPS label`)
        if (weights.durability > 0) {
          assert.ok(stats.includes(`<strong>${Math.round(row.durabilityScore * 10) / 10}</strong><span class="army-stat-unit">/100 Durability</span>`), `${objective}/${metric} card ${i + 1} shows Durability chip`)
        } else {
          assert.doesNotMatch(stats, /\/100 Durability/, `${objective}/${metric} card ${i + 1} omits unscored Durability chip`)
        }
        if (weights.timelyControl > 0) {
          assert.ok(stats.includes(`<strong>${Math.round(row.controlScore * 10) / 10}</strong><span class="army-stat-unit">/100 Control</span>`), `${objective}/${metric} card ${i + 1} shows Control chip`)
        } else {
          assert.doesNotMatch(stats, /\/100 Control/, `${objective}/${metric} card ${i + 1} omits unscored Control chip`)
        }
        assert.doesNotMatch(stats, /Safety|Protection|;/, `${objective}/${metric} card ${i + 1} omits Safety/Protection/semicolons`)
      })
      // Theorycrafter details always retain full raw breakdowns regardless of Priority.
      const theorycrafterBlocks = [...html.matchAll(/<details class="theorycrafter-details"[^>]*>([\s\S]*?)<\/details>/g)].map(m => m[1])
      assert.equal(theorycrafterBlocks.length, result.rows.length)
      for (const body of theorycrafterBlocks) {
        assert.match(body, /Raw minion HP pool/)
        assert.match(body, /Available minion HP pool/)
        assert.match(body, /Timely control/)
        assert.match(body, /DPS \/ Durability scores/)
      }
      // Copy omits legacy Safety and matches active Priority breakdown with zero semicolons.
      const client = await clientView(t, undefined, 'default', {}, v => v.GeneratedResults({ result }))
      await client.nodes().find(n => n.props?.name === 'copy-combination').props.onClick()
      client.dispose()
      const textOut = copied.at(-1)
      assert.doesNotMatch(textOut, /\bSafety\b/, `${objective}/${metric} Copy omits legacy Safety`)
      assert.doesNotMatch(textOut, /;/, `${objective}/${metric} Copy has zero semicolons`)
      assert.ok(textOut.includes(fitBreakdownLine(result.rows[0], objective)), `${objective}/${metric} Copy includes active Priority formula`)
      assert.ok(textOut.includes(`Score: ${Math.round(result.rows[0].fitScore * 10) / 10}/100 (relative)`), `${objective}/${metric} Copy shows relative Score`)
    }
  }
})

test('CustomArmySandbox aligns First Freeze with active Encounter metric and renders Armour Break when active', async t => {
  const decimalFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
  const mountWithResult = async result => {
    const workers = []
    const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request } terminate() {} }
    const client = await clientView(t, WorkerClass)
    const worker = workers.at(-1)
    worker.onmessage({ data: { result, requestId: worker.request.requestId } })
    return client
  }

  for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) {
    const result = compareMinionOptions(defaultPublicJournal, research, { metric, objective: 'dpsControl', overrides: publicDefaultInputs })
    const client = await mountWithResult(result)
    client.control('sandbox-load-top').props.onClick()
    const sandboxResult = client.nodes().find(n => n.props?.class === 'sandbox-result')
    const bossTile = client.nodes().find(n => n.props?.class === 'sandbox-first-freeze-boss')
    const packTile = client.nodes().find(n => n.props?.class === 'sandbox-first-freeze-pack')
    const top = result.rows[0]
    const expectedBoss = `~${decimalFmt.format(top.firstFreeze.seconds)}s`
    const expectedPack = `~${decimalFmt.format(top.freezeControl.multipleMobs.firstFreeze.seconds)}s`

    if (metric === 'singleTarget') {
      assert.ok(bossTile, 'singleTarget Sandbox shows Boss First Freeze')
      assertAbsent(packTile, 'singleTarget Sandbox omits Pack First Freeze')
      assert.ok(text(bossTile).includes('Boss First Freeze') && text(bossTile).includes(expectedBoss) && text(bossTile).includes('Same as #1'))
    } else if (metric === 'multipleMobs') {
      assertAbsent(bossTile, 'multipleMobs Sandbox omits Boss First Freeze')
      assert.ok(packTile, 'multipleMobs Sandbox shows Pack First Freeze')
      assert.ok(text(packTile).includes('Pack First Freeze') && text(packTile).includes(expectedPack) && text(packTile).includes('Same as #1'))
      assert.notEqual(expectedPack, expectedBoss, 'Pack First Freeze time differs from Boss First Freeze time')
    } else {
      assert.ok(bossTile && packTile, 'averageDps Sandbox shows both Boss and Pack First Freeze')
      assert.ok(text(bossTile).includes('Boss First Freeze') && text(bossTile).includes(expectedBoss) && text(bossTile).includes('Same as #1'))
      assert.ok(text(packTile).includes('Pack First Freeze') && text(packTile).includes(expectedPack) && text(packTile).includes('Same as #1'))
    }
    // Non-Armour-Break default army omits Armour Break cleanly.
    assertAbsent(client.nodes().find(n => n.props?.class === 'sandbox-armour-break'), `${metric}: no Armour Break tile when army has 0 Armour Break`)
    assertAbsent(client.nodes().find(n => n.props?.class?.includes('sandbox-armour-break-detail')), `${metric}: no Armour Break detail when army has 0 Armour Break`)
    assert.doesNotMatch(text(sandboxResult), /;/, `${metric}: sandbox text has zero semicolons`)
    client.dispose()
  }

  // Ravenous Swarm army renders Armour Break stat + detail in derived mode, manual mode, and infeasible preview.
  for (const [modeLabel, combat, expectedModeRegex] of [
    ['derived', { armour_break_horizon_seconds: 10 }, /derived: [\d.]+% over 10 s horizon/],
    ['manual', { armour_break_uptime: 0.5 }, /manual: 50% uptime/],
  ]) {
    const abResult = compareMinionOptions(defaultPublicJournal, research, {
      objective: 'dps',
      overrides: {
        spirit: 100,
        effective_level: 9,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        target: { armour: 364 },
        combat,
        groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'ravenous-swarm' || s.id === 'sniper' }])),
      },
    })
    const client = await mountWithResult(abResult)
    const swarmRow = abResult.rows.find(r => r.candidate.allocations.some(a => a.group === 'ravenous-swarm'))
    assert.ok(swarmRow, `${modeLabel}: top rows include Ravenous Swarm`)
    const loadButtons = client.nodes().filter(n => n.props?.name === 'load-into-sandbox')
    const swarmIdx = abResult.rows.indexOf(swarmRow)
    loadButtons[swarmIdx].props.onClick()

    const abTile = client.nodes().find(n => n.props?.class === 'sandbox-armour-break')
    const abDetail = client.nodes().find(n => n.props?.class === 'army-score-note sandbox-armour-break-detail')
    assert.ok(abTile, `${modeLabel}: Sandbox renders Armour Break tile`)
    assert.ok(abDetail, `${modeLabel}: Sandbox renders Armour Break detail`)
    assert.match(text(abTile), /Armour Break[\s\S]*[\d.]+\/s/)
    assert.match(text(abDetail), /Armour Break: [\d.]+\/s \(breaks 364 Armour in [\d.]+ s\) · Rare\/Unique 1x rate · 0 Armour \+ 25% Physical hit damage taken/)
    assert.match(text(abDetail), expectedModeRegex)
    assert.doesNotMatch(text(abTile), /;/)
    assert.doesNotMatch(text(abDetail), /;/)

    // Make the sandbox army over-Spirit-budget unconditionally so infeasible preview Armour Break tile + detail are always verified.
    const countControl = client.nodes().find(n => n.props?.name?.startsWith('sandbox-count-') && n.parent?.parent?.props?.['data-group'] === 'sniper')
      ?? client.nodes().find(n => n.props?.name?.startsWith('sandbox-count-'))
    assert.ok(countControl, `${modeLabel}: sandbox count input exists`)
    countControl.props.onInput({ currentTarget: { valueAsNumber: 40 } })
    const previewTile = client.nodes().find(n => n.props?.class === 'sandbox-armour-break')
    const previewDetail = client.nodes().find(n => n.props?.class === 'army-score-note sandbox-armour-break-detail')
    assert.ok(previewTile, `${modeLabel}: infeasible preview renders Armour Break tile`)
    assert.ok(previewDetail, `${modeLabel}: infeasible preview renders Armour Break detail`)
    assert.match(text(previewTile), /Armour Break[\s\S]*[\d.]+\/s[\s\S]*Unranked/)
    assert.match(text(previewDetail), /Armour Break: [\d.]+\/s \(breaks 364 Armour in [\d.]+ s\) · Rare\/Unique 1x rate · 0 Armour \+ 25% Physical hit damage taken/)
    assert.match(text(previewDetail), expectedModeRegex)
    assert.doesNotMatch(text(previewTile), /;/)
    assert.doesNotMatch(text(previewDetail), /;/)
    client.dispose()
  }
})

test('Super copy button exports exact full Markdown, preserves short Copy, handles failures, and respects displayedShareUrl during held Compare transitions', async t => {
  const workers = []
  class CapturingWorker {
    constructor() { workers.push(this) }
    postMessage() {}
    terminate() {}
  }

  const prevLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const prevHistory = Object.getOwnPropertyDescriptor(globalThis, 'history')
  const prevClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')
  const copied = []
  let shouldReject = false

  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { origin: 'https://summoner-of-exile.vercel.app', pathname: '/', search: '', hash: '' },
  })
  Object.defineProperty(globalThis, 'history', {
    configurable: true,
    value: {
      replaceState: (_state, _title, next) => {
        const parsedNext = new URL(String(next), globalThis.location.origin)
        globalThis.location.pathname = parsedNext.pathname
        globalThis.location.search = parsedNext.search
        globalThis.location.hash = parsedNext.hash
      },
    },
  })
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async value => {
        if (shouldReject) throw new Error('Clipboard denied')
        copied.push(value)
      },
    },
  })

  try {
    const view = await clientView(t, CapturingWorker, 'default', { compareFeedbackMinMs: 250 })
    const initialResult = compareMinionOptions(defaultPublicJournal, research, { overrides: publicDefaultInputs })
    workers.at(-1).onmessage({ data: { result: initialResult } })

    const superBtn = () => view.nodes().find(n => n.type === 'button' && n.props?.name === 'super-copy-combination')
    const shortBtn = () => view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination')
    assert.ok(Boolean(superBtn()), 'Super copy button renders on ranked lineup cards')
    assert.ok(Boolean(shortBtn()), 'Existing short Copy button stays rendered alongside Super copy')
    assert.equal(superBtn().props['aria-label'], 'Super copy full reasoning for combination 1')
    assert.match(superBtn().props.title, /Markdown.*inputs.*formulas.*assumptions.*sources/i)

    // 1. Click Super copy and verify direct parity with rendered card DOM numbers
    await superBtn().props.onClick()
    const firstCard = view.nodes().find(n => n.type === 'article' && n.props?.class?.includes('generated-card'))
    const cardScoreText = text(firstCard.children.find(n => n.type === 'details').children.find(n => n.type === 'summary')).match(/Score\s*([\d.]+)/)?.[1]
    const cardDpsText = text(firstCard).match(/([\d,]+)\s*Avg DPS/)?.[1]
    const cardPowerText = text(firstCard).match(/Power:\s*area level\s*\d+\+?/)?.[0]
    assert.ok(cardScoreText && copied.at(-1).includes(`**Relative Score**: ${cardScoreText} / 100`), 'Super copy matches rendered card Score')
    assert.ok(cardDpsText && copied.at(-1).includes(`Active DPS (Average DPS (Boss/pack average))**: ${cardDpsText}`), 'Super copy matches rendered card Avg DPS')
    assert.ok(cardPowerText && copied.at(-1).includes(`**Absolute Power level**: ${cardPowerText}`), 'Super copy matches rendered Power headline')
    assert.equal(text(superBtn()), 'Super copied', 'Super copy button updates to Super copied')
    assert.doesNotMatch(copied.at(-1), /;/, 'Super copy output has zero semicolons')

    // 1b. Change inspected Area Power level inside card #1 drawer (L24 -> L35) and verify Super copy matches L35 drawer values
    const areaDrawer = firstCard.children.find(n => n.type === 'details').children.find(n => n.props?.class === 'generated-detail').children.find(n => n.type === 'details' && n.props?.class?.includes('area-power-drawer'))
    assert.ok(Boolean(areaDrawer), 'Card #1 includes AreaPowerDrawer')
    areaDrawer.props.onToggle({ currentTarget: { open: true } })
    const levelInput = view.nodes().find(n => n.type === 'input' && n.props?.name === 'area-power-level')
    assert.ok(Boolean(levelInput), 'AreaPowerDrawer level input renders when opened')
    levelInput.props.onInput(inputEvent('35'))
    const inspectedBox = view.nodes().find(n => n.props?.class === 'area-power-inspected')
    assert.ok(Boolean(inspectedBox), 'Inspected Area level panel renders inside opened AreaPowerDrawer')
    const inspectedText = text(inspectedBox)
    const l35RareMatch = inspectedText.match(/Rare \(8×\)\s*([\d.]+s|< 0\.1s|—)/)?.[1]
    const l35HoldMatch = inspectedText.match(/Baseline minion hold\s*([\d.]+s|< 0\.1s|—)/)?.[1]
    assert.ok(Boolean(l35RareMatch) && Boolean(l35HoldMatch), `Inspected L35 panel displays Rare kill and hold (${inspectedText})`)
    await superBtn().props.onClick()
    assert.ok(copied.at(-1).includes('Evaluated area level L35 (inspected in Area Power drawer · target base level L24)'), 'Super copy tracks inspected L35 area level')
    assert.ok(copied.at(-1).includes('**Active area L35 continuous kill & hold**:'), 'Super copy exports L35 kill and hold row')
    assert.ok(copied.at(-1).includes(`Rare ${l35RareMatch}`), `Super copy matches inspected L35 Rare kill (${l35RareMatch})`)
    assert.ok(copied.at(-1).includes(`Baseline hold ${l35HoldMatch}`), `Super copy matches inspected L35 hold (${l35HoldMatch})`)

    // 2. Existing short Copy button still works intact
    await shortBtn().props.onClick()
    assert.match(copied.at(-1), /^PoE2 minion combination #1 \(/, 'Existing short Copy remains intact')

    // 3. Clipboard failure updates polite live status
    shouldReject = true
    await superBtn().props.onClick()
    const failStatus = view.nodes().find(n => n.type === 'span' && n.props?.role === 'status' && text(n) === 'Super copy failed. Please try again.')
    assert.ok(Boolean(failStatus), 'Clipboard rejection announces Super copy failure')
    shouldReject = false

    // 4. Held Compare transition keeps displayedShareUrl until the new result commits (pos-e3kt invariant)
    view.control('spirit').props.onInput(inputEvent('240'))
    const form = view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning')
    form.props.onSubmit({ preventDefault() {}, submitter: null })
    assert.equal(globalThis.location.search, '?v=4&spirit=240', 'Address bar updates to applied setup')

    await superBtn().props.onClick()
    assert.ok(
      copied.at(-1).includes('**Share link**: https://summoner-of-exile.vercel.app/\n'),
      'During held Compare transition, Super copy stays pinned to the displayed result share URL',
    )

    const nextResult = compareMinionOptions(defaultPublicJournal, research, { overrides: { spirit: 240 } })
    workers.at(-1).onmessage({ data: { result: nextResult } })
    // Still held during compareFeedbackMinMs
    await superBtn().props.onClick()
    assert.ok(
      copied.at(-1).includes('**Share link**: https://summoner-of-exile.vercel.app/\n'),
      'Super copy keeps previous displayed share URL while new result is held',
    )

    await new Promise(resolve => setTimeout(resolve, 300))
    await superBtn().props.onClick()
    assert.ok(
      copied.at(-1).includes('**Share link**: https://summoner-of-exile.vercel.app/?v=4&spirit=240\n'),
      'Super copy updates to new share URL once the new result reveals',
    )

    view.dispose()
  } finally {
    if (prevClipboard) Object.defineProperty(globalThis.navigator, 'clipboard', prevClipboard)
    else delete globalThis.navigator.clipboard
    if (prevHistory) Object.defineProperty(globalThis, 'history', prevHistory)
    else delete globalThis.history
    if (prevLocation) Object.defineProperty(globalThis, 'location', prevLocation)
    else delete globalThis.location
  }
})

test('async stability pass renders near-tie and stability badges, cancels cleanly on new search, ignores stale/partial/incompatible results, carries Copy caveats, and reuses preset cache', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const prevClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')
  const copied = []
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: { async writeText(value) { copied.push(value) } },
  })
  const workers = []
  const requests = []
  class TrackingWorker {
    constructor() { this.terminated = false; this.requests = []; workers.push(this) }
    postMessage(request) { this.request = request; this.requests.push(request); requests.push(request) }
    terminate() { this.terminated = true }
  }
  const s2Share = {
    state: {
      overrides: {
        ...defaultInputs,
        spirit: 180,
        free_warriors_from_sceptre: 2,
        effective_level: 10,
        gem_level_bonus: 0,
        support_gems_by_level: { 4: 'unlimited' },
        groups: { warrior: { effective_level: 10 } },
      },
      metric: 'averageDps',
      objective: 'balanced',
      case: 'default',
      includeSupportVariants: false,
    },
    error: '',
  }
  try {
    const view = await clientView(t, TrackingWorker, 'default', { share: s2Share, stabilityDelayMs: 40, compareFeedbackMinMs: 250 })
    const primaryWorker = workers.at(-1)
    const primaryReq = primaryWorker.request
    assert.equal(primaryReq.kind, undefined, 'Primary search request fires immediately')
    const primaryResult = compareMinionOptions(primaryReq.journal, primaryReq.research, primaryReq.options)
    primaryWorker.onmessage({ data: { result: primaryResult, requestId: primaryReq.requestId } })

    // Primary #1..#10 render before secondary stability delay elapses.
    const cards = () => view.nodes().filter(n => n.type === 'article' && n.props?.class?.includes('generated-card'))
    assert.equal(cards().length, 10, 'Primary #1..#10 render immediately')
    assert.equal(primaryWorker.onmessage, null, 'Primary worker is idle immediately after primary completion')
    assert.equal(view.nodes().filter(n => n.props?.class?.includes('stability-badge')).length, 0, 'No stability badges before secondary pass runs')

    // Tick timer to trigger background stability request.
    t.mock.timers.tick(40)
    const stabReq = requests.at(-1)
    assert.equal(stabReq.kind, 'stability', 'Background stability pass fires after delay')
    assert.equal(stabReq.options.includeSupportVariants, false)
    assert.equal(stabReq.cases.length, 4)

    // Precompute a COMPLETE old stability response (all 4 cases) so completeness checks cannot mask a stale-response leak!
    const completeOldPresets = stabReq.cases.map(caseKey => ({
      caseKey,
      result: compareMinionOptions(stabReq.journal, stabReq.research, { ...stabReq.options, case: caseKey, includeSupportVariants: false }),
    }))
    // Start an explicit Compare (nonzero compareFeedbackMinMs hold) interrupting in-flight stability.
    const staleStabWorker = workers.at(-1)
    const staleStabOnMessage = staleStabWorker.onmessage
    view.control('spirit').props.onInput(inputEvent('100'))
    view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning').props.onSubmit({ preventDefault() {} })
    assert.equal(staleStabWorker.terminated, true, 'Starting a new search immediately terminates in-flight stability worker')
    assert.equal(staleStabWorker.onmessage, null)

    // Complete the new Spirit 100 search while explicit Compare is still inside its 250ms hold window.
    const newWorker = workers.at(-1)
    const newReq = newWorker.request
    assert.equal(newReq.options.overrides.spirit, 100)
    const newResult = compareMinionOptions(newReq.journal, newReq.research, newReq.options)
    newWorker.onmessage({ data: { result: newResult, requestId: newReq.requestId } })
    // Replay the COMPLETE stale S2 stability response during the nonzero hold -> must NEVER leak!
    staleStabOnMessage?.({ data: { stability: completeOldPresets, requestId: stabReq.requestId } })
    assert.equal(view.nodes().filter(n => n.props?.class?.includes('stability-badge')).length, 0, 'Complete stale stability response during explicit Compare hold never leaks')

    // Finish explicit Compare reveal hold (250ms), verify both Copy and Super copy reflect clean Spirit 100 without stale badges.
    t.mock.timers.tick(250)
    assert.equal(view.nodes().filter(n => n.props?.class?.includes('stability-badge')).length, 0, 'Still no stale stability badges immediately upon reveal')
    const firstCardCopyBtn = () => view.nodes().find(n => n.type === 'button' && text(n) === 'Copy')
    const firstCardSuperBtn = () => view.nodes().find(n => n.type === 'button' && text(n) === 'Super copy')
    await firstCardCopyBtn().props.onClick()
    assert.ok(!copied.at(-1).includes('Preset stability:'), 'Short Copy has no stale stability before Spirit 100 stability completes')
    await firstCardSuperBtn().props.onClick()
    assert.ok(!copied.at(-1).includes('**Preset rank stability**:'), 'Super copy has no stale stability before Spirit 100 stability completes')

    // Guard 2: Partial stability response on the active Spirit 100 search must NEVER render a partial denominator.
    t.mock.timers.tick(40)
    const s100StabReq = requests.at(-1)
    assert.equal(s100StabReq.kind, 'stability')
    workers.at(-1).onmessage({
      data: {
        stability: [{ caseKey: s100StabReq.cases[0], result: compareMinionOptions(s100StabReq.journal, s100StabReq.research, { ...s100StabReq.options, case: s100StabReq.cases[0], includeSupportVariants: false }) }],
        requestId: s100StabReq.requestId,
      },
    })
    assert.equal(view.nodes().filter(n => n.props?.class?.includes('stability-badge')).length, 0, 'Incomplete stability response leaves badges unavailable')

    // Return to S2 via auto-compare (hits resultCache!) -> primary renders immediately, then stability completes cleanly.
    view.control('spirit').props.onInput(inputEvent('180'))
    t.mock.timers.tick(view.autoCompareDelayMs)
    assert.equal(cards().length, 10, 'Cached S2 primary result renders immediately')
    t.mock.timers.tick(40)
    const s2StabReq = requests.at(-1)
    assert.equal(s2StabReq.kind, 'stability')
    const fullS2Presets = s2StabReq.cases.map(caseKey => ({
      caseKey,
      result: compareMinionOptions(s2StabReq.journal, s2StabReq.research, { ...s2StabReq.options, case: caseKey, includeSupportVariants: false }),
    }))
    workers.at(-1).onmessage({ data: { stability: fullS2Presets, requestId: s2StabReq.requestId } })

    const stabilityBadges = view.nodes().filter(n => n.props?.class?.includes('stability-badge'))
    const nearTieBadges = view.nodes().filter(n => n.props?.class?.includes('near-tie-badge'))
    assert.equal(stabilityBadges.length, 10, 'All 10 cards display a stability badge after stability pass completes')
    assert.equal(nearTieBadges.length, 1, 'Only S2 #2 displays the About as good as #1 pill')
    assert.equal(text(nearTieBadges[0]), 'About as good as #1')
    assert.match(nearTieBadges[0].props.title, /Within .* pts of #1/)
    assert.doesNotMatch(nearTieBadges[0].props.title, /;/)
    assert.match(text(stabilityBadges[0]), /Holds #1 across 5\/5 presets/)
    assert.match(text(stabilityBadges[1]), /Rank depends on assumptions \(#6 under Level 7 Spectres · no Shock/)

    // Both short Copy and Super copy carry the sensitivity caveat with zero semicolons.
    await firstCardCopyBtn().props.onClick()
    const shortCopyWithStability = copied.at(-1)
    assert.match(shortCopyWithStability, /Preset stability: Holds #1 across 5\/5 presets\. Preset stability reflects sensitivity across the declared assumption presets and is not a probability of survival or in-game accuracy\./)
    assert.doesNotMatch(shortCopyWithStability, /;/)
    await firstCardSuperBtn().props.onClick()
    const superCopyWithStability = copied.at(-1)
    assert.match(superCopyWithStability, /\*\*Preset rank stability\*\*: Holds #1 across 5\/5 presets/)
    assert.match(superCopyWithStability, /not a probability of survival or in-game accuracy/)
    assert.doesNotMatch(superCopyWithStability, /;/)

    // Expanded card details include the per-preset breakdown and discipline caveat.
    const breakdowns = view.nodes().filter(n => n.props?.['data-stability-breakdown'] !== undefined)
    assert.equal(breakdowns.length, 10)
    assert.match(text(breakdowns[0]), /Preset rank stability:/)
    assert.match(text(breakdowns[0]), /Melee and ranged uptime 75%/)
    assert.match(text(breakdowns[0]), /not a probability of survival or in-game accuracy/)

    // Toggling Support variants reuses cached preset results without issuing another stability worker run,
    // and distinguishes composition rank from variant rank in badges and short Copy.
    const requestsBeforeVariants = requests.length
    view.control('support-variants').props.onChange({ currentTarget: { checked: true } })
    const varReq = requests.at(-1)
    assert.equal(varReq.kind, undefined, 'Primary support-variants search runs')
    assert.equal(requests.length, requestsBeforeVariants + 1)
    const varResult = compareMinionOptions(varReq.journal, varReq.research, varReq.options)
    workers.at(-1).onmessage({ data: { result: varResult, requestId: varReq.requestId } })
    t.mock.timers.tick(100)
    assert.equal(requests.length, requestsBeforeVariants + 1, 'Preset cache supplies stability for support-variants view with 0 extra worker calls')
    const variantBadges = view.nodes().filter(n => n.props?.class?.includes('stability-badge'))
    assert.equal(variantBadges.length, varResult.rows.length)
    assert.ok(variantBadges.some(b => /^Composition (holds #|rank \(#)/.test(text(b))), 'Support-variant cards whose rank differs from composition rank label Composition explicitly')

    // Copy on a variant card whose rank differs from its composition rank carries both qualifications.
    const copyBtns = view.nodes().filter(n => n.type === 'button' && text(n) === 'Copy')
    const variantIdx = variantBadges.findIndex(b => /^Composition (holds #|rank \(#)/.test(text(b)))
    assert.ok(variantIdx > 0)
    await copyBtns[variantIdx].props.onClick()
    assert.match(copied.at(-1), /Preset stability: Composition (holds #|rank \(#)/)
    assert.match(copied.at(-1), /not a probability of survival or in-game accuracy/)

    view.dispose()

    // Guard 3: When any declared alternate preset fails preparation (skippedIncompatible > 0),
    // UI leaves stability unavailable rather than emitting a partial denominator like 2/2.
    const incompatibleShare = {
      state: {
        overrides: {
          ...defaultInputs,
          spirit: 100,
          effective_level: 7,
          groups: {
            warrior: { effective_level: 7 },
            'lightning-wraith': { summoned: true, presence: { present: 1, acting: 0.5 } },
          },
          combat: {
            uptime_basis: 'encounter',
            lightning_firing_uptime: 0.5,
            ranged_firing_uptime: 0.5,
            warrior_attack_uptime: 0.5,
          },
        },
        metric: 'averageDps',
        objective: 'balanced',
        case: 'default',
        includeSupportVariants: false,
      },
      error: '',
    }
    const incompatView = await clientView(t, TrackingWorker, 'default', { share: incompatibleShare, stabilityDelayMs: 40 })
    const incompatWorker = workers.at(-1)
    const incompatReq = incompatWorker.request
    const incompatResult = compareMinionOptions(incompatReq.journal, incompatReq.research, incompatReq.options)
    incompatWorker.onmessage({ data: { result: incompatResult, requestId: incompatReq.requestId } })
    const reqCountBeforeTick = requests.length
    t.mock.timers.tick(100)
    assert.equal(requests.length, reqCountBeforeTick, 'Incompatible alternate presets prevent scheduling a partial stability batch')
    assert.equal(incompatView.nodes().filter(n => n.props?.class?.includes('stability-badge')).length, 0, 'Incompatible alternate presets leave stability unavailable (no partial denominator)')
    incompatView.dispose()
  } finally {
    if (prevClipboard) Object.defineProperty(globalThis.navigator, 'clipboard', prevClipboard)
    else delete globalThis.navigator.clipboard
  }
})

test('Map modifiers drawer in Step 1 supports T4 presets, manual inputs, localStorage, mmods URL, Copy, Super copy, AreaPowerDrawer, sandbox, Clear, and Reset', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t, '')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const drawer = () => view.nodes().find(n => n.type === 'details' && n.props?.class?.includes('map-mods-drawer'))
  const step1Summary = () => text(view.nodes().find(n => n.type === 'details' && n.props?.['data-step'] === 'step1').children[0].children[0].children.find(c => c.props?.class === 'step-collapsed-summary'))

  // Collapsed by default with no badge, no Clear button, clean default URL, whole-integer inputs,
  // and transparent individual-stat preset + Monster Effectiveness / Toughness caveat.
  assert.ok(drawer(), 'Map modifiers drawer renders in Step 1')
  assert.equal(drawer().props.open, undefined, 'Map modifiers drawer starts collapsed')
  assert.equal(text(drawer().children[0]), 'Map modifiers (optional)')
  assert.match(text(drawer()), /T4 Waystone stat presets:/)
  assert.match(text(drawer()), /Monster Effectiveness \/ Toughness/)
  for (const name of ['map-mod-ele-res', 'map-mod-life', 'map-mod-ailment', 'map-mod-crit-red', 'map-mod-dmg', 'map-mod-speed', 'map-mod-extra-dmg']) {
    const ctrl = view.control(name)
    assert.equal(ctrl.props.step, '1', `${name} uses whole-integer step="1"`)
    assert.equal(ctrl.props.inputmode, 'numeric', `${name} uses inputmode="numeric"`)
  }
  assertAbsent(view.control('clear-map-mods'))
  assert.equal(requests.at(-1).options.overrides.map_mods, undefined)
  assert.equal(address.location.search, '')

  // Click T4 Waystone presets (+40% Ele Res, +30% Life, Rippy T15) and verify live summary and badges.
  view.control('map-mod-preset-ele-res').props.onClick()
  view.control('map-mod-preset-more-life').props.onClick()
  view.control('map-mod-preset-rippy-t15').props.onClick()
  assert.match(text(drawer().children[0]), /Map modifiers \(optional\) · 5 active · \+40% Ele Res · \+30% Life · \+24% Monster Dmg · \+15% Monster Speed · \+24% Extra Dmg/)
  assert.match(step1Summary(), /Map: \+40% Ele Res · \+30% Life/)
  assert.ok(view.control('clear-map-mods'), 'Clear map mods button appears when active')
  const liveSummary = view.nodes().find(n => n.props?.class === 'map-mods-live-summary')
  assert.ok(liveSummary)
  assert.match(text(liveSummary), /Life ×1\.3 · Incoming monster DPS ×1\.77/)

  // Save + Compare sends normalized map_mods, updates URL with mmods, and persists to localStorage.
  submit(true)
  assert.deepEqual(requests.at(-1).options.overrides.map_mods, {
    monster_elemental_resistance_pct: 40,
    monster_more_life_pct: 30,
    monster_damage_pct: 24,
    monster_speed_pct: 15,
    monster_extra_damage_pct: 24,
  })
  assert.equal(address.location.search, '?v=4&mmods=ele:40,life:30,dmg:24,spd:15,extra:24')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).map_mods, {
    monster_elemental_resistance_pct: 40,
    monster_more_life_pct: 30,
    monster_damage_pct: 24,
    monster_speed_pct: 15,
    monster_extra_damage_pct: 24,
  })

  // Render worker result and check card detail, AreaPowerDrawer header/body, Sandbox, Copy, and Super copy.
  const req = workers.at(-1).request
  const result = compareMinionOptions(req.journal, req.research, req.options)
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })

  const cardDetailNodes = view.nodes().filter(n => n.props?.class === 'map-mods-detail')
  assert.equal(cardDetailNodes.length, result.rows.length)
  assert.match(text(cardDetailNodes[0]), /Map modifiers: \+40% Ele Res · \+30% Life/)

  const areaDrawers = view.nodes().filter(n => n.type === 'details' && n.props?.class === 'area-power-drawer')
  assert.ok(areaDrawers.length > 0)
  const firstAreaSummary = text(areaDrawers[0].children[0])
  assert.match(firstAreaSummary, /Map mods: Life ×1\.3 · Incoming DPS ×1\.8/)
  areaDrawers[0].props.onToggle({ currentTarget: { open: true } })
  const areaMapBanner = view.nodes().find(n => n.props?.class === 'area-power-map-banner')
  assert.ok(areaMapBanner)
  assert.match(text(areaMapBanner), /Active map modifiers: \+40% Ele Res · \+30% Life/)
  assert.match(text(areaMapBanner), /Life ×1\.3 · Incoming monster DPS ×1\.8/)

  // Load #1 into CustomArmySandbox and check map-mods-detail shows there too.
  view.control('sandbox-load-top').props.onClick()
  const sandboxDetails = view.nodes().filter(n => n.props?.class?.includes('map-mods-detail'))
  assert.ok(sandboxDetails.length > result.rows.length, 'CustomArmySandbox displays active Map modifiers')

  let copied = ''
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value } } } })
  t.after(() => { if (clipboardDescriptor) Object.defineProperty(globalThis, 'navigator', clipboardDescriptor); else delete globalThis.navigator })
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied, /Map modifiers: \+40% Ele Res · \+30% Life/)
  assert.match(copied, /Cold \/ Fire \/ Lightning 70% \/ 70% \/ 70%/)
  assert.doesNotMatch(copied, /;/)

  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'super-copy-combination').props.onClick()
  assert.match(copied, /\*\*Map modifiers\*\*: \+40% Ele Res · \+30% Life/)
  assert.match(copied, /Waystone Mods table/)
  assert.doesNotMatch(copied, /;/)

  // Reload from localStorage restores map_mods cleanly.
  view.dispose()
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions())
  assert.equal(valueOf(view.control('map-mod-ele-res')), 40)
  assert.equal(valueOf(view.control('map-mod-life')), 30)
  assert.equal(valueOf(view.control('map-mod-dmg')), 24)
  assert.equal(valueOf(view.control('map-mod-speed')), 15)
  assert.equal(valueOf(view.control('map-mod-extra-dmg')), 24)

  // Clear map mods removes all fields and badge cleanly.
  view.control('clear-map-mods').props.onClick()
  assert.equal(valueOf(view.control('map-mod-ele-res')), '')
  assert.equal(valueOf(view.control('map-mod-life')), '')
  assert.equal(text(drawer().children[0]), 'Map modifiers (optional)')
  assertAbsent(view.control('clear-map-mods'))

  // Re-apply a preset, then Reset default assumptions clears map_mods completely.
  view.control('map-mod-preset-ailment').props.onClick()
  assert.equal(valueOf(view.control('map-mod-ailment')), 79)
  view.nodes().find(n => n.type === 'button' && n.props?.class?.includes('setup-sidebar-reset')).props.onClick()
  assert.equal(valueOf(view.control('map-mod-ailment')), '')
  assert.equal(requests.at(-1).options.overrides.map_mods, undefined)
  assert.equal(address.location.search, '')
  view.dispose()
})

test('Endgame boss preset drawer in Step 1 updates worker overrides, preview, boss bar, AreaPowerDrawer, Sandbox, Copy, Super copy, share URL, localStorage, Clear, and Reset', async t => {
  browserStorage(t)
  const address = browserAddress(t, '?v=1&boss=arbiter-of-ash&mmods=ele:40,life:30')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }

  let view = await clientView(t, WorkerClass, 'singleTarget', {}, v => v.MinionOptions())
  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const drawer = () => view.nodes().find(n => n.type === 'details' && n.props?.class?.includes('boss-preset-drawer'))
  assert.ok(drawer(), 'Endgame boss preset drawer renders inside Step 1')
  assert.match(text(drawer().children[0]), /Endgame boss preset \(optional\) · Arbiter of Ash · L82/)
  assert.equal(valueOf(view.control('boss-preset')), 'arbiter-of-ash')
  const preview = () => view.nodes().find(n => n.props?.['data-boss-preset-preview'] === 'arbiter-of-ash')
  assert.ok(preview(), 'Boss preset live stat preview renders for Arbiter of Ash')
  assert.match(text(preview()), /L82/)
  assert.match(text(preview()), /Benchmark L82 \(WorldAreas base L74\)/)
  assert.doesNotMatch(text(preview()), /Pinned base encounter/)
  assert.match(text(preview()), /12,300,168/) // 9,461,668 * 1.3 map Life
  assert.match(text(preview()), /Cold 25% · Fire 75% · Ltng 40% · Chaos 0%/)
  assert.equal(requests.at(-1).options.overrides.target.boss_preset, 'arbiter-of-ash')

  // Step 1 preview reflects explicit Advanced assumptions Target overrides cleanly (armour, resistance, freeze threshold).
  view.control('enemy-armour').props.onInput(inputEvent('9000'))
  view.control('enemy-cold-resistance').props.onInput(inputEvent('10'))
  view.control('freeze-threshold').props.onInput(inputEvent('500000'))
  assert.match(text(preview()), /9,000/)
  assert.match(text(preview()), /Custom override \(preset 6,450\)/)
  assert.match(text(preview()), /Cold 50% · Fire 75% · Ltng 40% · Chaos 0%/)
  assert.match(text(preview()), /Custom override \+ map res/)
  assert.match(text(preview()), /500,000/)
  // Non-positive 0 Freeze threshold is rejected by comparison and must not display as a custom Freeze override in the preview.
  view.control('freeze-threshold').props.onInput(inputEvent('0'))
  assert.match(text(preview()), /17,554,660/)
  assert.doesNotMatch(text(preview()), /Custom override \(preset 17,554,660\)/)
  view.control('enemy-armour').props.onInput(inputEvent(''))
  view.control('enemy-cold-resistance').props.onInput(inputEvent(''))
  view.control('freeze-threshold').props.onInput(inputEvent(''))
  assert.match(text(preview()), /Cold 25% · Fire 75% · Ltng 40% · Chaos 0%/)

  // Render worker result and check BossEncounterBar, results badge, AreaPowerDrawer boss panel, Sandbox, Copy, and Super copy.
  const req = workers.at(-1).request
  const result = compareMinionOptions(req.journal, req.research, req.options)
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })

  const bossBadges = view.nodes().filter(n => n.props?.class === 'results-boss-badge')
  assert.equal(bossBadges.length, 1)
  assert.match(text(bossBadges[0]), /Boss: The Arbiter of Ash \(L82\)/)

  const bossBars = view.nodes().filter(n => n.props?.class?.includes('boss-encounter-bar'))
  assert.equal(bossBars.length, result.rows.length)
  assert.match(text(bossBars[0]), /The Arbiter of Ash \(L82\)/)
  assert.match(text(bossBars[0]), /Kill /)
  assert.match(text(bossBars[0]), /Boss hold /)

  const areaDrawers = view.nodes().filter(n => n.type === 'details' && n.props?.class === 'area-power-drawer')
  assert.ok(areaDrawers.length > 0)
  assert.match(text(areaDrawers[0].children[0]), /Arbiter of Ash · L82/)
  areaDrawers[0].props.onToggle({ currentTarget: { open: true } })
  const bossPanel = view.nodes().find(n => n.props?.class === 'area-power-boss-panel')
  assert.ok(bossPanel, 'AreaPowerDrawer renders dedicated Endgame boss encounter panel')
  assert.match(text(bossPanel), /Endgame boss encounter: The Arbiter of Ash \(L82\)/)
  assert.match(text(bossPanel), /12,300,168 Life/)

  // Load #1 into CustomArmySandbox and check compact boss bar renders there too.
  view.control('sandbox-load-top').props.onClick()
  const sandboxBossBars = view.nodes().filter(n => n.props?.class?.includes('boss-encounter-bar'))
  assert.ok(sandboxBossBars.length > result.rows.length, 'CustomArmySandbox displays BossEncounterBar')

  let copied = ''
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value } } } })
  t.after(() => { if (clipboardDescriptor) Object.defineProperty(globalThis, 'navigator', clipboardDescriptor); else delete globalThis.navigator })
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied, /Boss encounter \(The Arbiter of Ash, L82\):/)
  assert.doesNotMatch(copied, /;/)

  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'super-copy-combination').props.onClick()
  assert.match(copied, /\*\*Endgame boss preset \(1\.0\.0\.1\)\*\*: The Arbiter of Ash \(`arbiter-of-ash`\)/)
  assert.match(copied, /\*\*Endgame boss kill & hold \(The Arbiter of Ash, L82\)\*\*:/)
  assert.doesNotMatch(copied, /;/)

  // Switch preset via select, Save inputs, and reload from localStorage.
  view.control('boss-preset').props.onChange({ currentTarget: { value: 'olroth' } })
  assert.equal(valueOf(view.control('boss-preset')), 'olroth')
  assert.match(text(drawer().children[0]), /Olroth · L82/)
  submit(true)
  view.dispose()
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'singleTarget', {}, v => v.MinionOptions())
  assert.equal(valueOf(view.control('boss-preset')), 'olroth')

  // Clear boss preset removes it cleanly.
  view.control('clear-boss-preset').props.onClick()
  assert.equal(valueOf(view.control('boss-preset')), '')
  assert.equal(text(drawer().children[0]), 'Endgame boss preset (optional)')
  assertAbsent(view.control('clear-boss-preset'))

  // Re-select preset, then Reset default assumptions clears boss_preset and share URL cleanly.
  view.control('boss-preset').props.onChange({ currentTarget: { value: 'xesht' } })
  assert.equal(valueOf(view.control('boss-preset')), 'xesht')
  view.nodes().find(n => n.type === 'button' && n.props?.class?.includes('setup-sidebar-reset')).props.onClick()
  assert.equal(valueOf(view.control('boss-preset')), '')
  assert.equal(requests.at(-1).options.overrides.target?.boss_preset, undefined)
  assert.equal(address.location.search, '')
  view.dispose()
})

test('Minion Mastery appears in Support pool, toggles nosup=minion-mastery, and renders effective Lv, +1 note, Spirit bar, Copy, Super copy, and Sandbox cleanly', async t => {
  browserStorage(t)
  const address = browserAddress(t, '?v=1&spirit=76&fw=0&lvl=20&sock=2&off=arsonist,brute,cleric,frost-wraith,lightning-wraith,reaver,sniper,storm-mage,warrior')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }

  const view = await clientView(t, WorkerClass, 'averageDps', {}, v => v.MinionOptions())
  const submit = () => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: '' } })

  // Minion Mastery is present and enabled in the Support pool
  const masteryToggle = view.control('support-minion-mastery')
  assert.ok(masteryToggle, 'Support pool renders Minion Mastery checkbox')
  assert.equal(masteryToggle.props.checked, true)

  // Deliver exact search result for Frost Mage Lv 20 at 76 Spirit (2× Frost Mage at 38 Spirit each with Minion Mastery)
  const req = workers.at(-1).request
  const result = compareMinionOptions(req.journal, req.research, req.options)
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })

  const topCard = view.nodes().find(n => n.type === 'article' && n.props?.class?.includes('generated-card'))
  assert.ok(topCard, 'Ranked card renders')
  const cardText = text(topCard)
  assert.match(cardText, /Lv 21/, 'Card pill displays effective combat Lv 21')
  assert.match(cardText, /Level 21 \(\+1 from Minion Mastery\)/, 'Expanded group row displays Level 21 (+1 from Minion Mastery)')
  assert.match(cardText, /76 \/ 76 Spirit/, 'Spirit bar displays effective 76 / 76 Spirit')
  assert.match(cardText, /38 Spirit per paid allocation/, 'Theorycrafter details display 38 Spirit per paid allocation with Minion Mastery')

  // Copy and Super copy include effective Lv 21 (+1 from Minion Mastery) with zero semicolons
  let copied = ''
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value } } } })
  t.after(() => { if (clipboardDescriptor) Object.defineProperty(globalThis, 'navigator', clipboardDescriptor); else delete globalThis.navigator })

  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied, /level 21 \(base 20 \+ 1 from Minion Mastery\)/)
  assert.doesNotMatch(copied, /;/)

  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'super-copy-combination').props.onClick()
  assert.match(copied, /effective level 21 \(base 20 \+ 1 from Minion Mastery\)/)
  assert.match(copied, /Minion Mastery \(\+1 to Level of Supported Minion Skills\)/)
  assert.doesNotMatch(copied, /;/)

  // Load into sandbox preserves Minion Mastery and feasible 76 / 76 Spirit
  view.nodes().find(n => n.type === 'button' && n.props?.name === 'load-into-sandbox').props.onClick()
  const sandbox = view.nodes().find(n => n.props?.class?.includes('custom-army-sandbox'))
  assert.ok(sandbox, 'CustomArmySandbox renders')
  assert.match(text(sandbox), /Spirit76 \/ 76/)
  assert.match(text(sandbox), /Feasible under current inputs/)

  // Unchecking Minion Mastery updates excluded_supports and share URL with nosup=minion-mastery
  masteryToggle.props.onChange({ currentTarget: { checked: false } })
  submit()
  assert.ok(requests.at(-1).options.overrides.excluded_supports?.includes('Minion Mastery'))
  assert.match(address.location.search, /nosup=minion-mastery/)
  view.dispose()
})

test('Skill gems by level pre-shows blank Lv 1-5 rows by default without altering overrides, hint text, localStorage, or share URL, and supports remove, Add level, Clear, and Reset', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t, '')
  const requests = []
  const workers = []
  class ControlledWorker {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request; requests.push(request) }
    terminate() {}
  }
  const view = await clientView(t, ControlledWorker, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  const form = () => view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning')
  const submit = (name = 'compare-inputs') => form().props.onSubmit({ preventDefault() {}, submitter: { name } })
  const skillRows = () => (view.nodes().find(n => n.props?.class?.includes('skill-inventory-grid'))?.children ?? []).filter(n => n.props?.['data-skill-level'] !== undefined)

  // Default state renders Lv 1–5 rows as blank without is-set, defaults Add level to Lv 6, and leaves skill_gems_by_level undefined.
  assert.deepEqual(skillRows().map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5])
  for (const row of skillRows()) {
    const level = row.props['data-skill-level']
    assert.equal(Boolean(row.props.classList?.['is-set']), false, `Lv ${level} blank row is not marked is-set`)
    assert.equal(Boolean(row.props.classList?.['is-unlimited']), false, `Lv ${level} blank row is not marked is-unlimited`)
    assert.equal(valueOf(view.control(`skill-level-${level}`)), '')
    assert.equal(view.control(`skill-level-${level}`).props.placeholder, '—')
    assert.equal(view.control(`skill-level-${level}-decrease`).props.disabled, true)
    assert.equal(view.control(`skill-level-${level}-increase`).props.disabled, false)
    assert.equal(view.control(`skill-level-${level}-unlimited`).props['aria-pressed'], false)
  }
  assertAbsent(view.control('clear-skill-inventory'))
  assertAbsent(view.control('sidebar-open-skill-inventory'))
  const addSelect = view.control('skill-level-add-select')
  assert.equal(valueOf(addSelect), '6', 'Add level dropdown defaults to Lv 6 when Lv 1–5 are visible')
  const optionValues = addSelect.children.filter(c => c.type === 'option').map(c => Number(c.props.value))
  assert.deepEqual(optionValues, [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20])

  // Blank pre-shown rows leave full default worker overrides, hint text, localStorage (absent on render), and share URL identical to no skill gem inventory.
  assert.equal(items.has(savedInputsKey), false, 'Rendering pre-shown blank Lv 1–5 rows leaves savedInputsKey absent in localStorage')
  const initialRequest = requests.at(-1)
  assert.deepEqual(initialRequest.options.overrides, publicDefaultInputs, 'Initial worker overrides match publicDefaultInputs identically')
  assert.equal(initialRequest.options.overrides.skill_gems_by_level, undefined)
  assert.equal(address.location.search, '')
  const defaultFieldsetText = text(view.nodes().find(n => n.props?.id === 'skill-gems-by-level'))
  assert.match(defaultFieldsetText, /Optional uncut skill gems you own \(Lv 1–Lv 20\)\. Blank uses Gem level above\./)
  assert.doesNotMatch(defaultFieldsetText, /Using owned skill gems|;/)
  submit('save-inputs')
  const savedPayload = JSON.parse(items.get(savedInputsKey))
  assert.deepEqual(savedPayload, publicDefaultInputs, 'Saved payload matches publicDefaultInputs identically with skill_gems_by_level omitted')
  assert.equal(items.get(savedInputsVersionKey), '4')
  assert.equal(savedPayload.skill_gems_by_level, undefined)
  assert.equal(address.location.search, '')

  // Typing directly into a blank pre-shown row activates is-set, worker override, and skinv, and remembers the finite count across Unlimited toggle.
  view.control('skill-level-4').props.onInput(inputEvent('3'))
  assert.equal(valueOf(view.control('skill-level-4')), 3)
  assert.equal(Boolean(skillRows().find(n => n.props['data-skill-level'] === 4).props.classList?.['is-set']), true)
  submit('compare-inputs')
  assert.deepEqual(requests.at(-1).options.overrides.skill_gems_by_level, { 4: 3 })
  assert.match(address.location.search, /skinv=4x3/)
  view.control('skill-level-4-unlimited').props.onClick()
  assert.equal(view.control('skill-level-4-unlimited').props['aria-pressed'], true, 'First Unlimited click enables Unlimited on Lv 4')
  assert.equal(view.control('skill-level-4').props.placeholder, '∞')
  view.control('skill-level-4-unlimited').props.onClick()
  assert.equal(view.control('skill-level-4-unlimited').props['aria-pressed'], false, 'Second Unlimited click disables Unlimited on Lv 4')
  assert.equal(valueOf(view.control('skill-level-4')), 3, 'Turning Unlimited off restores the prior finite count (3)')
  // Clicking Clear discards the remembered finite count (3) so a subsequent Unlimited toggle off falls back to 1.
  view.control('clear-skill-inventory').props.onClick()
  view.control('skill-level-4-unlimited').props.onClick()
  assert.equal(view.control('skill-level-4-unlimited').props['aria-pressed'], true, 'Unlimited activates after Clear')
  assert.equal(view.control('skill-level-4').props.placeholder, '∞')
  view.control('skill-level-4-unlimited').props.onClick()
  assert.equal(view.control('skill-level-4-unlimited').props['aria-pressed'], false)
  assert.equal(valueOf(view.control('skill-level-4')), 1, 'Clear discarded remembered finite count (3), falling back to 1')
  view.control('clear-skill-inventory').props.onClick()
  assertAbsent(view.control('clear-skill-inventory'))

  // Clicking + on a blank pre-shown row activates the constraint and emits skinv in the share URL.
  view.control('skill-level-3-increase').props.onClick()
  assert.equal(valueOf(view.control('skill-level-3')), 1)
  assert.equal(Boolean(skillRows().find(n => n.props['data-skill-level'] === 3).props.classList?.['is-set']), true)
  assert.ok(view.control('clear-skill-inventory'))
  assert.match(text(view.control('sidebar-open-skill-inventory')), /Lv3 ×1/)
  submit('compare-inputs')
  assert.deepEqual(requests.at(-1).options.overrides.skill_gems_by_level, { 3: 1 })
  assert.match(address.location.search, /skinv=3x1/)

  // Clearing a pre-shown row's input removes the constraint without hiding the row.
  view.control('skill-level-3').props.onInput(inputEvent(''))
  assert.deepEqual(skillRows().map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5])
  assert.equal(valueOf(view.control('skill-level-3')), '')
  assert.equal(Boolean(skillRows().find(n => n.props['data-skill-level'] === 3).props.classList?.['is-set']), false)
  assertAbsent(view.control('clear-skill-inventory'))
  assertAbsent(view.control('sidebar-open-skill-inventory'))
  submit('compare-inputs')
  assert.equal(requests.at(-1).options.overrides.skill_gems_by_level, undefined)
  assert.equal(address.location.search, '')

  // Clicking Unlimited on a blank pre-shown row sets unlimited and emits skinv=2xinf.
  view.control('skill-level-2-unlimited').props.onClick()
  assert.equal(view.control('skill-level-2-unlimited').props['aria-pressed'], true)
  assert.equal(view.control('skill-level-2').props.placeholder, '∞')
  assert.equal(Boolean(skillRows().find(n => n.props['data-skill-level'] === 2).props.classList?.['is-set']), true)
  assert.equal(Boolean(skillRows().find(n => n.props['data-skill-level'] === 2).props.classList?.['is-unlimited']), true)
  submit('compare-inputs')
  assert.match(address.location.search, /skinv=2xinf/)

  // Clicking × on a pre-shown row clears its value and hides it for the session, returning it to Add level.
  view.control('skill-level-2-remove').props.onClick()
  assert.deepEqual(skillRows().map(n => n.props['data-skill-level']), [1, 3, 4, 5])
  assertAbsent(view.control('skill-level-2'))
  assert.ok(view.control('clear-skill-inventory'), 'Clear stays visible when a default row is hidden')
  const optionsAfterRemove = view.control('skill-level-add-select').children.filter(c => c.type === 'option').map(c => Number(c.props.value))
  assert.equal(optionsAfterRemove[0], 2, 'Removed Lv 2 reappears in Add level dropdown')
  assert.equal(valueOf(view.control('skill-level-add-select')), '6', 'Dropdown stays on Lv 6 until user selects another level')
  submit('compare-inputs')
  assert.equal(requests.at(-1).options.overrides.skill_gems_by_level, undefined)
  assert.equal(address.location.search, '')

  // Selecting hidden Lv 2 in Add level and clicking Add level restores Lv 2 with value 1.
  view.control('skill-level-add-select').props.onChange({ currentTarget: { value: '2' } })
  view.control('skill-level-add').props.onClick()
  assert.deepEqual(skillRows().map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5])
  assert.equal(valueOf(view.control('skill-level-2')), 1)

  // Clear Lv 2 so Lv 6 becomes the sole configured level, then test blank extra-row transition cleanly.
  view.control('skill-level-2').props.onInput(inputEvent(''))
  assertAbsent(view.control('clear-skill-inventory'))

  // Add level adds Lv 6 cleanly as the sole configured level; clearing its input keeps the row mounted,
  // drops skill_gems_by_level to undefined, keeps Clear visible, and × removes the blank row and returns Lv 6 to the dropdown.
  view.control('skill-level-add').props.onClick()
  assert.deepEqual(skillRows().map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5, 6])
  assert.equal(valueOf(view.control('skill-level-6')), 1)
  assert.equal(valueOf(view.control('skill-level-add-select')), '7')
  view.control('skill-level-6').props.onInput(inputEvent(''))
  assert.deepEqual(skillRows().map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5, 6], 'Clearing sole Lv 6 input keeps the row mounted while editing')
  assert.equal(Boolean(skillRows().find(n => n.props['data-skill-level'] === 6).props.classList?.['is-set']), false)
  assert.ok(view.control('clear-skill-inventory'), 'Clear stays visible while a blank extra row exists')
  submit('compare-inputs')
  assert.equal(requests.at(-1).options.overrides.skill_gems_by_level, undefined, 'Blank sole Lv 6 leaves skill_gems_by_level undefined')
  assert.equal(address.location.search, '', 'Blank sole Lv 6 omits skinv from share URL')
  view.control('skill-level-6-remove').props.onClick()
  assert.deepEqual(skillRows().map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5])
  assertAbsent(view.control('clear-skill-inventory'))
  const optionsAfterRemove6 = view.control('skill-level-add-select').children.filter(c => c.type === 'option').map(c => Number(c.props.value))
  assert.equal(optionsAfterRemove6[0], 6, 'Removed blank Lv 6 returns to Add level dropdown')
  // Re-add Lv 6, type 4, then remove via × cleanly.
  view.control('skill-level-add-select').props.onChange({ currentTarget: { value: '6' } })
  view.control('skill-level-add').props.onClick()
  view.control('skill-level-6').props.onInput(inputEvent('4'))
  assert.equal(valueOf(view.control('skill-level-6')), 4)
  view.control('skill-level-6-remove').props.onClick()
  assert.deepEqual(skillRows().map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5])

  // Clear restores hidden Lv 1–5 rows, clears all counts, and resets Add level to Lv 6.
  view.control('skill-level-1-remove').props.onClick()
  assert.deepEqual(skillRows().map(n => n.props['data-skill-level']), [2, 3, 4, 5])
  view.control('clear-skill-inventory').props.onClick()
  assert.deepEqual(skillRows().map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5])
  for (const level of [1, 2, 3, 4, 5]) assert.equal(valueOf(view.control(`skill-level-${level}`)), '')
  assert.equal(valueOf(view.control('skill-level-add-select')), '6')
  assertAbsent(view.control('clear-skill-inventory'))

  // Global Reset also restores hidden default Lv 1–5 rows.
  view.control('skill-level-1-remove').props.onClick()
  view.control('skill-level-5-remove').props.onClick()
  assert.deepEqual(skillRows().map(n => n.props['data-skill-level']), [2, 3, 4])
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.deepEqual(skillRows().map(n => n.props['data-skill-level']), [1, 2, 3, 4, 5])
  assert.equal(valueOf(view.control('skill-level-add-select')), '6')
  assertAbsent(view.control('clear-skill-inventory'))

  view.dispose()
})

test('Per-minion support sockets control in MinionPool updates summaries, worker overrides, results, Save, Share URL, Default revert, and Reset', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t, '')
  const requests = []
  const workers = []
  class ControlledWorker {
    constructor() { workers.push(this) }
    postMessage(request) { this.request = request; requests.push(request) }
    terminate() {}
  }
  const mount = (share = undefined) => clientView(t, ControlledWorker, 'default', { compareFeedbackMinMs: 0, share }, v => v.MinionOptions({ compareFeedbackMinMs: 0, share }))
  let view = await mount()
  const form = () => view.nodes().find(n => n.type === 'form' && n.props?.id === 'minion-planning')
  const submit = (name = 'compare-inputs') => form().props.onSubmit({ preventDefault() {}, submitter: { name } })
  const respond = () => {
    const worker = workers.at(-1)
    const result = compareMinionOptions(worker.request.journal, worker.request.research, worker.request.options)
    worker.onmessage({ data: { result, requestId: worker.request.requestId } })
    return result
  }
  const summaryText = step => text(view.nodes().find(n => n.type === 'details' && n.props?.['data-step'] === step).children[0].children[0].children.find(c => c.props?.class === 'step-collapsed-summary'))
  const sidebar = () => view.nodes().find(n => n.type === 'aside' && n.props?.class?.includes('setup-sidebar'))
  const optionLabels = control => control.children.filter(c => c.type === 'option').map(c => text(c))

  // Default state: select renders for minions and Spectres, defaults to Default (4), no custom class, Reset all sockets hidden.
  for (const id of ['warrior', 'frost-mage', 'sniper', 'frost-wraith', 'lightning-wraith']) {
    const select = view.control(`${id}-support-sockets`)
    assert.ok(select, `${id}-support-sockets select renders`)
    assert.equal(valueOf(select), '', `${id}-support-sockets defaults to empty Default value`)
    assert.equal(Boolean(select.props.classList?.['is-custom']), false, `${id}-support-sockets is not marked is-custom by default`)
    assert.deepEqual(optionLabels(select), ['Default (4)', '2 sockets', '3 sockets', '4 sockets', '5 sockets'])
    assert.match(select.props['aria-label'], /^Support sockets for /)
    assert.match(select.props.title, /Default support sockets per skill.*2 to 5 sockets/)
    assert.doesNotMatch(select.props.title, /Jeweller/)
    assert.doesNotMatch(`${select.props['aria-label']} ${select.props.title}`, /;/)
  }
  assertAbsent(view.control('reset-all-sockets'))
  assert.deepEqual(requests.at(-1).options.overrides, publicDefaultInputs)
  assert.equal(address.location.search, '')

  // Switching global support sockets to 2 updates every Default option label to Default (2).
  view.control('support-sockets').props.onChange({ currentTarget: { value: '2' } })
  assert.equal(optionLabels(view.control('frost-mage-support-sockets'))[0], 'Default (2)')
  assert.equal(optionLabels(view.control('sniper-support-sockets'))[0], 'Default (2)')
  assert.equal(optionLabels(view.control('frost-wraith-support-sockets'))[0], 'Default (2)')
  assert.match(summaryText('step2'), /2 sockets/)
  assert.match(text(view.control('require-full-supports').parent), /Require full support sets \(2 per skill\)/)

  // Setting Frost Mage to 4 sockets writes groups['frost-mage'].support_sockets: 4 without touching other minions.
  view.control('frost-mage-support-sockets').props.onChange({ currentTarget: { value: '4' } })
  assert.equal(valueOf(view.control('frost-mage-support-sockets')), '4')
  assert.equal(Boolean(view.control('frost-mage-support-sockets').props.classList?.['is-custom']), true)
  assert.equal(valueOf(view.control('sniper-support-sockets')), '')
  assert.equal(Boolean(view.control('sniper-support-sockets').props.classList?.['is-custom']), false)
  assert.ok(view.control('reset-all-sockets'), 'Reset all sockets appears when a per-minion override is active')

  // Step 2 summary, Require full support sets label, setup sidebar, and Current overrides all reflect 2–4 mixed range.
  assert.match(summaryText('step2'), /2–4 sockets/)
  assert.match(text(sidebar()), /2–4 sockets/)
  assert.match(text(sidebar()), /limit · 2–4 sockets/)
  const fullLabel = text(view.control('require-full-supports').parent)
  assert.match(fullLabel, /Require full support sets \(2–4 per skill · per-minion overrides\)/)
  assert.match(fullLabel, /allow 0–4 supports per skill/)
  assert.match(fullLabel, /require every active skill to fill all of its configured sockets/)
  assert.doesNotMatch(`${summaryText('step2')} ${text(sidebar())} ${fullLabel}`, /;/)
  assert.match(text(view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')), /Skeletal Frost Mage · Support sockets4/)

  // Compare applies mixed overrides to worker, updates Share URL, and renders mixed results header.
  submit('compare-inputs')
  const applied = requests.at(-1).options.overrides
  assert.equal(applied.support_sockets, 2)
  assert.equal(applied.groups?.['frost-mage']?.support_sockets, 4)
  assert.equal(applied.groups?.sniper, undefined)
  assert.equal(applied.groups?.['frost-wraith'], undefined)
  const sharedQuery = address.location.search
  assert.match(sharedQuery, /sock=2/)
  assert.match(sharedQuery, /groups=/)
  assert.match(decodeURIComponent(sharedQuery), /"frost-mage":\{"support_sockets":4\}/)

  const computed = respond()
  const resultsDrawerText = text(view.nodes().find(n => n.props?.class?.includes('results-coverage-drawer')))
  assert.match(resultsDrawerText, /2–4 support sockets per active skill \(per-skill overrides\)\./)
  assert.match(resultsDrawerText, /Support sockets: 2–4 per skill \(per-skill overrides\)/)
  const cardsText = text(view.nodes().find(n => n.props?.id === 'generated-minion-options'))
  assert.match(cardsText, /4 planned sockets/)
  assert.match(cardsText, /2 planned sockets/)
  assert.ok(computed.rows.some(r => r.candidate.allocations.some(a => a.group === 'frost-mage' && a.supports.length === 4)))
  for (const row of computed.rows) {
    for (const alloc of row.candidate.allocations) {
      assert.ok(alloc.supports.length <= (alloc.group === 'frost-mage' ? 4 : 2))
    }
  }

  // Save inputs persists groups['frost-mage'].support_sockets in localStorage and restores cleanly on remount.
  submit('save-inputs')
  const savedPayload = JSON.parse(items.get(savedInputsKey))
  assert.equal(savedPayload.support_sockets, 2)
  assert.equal(savedPayload.groups?.['frost-mage']?.support_sockets, 4)
  assert.equal(savedPayload.groups?.sniper, undefined)
  view.dispose()

  const restoredFromSave = await mount()
  assert.equal(valueOf(restoredFromSave.control('support-sockets')), '2')
  assert.equal(valueOf(restoredFromSave.control('frost-mage-support-sockets')), '4')
  assert.equal(Boolean(restoredFromSave.control('frost-mage-support-sockets').props.classList?.['is-custom']), true)
  assert.equal(valueOf(restoredFromSave.control('sniper-support-sockets')), '')
  restoredFromSave.dispose()

  // Share URL round-trip restores per-minion select value even when localStorage is empty.
  items.clear()
  const decodedShare = decodeShareUrl(sharedQuery, research)
  assert.equal(decodedShare.error, undefined)
  view = await mount(decodedShare)
  assert.equal(valueOf(view.control('support-sockets')), '2')
  assert.equal(valueOf(view.control('frost-mage-support-sockets')), '4')
  assert.equal(Boolean(view.control('frost-mage-support-sockets').props.classList?.['is-custom']), true)
  assert.equal(valueOf(view.control('sniper-support-sockets')), '')
  assert.equal(valueOf(view.control('frost-wraith-support-sockets')), '')

  // Setting Frost Mage back to Default deletes groups['frost-mage'].support_sockets and strips groups from Share URL.
  view.control('frost-mage-support-sockets').props.onChange({ currentTarget: { value: '' } })
  assert.equal(valueOf(view.control('frost-mage-support-sockets')), '')
  assert.equal(Boolean(view.control('frost-mage-support-sockets').props.classList?.['is-custom']), false)
  assertAbsent(view.control('reset-all-sockets'))
  assert.match(summaryText('step2'), /2 sockets/)
  assert.doesNotMatch(summaryText('step2'), /2–4 sockets/)
  submit('compare-inputs')
  assert.equal(requests.at(-1).options.overrides.groups?.['frost-mage'], undefined)
  assert.equal(address.location.search, '?v=4&sock=2')

  // Explicit 3 vs Default (3) through the actual select controls: changing global default to 4 keeps explicit 3 pinned.
  view.control('support-sockets').props.onChange({ currentTarget: { value: '3' } })
  view.control('frost-mage-support-sockets').props.onChange({ currentTarget: { value: '3' } })
  assert.equal(valueOf(view.control('frost-mage-support-sockets')), '3')
  assert.equal(Boolean(view.control('frost-mage-support-sockets').props.classList?.['is-custom']), true)
  assert.equal(valueOf(view.control('sniper-support-sockets')), '')
  assert.equal(optionLabels(view.control('sniper-support-sockets'))[0], 'Default (3)')
  view.control('support-sockets').props.onChange({ currentTarget: { value: '4' } })
  assert.equal(valueOf(view.control('frost-mage-support-sockets')), '3')
  assert.equal(Boolean(view.control('frost-mage-support-sockets').props.classList?.['is-custom']), true)
  assert.equal(valueOf(view.control('sniper-support-sockets')), '')
  assert.equal(optionLabels(view.control('sniper-support-sockets'))[0], 'Default (4)')
  assert.match(summaryText('step2'), /3–4 sockets/)
  view.control('reset-all-sockets').props.onClick()

  // Disable all with a custom override falls back to the global default (no disabled override leak in summaries).
  view.control('support-sockets').props.onChange({ currentTarget: { value: '2' } })
  view.control('frost-mage-support-sockets').props.onChange({ currentTarget: { value: '4' } })
  assert.match(summaryText('step2'), /2–4 sockets/)
  assert.match(text(view.nodes().find(n => n.type === 'label' && n.children.some(c => c?.props?.name === 'require-full-supports'))), /require every active skill to fill all of its configured sockets/)
  view.control('minion-pool-disable-all').props.onClick()
  assert.match(summaryText('step2'), /2 sockets/)
  assert.doesNotMatch(summaryText('step2'), /2–4 sockets/)
  assert.doesNotMatch(text(view.nodes().find(n => n.props?.class?.includes('setup-sidebar'))), /2–4 sockets/)
  view.control('minion-pool-enable-all').props.onClick()

  // Hidden Spectre with both support_sockets and effective_level: Reset all sockets clears only support_sockets on the applied payload.
  view.dispose()
  items.clear()
  const hiddenQuery = encodeShareUrl({
    overrides: {
      ...publicDefaultInputs,
      effective_level: 5,
      support_sockets: 2,
      groups: {
        'frost-mage': { effective_level: 8, support_sockets: 5 },
        'vaal-guard': { effective_level: 10, support_sockets: 3 },
      },
    },
    metric: 'averageDps',
    case: 'default',
    includeSupportVariants: false,
  }, research)
  address.location.search = hiddenQuery
  view = await mount(decodeShareUrl(hiddenQuery, research))
  assertAbsent(view.control('vaal-guard-support-sockets'))
  assert.ok(view.control('reset-all-sockets'), 'Reset all sockets appears even when a hidden Spectre holds an override')
  view.control('reset-all-sockets').props.onClick()
  assert.equal(valueOf(view.control('frost-mage-support-sockets')), '')
  assertAbsent(view.control('reset-all-sockets'))
  assert.ok(view.control('reset-all-levels'), 'Reset all sockets preserves custom per-minion levels')
  submit('compare-inputs')
  assert.equal(requests.at(-1).options.overrides.groups?.['frost-mage']?.support_sockets, undefined)
  assert.equal(requests.at(-1).options.overrides.groups?.['frost-mage']?.effective_level, 8)
  assert.equal(requests.at(-1).options.overrides.groups?.['vaal-guard']?.support_sockets, undefined)
  assert.equal(requests.at(-1).options.overrides.groups?.['vaal-guard']?.effective_level, 10)

  // Global Reset clears per-minion overrides, global sockets, and Share URL cleanly.
  view.control('frost-mage-support-sockets').props.onChange({ currentTarget: { value: '5' } })
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(valueOf(view.control('support-sockets')), '4')
  assert.equal(valueOf(view.control('frost-mage-support-sockets')), '')
  assert.equal(optionLabels(view.control('frost-mage-support-sockets'))[0], 'Default (4)')
  assertAbsent(view.control('reset-all-sockets'))
  assert.equal(requests.at(-1).options.overrides.groups?.['frost-mage'], undefined)
  assert.equal(address.location.search, '')

  view.dispose()
})

test('Advanced assumptions Fight horizon and Rage mode selector persist via localStorage, JSON/YAML export, and rmode=steady share URL', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t)
  const requests = []
  const WorkerClass = class {
    postMessage(request) {
      requests.push(request)
      const result = compareMinionOptions(journal, research, request.options)
      this.onmessage?.({ data: { type: 'result', id: request.id, result } })
    }
    terminate() {}
  }
  const mount = (share = undefined) => clientView(t, WorkerClass, 'default', { compareFeedbackMinMs: 0, share }, v => v.MinionOptions({ compareFeedbackMinMs: 0, share }))
  let view = await mount()
  const submit = name => view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name } })

  // Default state: Fight horizon label covers Armour Break & Rage, Rage mode defaults to ramped, share URL is clean.
  const horizonInput = view.control('armour-break-horizon')
  assert.ok(horizonInput, 'Fight horizon input exists')
  assert.match(text(horizonInput.parent), /Fight horizon \(Armour Break & Rage\) · seconds/)
  const rageSelect = view.control('rage-mode')
  assert.ok(rageSelect, 'Rage mode selector exists')
  assert.equal(valueOf(rageSelect), 'ramped')
  assert.equal(address.location.search, '')

  // Switching to Steady-state 30 Rage updates draft, Current overrides, share URL (rmode=steady), and localStorage.
  rageSelect.props.onChange({ currentTarget: { value: 'steady' } })
  assert.equal(valueOf(view.control('rage-mode')), 'steady')
  horizonInput.props.onInput(inputEvent('10'))
  submit('save-inputs')
  assert.equal(requests.at(-1).options.overrides.combat?.rage_mode, 'steady')
  assert.equal(requests.at(-1).options.overrides.combat?.armour_break_horizon_seconds, 10)
  assert.match(address.location.search, /combat=armour_break_horizon_seconds:10&rmode=steady/)
  const saved = JSON.parse(items.get(savedInputsKey))
  assert.equal(saved.combat?.rage_mode, 'steady')
  assert.equal(saved.combat?.armour_break_horizon_seconds, 10)
  const overridesPanel = view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')
  assert.match(text(overridesPanel), /Rage mode.*Steady-state 30 Rage/)
  assert.match(text(overridesPanel), /Fight horizon \(Armour Break & Rage\).*10 seconds/)

  // Reloading from localStorage preserves steady mode and custom horizon.
  view.dispose()
  view = await mount()
  assert.equal(valueOf(view.control('rage-mode')), 'steady')
  assert.equal(valueOf(view.control('armour-break-horizon')), 10)

  // Reloading from share URL with empty localStorage restores rmode=steady cleanly.
  const sharedQuery = address.location.search
  view.dispose()
  items.clear()
  address.location.search = sharedQuery
  const decoded = decodeShareUrl(sharedQuery, research)
  assert.equal(decoded.error, undefined)
  view = await mount(decoded)
  assert.equal(valueOf(view.control('rage-mode')), 'steady')
  assert.equal(valueOf(view.control('armour-break-horizon')), 10)

  // Returning to default ramped mode and default horizon omits both from share URL.
  view.control('rage-mode').props.onChange({ currentTarget: { value: 'ramped' } })
  view.control('armour-break-horizon').props.onInput(inputEvent(''))
  submit('compare-inputs')
  assert.equal(valueOf(view.control('rage-mode')), 'ramped')
  assert.equal(requests.at(-1).options.overrides.combat?.rage_mode, undefined)
  assert.equal(address.location.search, '')

  view.dispose()
})

test('Advanced assumptions Effective Chaos resistance input updates worker overrides, boss preview, target summary, Copy, Super copy, AreaPowerDrawer, Save/Reset, and share URL with zero semicolons', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t)
  const requests = []
  const WorkerClass = class {
    postMessage(request) {
      requests.push(request)
      const result = compareMinionOptions(journal, research, request.options)
      this.onmessage?.({ data: { type: 'result', id: request.id, result } })
    }
    terminate() {}
  }
  const mount = (share = undefined) => clientView(t, WorkerClass, 'default', { compareFeedbackMinMs: 0, share }, v => v.MinionOptions({ compareFeedbackMinMs: 0, share }))
  let view = await mount()
  const submit = name => view.nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name } })

  // Default state: input exists beside Cold/Fire/Lightning, placeholder is 0, share URL is empty, target summary shows Chaos 0%.
  const chaosInput = view.control('enemy-chaos-resistance')
  assert.ok(chaosInput, 'Effective Chaos resistance input exists')
  assert.equal(chaosInput.props.min, '-100')
  assert.equal(chaosInput.props.max, '100')
  assert.equal(chaosInput.props.step, 'any')
  assert.equal(chaosInput.props.placeholder, '0')
  assert.equal(valueOf(chaosInput), '')
  assert.match(text(chaosInput.parent), /Effective Chaos resistance %/)
  assert.match(text(chaosInput.parent), /Blank uses the target default\. Affects Poison and Chaos hits\./)
  assert.doesNotMatch(text(chaosInput.parent), /;/)
  const fullText = () => view.nodes().map(text).join('\n')
  assert.equal(address.location.search, '')
  assert.match(fullText(), /Cold \/ Fire \/ Lightning 30% \/ 30% \/ 30% · Chaos 0%/)

  // Editing Effective Chaos resistance to 50 with a Boss preset updates Boss preview, Current overrides, worker payload, target summary, Copy, Super copy, AreaPowerDrawer, localStorage, and share URL.
  view.control('boss-preset').props.onChange({ currentTarget: { value: 'arbiter-of-ash' } })
  chaosInput.props.onInput(inputEvent('50'))
  const bossPreview = view.nodes().find(n => n.props?.['data-boss-preset-preview'] === 'arbiter-of-ash')
  assert.ok(bossPreview, 'Boss preset preview renders')
  assert.match(text(bossPreview), /Cold -15% · Fire 45% · Ltng 0% · Chaos 50%/)
  assert.match(text(bossPreview), /Custom override \(preset Cold -15% · Fire 45% · Lightning 0% · Chaos 0%\)/)

  const overridesPanel = view.nodes().find(n => n.props?.['aria-label'] === 'Current overrides')
  assert.match(text(overridesPanel), /Effective Chaos resistance.*50%/)

  submit('save-inputs')
  assert.equal(requests.at(-1).options.overrides.target?.chaos_resistance, 50)
  assert.equal(requests.at(-1).options.overrides.target?.boss_preset, 'arbiter-of-ash')
  assert.equal(address.location.search, '?v=4&boss=arbiter-of-ash&target=chaos_resistance:50')
  const saved = JSON.parse(items.get(savedInputsKey))
  assert.equal(saved.target?.chaos_resistance, 50)
  assert.match(fullText(), /Cold \/ Fire \/ Lightning -15% \/ 45% \/ 0% · Chaos 50%/)

  // Open AreaPowerDrawer on #1 card and verify both Boss panel and scope note show Chaos 50%.
  const areaDrawer = view.nodes().find(n => n.type === 'details' && n.props?.class === 'area-power-drawer')
  assert.ok(areaDrawer, 'AreaPowerDrawer renders')
  areaDrawer.props.onToggle({ currentTarget: { open: true } })
  assert.match(text(areaDrawer), /Cold -15% · Fire 45% · Lightning 0% · Chaos 50%/)
  assert.doesNotMatch(text(areaDrawer), /;/)

  // Copy and Super copy on #1 card both report Chaos 50% with zero semicolons.
  const copyBtn = view.nodes().find(n => n.type === 'button' && text(n) === 'Copy')
  const superCopyBtn = view.nodes().find(n => n.type === 'button' && text(n) === 'Super copy')
  assert.ok(copyBtn && superCopyBtn)
  await copyBtn.props.onClick()
  const copiedShort = address.copied.at(-1)
  assert.match(copiedShort, /Target: .*Cold \/ Fire \/ Lightning -15% \/ 45% \/ 0% · Chaos 50%/)
  assert.doesNotMatch(copiedShort, /;/)

  await superCopyBtn.props.onClick()
  const copiedSuper = address.copied.at(-1)
  assert.match(copiedSuper, /\*\*Enemy Resistances\*\*: Cold -15% · Fire 45% · Lightning 0% · Chaos 50%/)
  assert.doesNotMatch(copiedSuper, /;/)

  // Export JSON and Export YAML both serialize target.chaos_resistance cleanly.
  const exportedBlobs = []
  const origCreateObj = URL.createObjectURL
  const origRevokeObj = URL.revokeObjectURL
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document')
  URL.createObjectURL = blob => { exportedBlobs.push(blob); return `blob:chaos-${exportedBlobs.length}` }
  URL.revokeObjectURL = () => {}
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({ click() {} }) } })
  t.after(() => {
    URL.createObjectURL = origCreateObj
    URL.revokeObjectURL = origRevokeObj
    if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document
  })
  view.control('export-planning-json').props.onClick()
  await view.control('export-planning-yaml').props.onClick()
  assert.equal(exportedBlobs.length, 2)
  const exportedJson = JSON.parse(await exportedBlobs[0].text())
  assert.equal(exportedJson.target?.chaos_resistance, 50)
  const exportedYamlText = await exportedBlobs[1].text()
  assert.match(exportedYamlText, /chaos_resistance:\s*50/)

  // Invalid Chaos resistance (> 100) is rejected on save without overwriting saved inputs.
  const beforeCount = requests.length
  view.control('enemy-chaos-resistance').props.onInput(inputEvent('101'))
  submit('save-inputs')
  assert.equal(requests.length, beforeCount)
  assert.equal(JSON.parse(items.get(savedInputsKey)).target?.chaos_resistance, 50)

  // Reloading from localStorage restores Effective Chaos resistance = 50 cleanly.
  view.dispose()
  view = await mount()
  assert.equal(valueOf(view.control('enemy-chaos-resistance')), 50)

  // Reloading from share URL with empty localStorage restores chaos_resistance = 50 cleanly.
  const sharedQuery = address.location.search
  view.dispose()
  items.clear()
  address.location.search = sharedQuery
  const decoded = decodeShareUrl(sharedQuery, research)
  assert.equal(decoded.error, undefined)
  view = await mount(decoded)
  assert.equal(valueOf(view.control('enemy-chaos-resistance')), 50)

  // Reset default assumptions clears target.chaos_resistance back to blank (0% placeholder) and clean share URL.
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(valueOf(view.control('enemy-chaos-resistance')), '')
  assert.equal(view.control('enemy-chaos-resistance').props.placeholder, '0')
  assert.equal(requests.at(-1).options.overrides.target?.chaos_resistance, undefined)
  assert.equal(address.location.search, '')
  assert.match(fullText(), /Cold \/ Fire \/ Lightning 30% \/ 30% \/ 30% · Chaos 0%/)

  view.dispose()
})

test('Theorycrafter action timing applies sceptre_mods attack and cast speed and matches Copy text', async t => {
  const sceptreMods = { ally_attack_speed_percent: 30, ally_cast_speed_percent: 25 }
  const sceptreOverrides = {
    spirit: 4,
    free_warriors_from_sceptre: 2,
    effective_level: 10,
    quality: 0,
    sceptre_mods: sceptreMods,
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [
      s.id,
      s.id === 'frost-mage' ? { base_spirit: [2, 2] } : s.id === 'warrior' ? { summoned: true } : { summoned: false },
    ])),
  }
  const result = compareMinionOptions(defaultPublicJournal, research, { overrides: sceptreOverrides })
  assert.ok(result.rows.length > 0)
  assert.deepEqual(result.assumptions.sceptre_mods, sceptreMods)

  const actionsSeen = new Set()
  const expectedTimingTexts = []
  for (const row of result.rows) {
    for (const a of row.candidate.allocations) {
      const skill = result.snapshot.groups.find(g => g.id === a.group).skill
      actionsSeen.add(skill.delivery.action)
      const withSceptre = minionActionSummary(skill, a.supports, result.assumptions.sceptre_mods)
      const withoutSceptre = minionActionSummary(skill, a.supports)
      assert.notEqual(withSceptre, withoutSceptre, `${skill.name} timing must differ from unsceptred baseline`)
      expectedTimingTexts.push(`${skill.name} action timing: ${withSceptre}`)
    }
  }
  assert.ok(actionsSeen.has('attack'), 'Tested lineup includes an attack minion affected by ally_attack_speed_percent')
  assert.ok(actionsSeen.has('cast'), 'Tested lineup includes a cast minion affected by ally_cast_speed_percent')

  const workers = []
  const view = await clientView(t, class { constructor() { workers.push(this) } postMessage() {} terminate() {} })
  workers.at(-1).onmessage({ data: { result } })

  const theorycrafterTimingItems = view.nodes()
    .filter(node => node.type === 'li' && text(node).includes(' action timing: '))
    .map(node => text(node))
  assert.deepEqual(theorycrafterTimingItems, expectedTimingTexts)

  const topRow = result.rows[0]
  const topCard = view.nodes().find(node => node.props?.['data-candidate-id'] === topRow.candidate.id)
  const topCardText = text(topCard)
  for (const a of topRow.candidate.allocations) {
    const skill = result.snapshot.groups.find(g => g.id === a.group).skill
    const withSceptre = minionActionSummary(skill, a.supports, result.assumptions.sceptre_mods)
    const withoutSceptre = minionActionSummary(skill, a.supports)
    assert.ok(topCardText.includes(`${skill.name} action timing: ${withSceptre}`), `Theorycrafter card shows sceptred timing for ${skill.name}`)
    assert.ok(!topCardText.includes(`${skill.name} action timing: ${withoutSceptre}`), `Theorycrafter card omits unsceptred baseline timing for ${skill.name}`)
  }

  const writes = []
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) { writes.push(value) } } } })
  t.after(() => { if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator); else delete globalThis.navigator })
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.equal(writes.length, 1)
  assert.doesNotMatch(writes[0], /;/)

  for (const a of topRow.candidate.allocations) {
    const skill = result.snapshot.groups.find(g => g.id === a.group).skill
    const expectedSummary = minionActionSummary(skill, a.supports, result.assumptions.sceptre_mods)
    assert.ok(writes[0].includes(expectedSummary), `Copy text matches Theorycrafter action timing for ${skill.name}`)
  }

  const ssrView = await views(t)
  const html = render(() => ssrView.GeneratedResults({ result }))
  for (const a of topRow.candidate.allocations) {
    const skill = result.snapshot.groups.find(g => g.id === a.group).skill
    const expectedSummary = minionActionSummary(skill, a.supports, result.assumptions.sceptre_mods)
    assert.ok(html.includes(`<strong>${skill.name} action timing:</strong> ${expectedSummary}`), `SSR Theorycrafter HTML renders sceptred timing for ${skill.name}`)
  }

  view.dispose()
})

test('Front door states the use case with example line, neutral defaults, explicit ?v=4 default copy, and v=1 share-link restore', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t, '')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))

  const lede = view.nodes().find(n => n.type === 'p' && n.props?.class === 'lede')
  const example = view.nodes().find(n => n.type === 'p' && n.props?.class === 'lede-example')
  const defaultsHint = view.nodes().find(n => n.props?.['data-defaults-hint'] === 'early-campaign')
  assert.ok(lede && example && defaultsHint, 'Front door use-case line, example line, and early-campaign defaults hint all render')
  assert.equal(text(lede), 'Enter your Spirit and the minion gems you have. Summoner of Exile ranks the strongest minion lineups for that Spirit by damage, durability, and Freeze.')
  assert.equal(text(example), 'Example: with 220 Spirit at gem level 7, it compares Frost Mages, Arsonists, Snipers, and supports to find your highest-scoring setup.')
  assert.match(text(defaultsHint), /^Early campaign starting assumptions\./)
  assert.doesNotMatch(`${text(lede)}\n${text(example)}\n${text(defaultsHint)}`, /;/)

  // Early campaign first-visit defaults: Rattling Sceptre (2 free Warriors), 220 Spirit, gem level 7, +1 minion level, Infernal Hound locked.
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true)
  assert.equal(sceptreRadio(view, 'other').props.checked, false)
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2)
  assert.equal(valueOf(view.control('spirit')), 220)
  assert.equal(valueOf(view.control('effective-level')), 7)
  assertAbsent(view.control('hound-presence'), 'Infernal Hound starts locked and hidden for non-Infernalists')

  // Copying a default setup emits explicit ?v=4 so reopening it over different localStorage saved inputs loads the default setup.
  await view.control('copy-share-link').props.onClick()
  const copiedDefault = address.copied.at(-1)
  assert.equal(new URL(copiedDefault).search, '?v=4', 'Copy share link on default setup keeps ?v=4 version marker')
  assert.equal(address.location.search, '?v=4', 'Address bar carries ?v=4 after copying default share link')
  view.dispose()
  items.set(savedInputsKey, JSON.stringify({ spirit: 250, free_warriors_from_sceptre: 0, effective_level: 14 }))
  address.location.search = new URL(copiedDefault).search
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(valueOf(view.control('spirit')), 220, 'Reopening ?v=4 overrides recipient localStorage saved Spirit')
  assert.equal(valueOf(view.control('effective-level')), 7, 'Reopening ?v=4 overrides recipient localStorage saved Gem level')
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true, 'Reopening ?v=4 restores Rattling Sceptre (2 free Warriors)')
  assertAbsent(view.control('hound-presence'), 'Reopening ?v=4 keeps Infernal Hound locked')

  // Show unavailable exposes Infernal Hound with manual unlock still possible.
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  const houndBox = view.control('hound-presence')
  assert.ok(houndBox, 'Show unavailable reveals Infernal Hound')
  assert.equal(houndBox.props.checked, false)
  assert.equal(houndBox.props.disabled, false, 'Users can manually check Infernal Hound to unlock it in Step 2')
  assert.match(text(houndBox.parent), /Requires Infernalist ascendancy — check to unlock, or pick Infernalist in Step 0\./)
  houndBox.props.onChange({ currentTarget: { checked: true } })
  assert.equal(view.control('hound-presence').props.checked, true)
  view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: null })
  assert.equal(address.location.search, '?v=4&on=hound')

  // Pre-pos-bc94 v=1 links preserve 2 free Warriors (when fw omitted) AND legacy Hound availability (available, unchecked), even for Lich.
  view.dispose()
  items.clear()
  address.location.search = '?v=1&spirit=180&lvl=10&asc=lich'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true, 'v=1 link with omitted fw restores Rattling Sceptre (2 free Warriors)')
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2)
  assert.equal(valueOf(view.control('spirit')), 180)
  assert.equal(valueOf(view.control('effective-level')), 10)
  assert.ok(view.control('hound-presence'), 'v=1 Lich link preserves legacy Infernal Hound availability in Step 2')
  assert.equal(view.control('hound-presence').props.checked, false)

  // Loading ?v=1&fw=0 and clicking Copy share link emits a versioned ?v=4 URL that overrides recipient saved inputs on reopen.
  view.dispose()
  address.location.search = '?v=1&fw=0'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(sceptreRadio(view, 'other').props.checked, true)
  assert.ok(view.control('hound-presence'), '?v=1&fw=0 preserves legacy Hound availability')
  await view.control('copy-share-link').props.onClick()
  const copiedV1Fw0 = address.copied.at(-1)
  assert.ok(new URL(copiedV1Fw0).search.startsWith('?v=4'), 'Copy share link after ?v=1&fw=0 keeps ?v=4 version marker')
  view.dispose()
  items.set(savedInputsKey, JSON.stringify({ spirit: 280, free_warriors_from_sceptre: 2, effective_level: 15 }))
  address.location.search = new URL(copiedV1Fw0).search
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(valueOf(view.control('spirit')), 100, 'Reopening copied ?v=1&fw=0 link overrides recipient saved inputs')
  assert.equal(sceptreRadio(view, 'other').props.checked, true)
  assert.ok(view.control('hound-presence'))

  // Links created under v=2 (between pos-bc94 and pos-hyp7.1) decode omitted fw to 0 (Other / no sceptre) and keep Hound locked!
  view.dispose()
  items.clear()
  address.location.search = '?v=2&spirit=150'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(valueOf(view.control('spirit')), 150)
  assert.equal(sceptreRadio(view, 'other').props.checked, true, 'v=2 link with omitted fw restores Other / no sceptre (0 free Warriors)')
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 0)
  assertAbsent(view.control('hound-presence'), 'v=2 link keeps Infernal Hound locked')
  view.dispose()
})

test('Legacy saves preserve Infernal Hound availability, neutral saves stay locked on remount, clearing Infernalist preserves copy eligibility, and deliberate Hound unlocks work with Infernalist + unlocked:false', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t, '')
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  const submitOf = (view, save = false) => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: save ? { name: 'save-inputs' } : null })
  const sidebarStatusOf = view => text(view.nodes().find(n => n.props?.class === 'setup-sidebar-status'))
  const selectAscOf = (view, value) => view.control('ascendancy-class').props.onChange({ currentTarget: { value: value === 'none' ? '' : value } })

  // 1a. Legacy sparse save without free_warriors_from_sceptre or groups.hound restores 2 free Warriors AND Infernal Hound available & unchecked.
  items.set(savedInputsKey, JSON.stringify({ spirit: 150, effective_level: 7 }))
  let view = await clientView(t, WorkerClass)
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2)
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.unlocked, true)
  assert.ok(view.control('hound-presence'), 'Legacy sparse save restores Infernal Hound visible without Show unavailable')
  assert.equal(view.control('hound-presence').props.checked, false, 'Legacy sparse save restores Infernal Hound unchecked')
  const legacySparseSnap = normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides)
  assert.equal(legacySparseSnap.groups.find(g => g.id === 'hound').eligible, true)
  assert.equal(legacySparseSnap.groups.find(g => g.id === 'hound').inputs.summoned.value, false)
  view.dispose()

  // 1b. Legacy save with free_warriors_from_sceptre: 0 and groups.hound.summoned: false restores 0 free Warriors AND Infernal Hound available & unchecked.
  items.set(savedInputsKey, JSON.stringify({ spirit: 150, free_warriors_from_sceptre: 0, groups: { hound: { summoned: false } } }))
  view = await clientView(t, WorkerClass)
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 0)
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.unlocked, true)
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.summoned, false)
  assert.ok(view.control('hound-presence'), 'Legacy hound.summoned:false save restores Infernal Hound visible without Show unavailable')
  assert.equal(view.control('hound-presence').props.checked, false)
  const legacyFalseSnap = normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides)
  assert.equal(legacyFalseSnap.groups.find(g => g.id === 'hound').eligible, true)
  assert.equal(legacyFalseSnap.groups.find(g => g.id === 'hound').inputs.summoned.value, false)
  view.dispose()

  // 1c. Saving a fresh default build writes savedInputsVersionKey='4', keeps savedInputsKey clean, remounts locked & hidden, and unlocks Hound when Infernalist is later selected.
  items.clear()
  view = await clientView(t, WorkerClass)
  submitOf(view, true)
  assert.equal(items.get(savedInputsVersionKey), '4', 'Save writes version 4 storage marker')
  assert.equal(JSON.parse(items.get(savedInputsKey)).groups?.hound, undefined, 'Saved default payload omits groups.hound cleanly')
  assert.equal(requests.at(-1).options.overrides.groups?.hound, undefined)
  assert.equal(sidebarStatusOf(view), 'Saved')
  view.dispose()
  view = await clientView(t, WorkerClass)
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2)
  assert.equal(requests.at(-1).options.overrides.groups?.hound, undefined)
  assertAbsent(view.control('hound-presence'), 'Remounted v4 save keeps Infernal Hound locked and hidden')
  assert.equal(sidebarStatusOf(view), 'Saved', 'Remounted v4 save reports no unsaved changes')
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides).groups.find(g => g.id === 'hound').eligible, false)
  selectAscOf(view, 'infernalist')
  submitOf(view, false)
  assert.ok(view.control('hound-presence'), 'Selecting Infernalist after remounting a v4 save unlocks Hound')
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides).groups.find(g => g.id === 'hound').eligible, true)
  view.dispose()

  // 1d. Saving an explicit Hound lock (?v=4&on=hound&pin=hound with groups.hound.unlocked:false) and remounting without query preserves the explicit lock even after selecting Infernalist.
  items.clear()
  address.location.search = '?v=4&on=hound&pin=hound&groups=%7B%22hound%22%3A%7B%22unlocked%22%3Afalse%7D%7D'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.unlocked, false)
  submitOf(view, true)
  assert.equal(items.get(savedInputsVersionKey), '4')
  assert.equal(JSON.parse(items.get(savedInputsKey)).groups?.hound?.unlocked, false)
  view.dispose()
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.unlocked, false, 'Remounting a v4 save preserves explicit groups.hound.unlocked:false')
  selectAscOf(view, 'infernalist')
  submitOf(view, false)
  const explicitLockInfernalistSnap = normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides)
  assert.equal(explicitLockInfernalistSnap.groups.find(g => g.id === 'hound').eligible, false, 'Explicit saved lock stays locked even after selecting Infernalist')
  assert.ok(explicitLockInfernalistSnap.diagnostics.some(d => d.code === 'pinned-unavailable'), 'Explicit saved lock preserves pinned-unavailable after selecting Infernalist')
  view.dispose()

  // 1e. Mounting a v=2 storage record with explicit groups.hound.unlocked:false also preserves the explicit lock and fw=0 even after selecting Infernalist.
  items.clear()
  items.set(savedInputsVersionKey, '2')
  items.set(savedInputsKey, JSON.stringify({ spirit: 120, effective_level: 7, required_groups: ['hound'], groups: { hound: { unlocked: false, summoned: true } } }))
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 0, 'v=2 save preserves omitted fw=0')
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.unlocked, false, 'Mounting a v=2 save preserves explicit groups.hound.unlocked:false')
  selectAscOf(view, 'infernalist')
  submitOf(view, false)
  const v2ExplicitLockSnap = normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides)
  assert.equal(v2ExplicitLockSnap.groups.find(g => g.id === 'hound').eligible, false, 'v=2 explicit Hound lock stays locked even after selecting Infernalist')
  assert.ok(v2ExplicitLockSnap.diagnostics.some(d => d.code === 'pinned-unavailable'), 'v=2 explicit Hound lock preserves pinned-unavailable after selecting Infernalist')
  view.dispose()

  // 2. Opening ?v=4&asc=inf&on=hound&pin=hound, clearing Infernalist, and copying the share link preserves Hound ineligibility and pinned-unavailable on reopen.
  items.clear()
  address.location.search = '?v=4&asc=inf&on=hound&pin=hound'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(view.control('ascendancy-class').props.value, 'infernalist')
  assert.equal(view.control('hound-presence').props.checked, true)
  selectAscOf(view, 'none')
  submitOf(view, false)
  const beforeCopyOverrides = requests.at(-1).options.overrides
  assert.equal(beforeCopyOverrides.ascendancy, undefined)
  assert.equal(beforeCopyOverrides.groups?.hound?.summoned, undefined, 'Clearing Infernalist clears dangling summoned:true on locked Hound')
  assert.deepEqual(beforeCopyOverrides.required_groups, ['hound'], 'Pin on Hound stays intact after clearing Infernalist')
  const beforeCopySnap = normalizeMinionPlanning(defaultPublicJournal, research, beforeCopyOverrides)
  assert.equal(beforeCopySnap.groups.find(g => g.id === 'hound').eligible, false)
  assert.ok(beforeCopySnap.diagnostics.some(d => d.code === 'pinned-unavailable'), 'Clearing Infernalist reports pinned-unavailable before copying')
  await view.control('copy-share-link').props.onClick()
  const copiedAfterClear = address.copied.at(-1)
  assert.equal(new URL(copiedAfterClear).search, '?v=4&pin=hound', 'Copied link omits on=hound so Hound stays ineligible on reopen')
  view.dispose()
  address.location.search = new URL(copiedAfterClear).search
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  const reopenedSnap = normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides)
  assert.equal(reopenedSnap.groups.find(g => g.id === 'hound').eligible, false, 'Reopened link keeps Hound ineligible')
  assert.ok(reopenedSnap.diagnostics.some(d => d.code === 'pinned-unavailable'), 'Reopened link preserves pinned-unavailable')
  view.dispose()

  // 3a. With asc=inf AND groups.hound.unlocked: false, checking Hound under Show unavailable unlocks Hound, preserves unlocked:true through Copy & reopen, and survives clearing Infernalist.
  items.clear()
  address.location.search = '?v=4&asc=inf&groups=%7B%22hound%22%3A%7B%22unlocked%22%3Afalse%7D%7D'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(view.control('ascendancy-class').props.value, 'infernalist')
  const lockedNote = view.nodes().find(n => n.props?.class === 'ascendancy-unlock-note')
  assert.equal(lockedNote?.props?.['data-hound-lock-state'], 'locked-override', 'Step 0 reflects explicit Hound lock override instead of claiming unlocked')
  assert.match(text(lockedNote), /Infernal Hound is locked by a saved override.*Show unavailable/)
  assert.doesNotMatch(text(lockedNote), /Infernal Hound unlocked/)
  assert.doesNotMatch(text(lockedNote), /;/)
  assertAbsent(view.control('hound-presence'), 'Explicit unlocked:false hides Hound even with Infernalist selected')
  view.control('show-unavailable-minions').props.onChange({ currentTarget: { checked: true } })
  const lockedHound = view.control('hound-presence')
  assert.ok(lockedHound, 'Show unavailable reveals explicitly locked Hound under Infernalist')
  assert.equal(lockedHound.props.checked, false)
  lockedHound.props.onChange({ currentTarget: { checked: true } })
  const unlockedNote = view.nodes().find(n => n.props?.class === 'ascendancy-unlock-note')
  assert.equal(unlockedNote?.props?.['data-hound-lock-state'], 'unlocked', 'Checking Hound under Show unavailable updates Step 0 status to unlocked')
  assert.match(text(unlockedNote), /Infernal Hound unlocked/)
  submitOf(view, false)
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.unlocked, true, 'Checking Hound under Show unavailable sets unlocked:true even with Infernalist selected')
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.summoned, true)
  const unlockedSnap = normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides)
  assert.equal(unlockedSnap.groups.find(g => g.id === 'hound').eligible, true)
  assert.equal(unlockedSnap.groups.find(g => g.id === 'hound').inputs.summoned.value, true)
  await view.control('copy-share-link').props.onClick()
  const copiedDeliberateUnlock = address.copied.at(-1)
  assert.equal(new URL(copiedDeliberateUnlock).search, '?v=4&asc=inf&on=hound&groups=%7B%22hound%22:%7B%22unlocked%22:true%7D%7D')
  view.dispose()
  address.location.search = new URL(copiedDeliberateUnlock).search
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.unlocked, true, 'Reopened copied link keeps deliberate unlocked:true under Infernalist')
  selectAscOf(view, 'none')
  submitOf(view, false)
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.unlocked, true, 'Clearing Infernalist preserves deliberate Hound unlock after reopening copied link')
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.summoned, true)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides).groups.find(g => g.id === 'hound').eligible, true)
  view.dispose()

  // 3b. With asc=inf AND groups.hound.unlocked: false, importing a PoB2 code with Infernal Hound sets unlocked:true and survives clearing Infernalist.
  items.clear()
  address.location.search = '?v=4&asc=inf&groups=%7B%22hound%22%3A%7B%22unlocked%22%3Afalse%7D%7D'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  const houndPobCode = await encodeXmlToPobCode(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build targetVersion="0_1"><PlayerStat stat="Spirit" value="150"/></Build>
	<Skills activeSkillSet="1"><SkillSet id="1">
		<Skill enabled="true">
			<Gem nameSpec="Summon Infernal Hound" skillId="SummonInfernalHoundPlayer" level="10" quality="0" enabled="true" count="1"/>
		</Skill>
	</SkillSet></Skills>
</PathOfBuilding2>`)
  view.control('pob-import-code').props.onInput({ currentTarget: { value: houndPobCode } })
  await view.control('import-pob-code').props.onClick()
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.unlocked, true, 'PoB2 Hound import keeps unlocked:true under Infernalist')
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.summoned, true)
  selectAscOf(view, 'none')
  submitOf(view, false)
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.unlocked, true, 'Clearing Infernalist after PoB2 Hound import keeps Hound unlocked')
  assert.equal(requests.at(-1).options.overrides.groups?.hound?.summoned, true)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides).groups.find(g => g.id === 'hound').eligible, true)
  view.dispose()
})

test('Save rolls back storage atomically when QuotaExceededError hits either savedInputsVersionKey or savedInputsKey', async t => {
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  const submitSave = view => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: 'save-inputs' } })

  for (const failingKey of [savedInputsVersionKey, savedInputsKey]) {
    await t.test(`QuotaExceededError on ${failingKey} from fresh neutral visit`, async t => {
      const { items, storage } = browserStorage(t)
      const originalSetItem = storage.setItem
      storage.setItem = (key, value) => {
        if (key === failingKey) {
          const err = new Error('QuotaExceededError')
          err.name = 'QuotaExceededError'
          throw err
        }
        return originalSetItem(key, value)
      }
      let view = await clientView(t, WorkerClass)
      view.control('spirit').props.onInput(inputEvent('220'))
      submitSave(view)
      assert.match(text(view.nodes().find(n => n.props?.role === 'alert')), /browser could not save/)
      assert.equal(items.has(savedInputsKey), false, 'Failed save leaves no partial payload')
      assert.equal(items.has(savedInputsVersionKey), false, 'Failed save leaves no orphaned version marker')
      view.dispose()
      storage.setItem = originalSetItem
      view = await clientView(t, WorkerClass)
      assert.equal(valueOf(view.control('spirit')), 220, 'Reload restores clean fresh default Spirit')
      assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2)
      assertAbsent(view.control('hound-presence'), 'Reload keeps Infernal Hound locked and hidden')
      view.dispose()
    })

    await t.test(`QuotaExceededError on ${failingKey} over an existing legacy save`, async t => {
      const legacyPayload = JSON.stringify({ spirit: 150, effective_level: 7 })
      const { items, storage } = browserStorage(t, { [savedInputsKey]: legacyPayload })
      const originalSetItem = storage.setItem
      let view = await clientView(t, WorkerClass)
      assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2)
      assert.ok(view.control('hound-presence'), 'Legacy save starts with Hound available')
      storage.setItem = (key, value) => {
        if (key === failingKey) {
          const err = new Error('QuotaExceededError')
          err.name = 'QuotaExceededError'
          throw err
        }
        return originalSetItem(key, value)
      }
      view.control('spirit').props.onInput(inputEvent('260'))
      submitSave(view)
      assert.match(text(view.nodes().find(n => n.props?.role === 'alert')), /browser could not save/)
      assert.equal(items.get(savedInputsKey), legacyPayload, 'Failed save preserves prior legacy payload verbatim')
      assert.equal(items.has(savedInputsVersionKey), false, 'Failed save rolls back version marker so legacy save is not misread as v2')
      view.dispose()
      storage.setItem = originalSetItem
      view = await clientView(t, WorkerClass)
      assert.equal(valueOf(view.control('spirit')), 150, 'Reload restores prior legacy Spirit')
      assert.equal(valueOf(view.control('gem-level-bonus')), 0, 'Reload restores the omitted legacy bonus')
      assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2, 'Reload preserves legacy Rattling Sceptre migration')
      assert.ok(view.control('hound-presence'), 'Reload preserves legacy Hound availability')
      assert.equal(view.control('hound-presence').props.checked, false)
      view.dispose()
    })

    for (const [version, freeWarriors] of [['2', 0], ['3', 2]]) {
      await t.test(`QuotaExceededError on ${failingKey} over an existing v=${version} save`, async t => {
        const payload = JSON.stringify({ spirit: 160, effective_level: 9 })
        const { items, storage } = browserStorage(t, { [savedInputsVersionKey]: version, [savedInputsKey]: payload })
        const originalSetItem = storage.setItem
        let view = await clientView(t, WorkerClass)
        assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, freeWarriors)
        assertAbsent(view.control('hound-presence'), 'Versioned save keeps Infernal Hound locked')
        storage.setItem = (key, value) => {
          if (key === failingKey) {
            const err = new Error('QuotaExceededError')
            err.name = 'QuotaExceededError'
            throw err
          }
          return originalSetItem(key, value)
        }
        view.control('spirit').props.onInput(inputEvent('260'))
        submitSave(view)
        assert.match(text(view.nodes().find(n => n.props?.role === 'alert')), /browser could not save/)
        assert.equal(items.get(savedInputsKey), payload, 'Failed save preserves the prior payload verbatim')
        assert.equal(items.get(savedInputsVersionKey), version, 'Failed save rolls back the version marker')
        view.dispose()
        storage.setItem = originalSetItem
        view = await clientView(t, WorkerClass)
        assert.equal(valueOf(view.control('spirit')), 160, 'Reload restores prior Spirit')
        assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, freeWarriors, 'Reload preserves the version’s free Warriors')
        assert.equal(valueOf(view.control('gem-level-bonus')), 0, 'Reload restores the omitted legacy bonus')
        assertAbsent(view.control('hound-presence'), 'Reload keeps Infernal Hound locked')
        view.dispose()
      })
    }
  }
})

test('Step 0 ascendancy picker covers all 10 classes and 27 ascendancies, quick chips, unmodeled/neutral notices, Infernal Hound unlock and re-lock, Save, Restore, Reset, Copy, and share URLs with zero semicolons', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t, '')
  const requests = [], workers = []
  const WorkerClass = class { constructor() { workers.push(this) } postMessage(request) { this.request = request; requests.push(request) } terminate() {} }
  let view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  const submit = save => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: { name: save ? 'save-inputs' : '' } })
  const step0 = () => view.nodes().find(n => n.type === 'section' && n.props?.['data-step'] === 'step0')
  const selectAsc = value => view.control('ascendancy-class').props.onChange({ currentTarget: { value: value === 'none' ? '' : value } })
  const noticeNode = () => view.nodes().find(n => n.props?.class?.includes('ascendancy-notice'))

  // Step 0 renders above Step 1 with all 10 optgroups and 27 ascendancies, defaulting to Not ascended yet.
  assert.ok(step0(), 'Step 0 section renders')
  const walk = node => !node || typeof node !== 'object' ? [] : [node, ...(node.children ?? []).flatMap(walk)]
  const select = view.control('ascendancy-class')
  const optgroups = walk(select).filter(n => n.type === 'optgroup')
  const options = optgroups.flatMap(g => walk(g).filter(n => n.type === 'option'))
  assert.equal(optgroups.length, 10, 'Step 0 select lists all 10 PoE2 1.0.0 base classes')
  assert.equal(options.length, 27, 'Step 0 select lists all 27 named PoE2 1.0.0 ascendancies')
  assert.equal(select.props.value, '')
  assert.equal(view.control('ascendancy-quick-none').props['aria-pressed'], true)
  assertAbsent(noticeNode())
  assertAbsent(view.control('hound-presence'))

  // Quick-pick Infernalist unlocks Infernal Hound automatically; switching to Blood Mage re-locks Hound and shows honest notice.
  view.control('ascendancy-quick-infernalist').props.onClick()
  assert.equal(view.control('ascendancy-class').props.value, 'infernalist')
  assert.equal(view.control('ascendancy-quick-infernalist').props['aria-pressed'], true)
  assert.ok(view.control('hound-presence'), 'Quick-pick Infernalist unlocks Infernal Hound')
  view.control('hound-presence').props.onChange({ currentTarget: { checked: true } })
  assert.equal(view.control('hound-presence').props.checked, true)

  selectAsc('blood-mage')
  assert.equal(view.control('ascendancy-class').props.value, 'blood-mage')
  assert.equal(view.control('ascendancy-quick-none').props['aria-pressed'], false)
  assert.equal(view.control('ascendancy-quick-infernalist').props['aria-pressed'], false)
  assert.equal(view.control('ascendancy-quick-lich').props['aria-pressed'], false)
  assertAbsent(view.control('hound-presence'), 'Switching from Infernalist to Blood Mage re-locks Infernal Hound')
  assert.equal(noticeNode().props['data-ascendancy-status'], 'unmodeled-minion-spirit')
  assert.match(text(noticeNode()), /Blood Mage \(Witch\): Blood Mage minion effects.*not modeled yet/)
  assert.doesNotMatch(text(step0()), /;/)

  // Check Oracle, Tactician, Gemling Legionnaire, Acolyte of Chayula, and neutral Stormweaver notices.
  for (const [slug, pattern] of [
    ['oracle', /Oracle \(Druid\): Oracle minion and Spirit effects.*not modeled yet/],
    ['tactician', /Tactician \(Mercenary\): Tactician minion and Spirit effects.*Unleash Hell!.*not modeled yet/],
    ['gemling-legionnaire', /Gemling Legionnaire \(Mercenary\): Gemling Legionnaire minion and gem-quality effects.*not modeled yet/],
    ['acolyte-of-chayula', /Acolyte of Chayula \(Monk\): Acolyte of Chayula companion effects.*Keeper of the Flame.*not modeled yet/],
  ]) {
    selectAsc(slug)
    assert.equal(noticeNode().props['data-ascendancy-status'], 'unmodeled-minion-spirit')
    assert.match(text(noticeNode()), pattern)
    assert.doesNotMatch(text(noticeNode()), /;/)
  }

  selectAsc('stormweaver')
  assert.equal(noticeNode().props['data-ascendancy-status'], 'none')
  assert.match(text(noticeNode()), /Stormweaver \(Sorceress\): No persistent minion or Spirit ascendancy nodes in 1\.0\.0/)
  assert.doesNotMatch(text(noticeNode()), /;/)

  // Save Oracle -> persists to localStorage, sets ?v=2&asc=oracle, renders card unmodeled notice and Copy text.
  selectAsc('oracle')
  submit(true)
  assert.deepEqual(requests.at(-1).options.overrides.ascendancy, { class: 'oracle' })
  assert.equal(address.location.search, '?v=4&asc=oracle')
  assert.deepEqual(JSON.parse(items.get(savedInputsKey)).ascendancy, { class: 'oracle' })

  const req = workers.at(-1).request
  const result = compareMinionOptions(req.journal, req.research, {
    ...req.options,
    overrides: {
      ...req.options.overrides,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' || s.id === 'sniper' }])),
    },
  })
  workers.at(-1).onmessage({ data: { result, requestId: req.requestId } })
  const ascUnscoredNodes = view.nodes().filter(n => n.props?.class === 'ascendancy-unscored-detail')
  assert.equal(ascUnscoredNodes.length, result.rows.length)
  assert.match(text(ascUnscoredNodes[0]), /Ascendancy: Oracle \(Druid\) — minion and Spirit effects not modeled yet \(0% numeric change\)/)
  assert.doesNotMatch(text(ascUnscoredNodes[0]), /;/)

  let copied = ''
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value } } } })
  t.after(() => { if (clipboardDescriptor) Object.defineProperty(globalThis, 'navigator', clipboardDescriptor); else delete globalThis.navigator })
  await view.nodes().find(n => n.type === 'button' && n.props?.name === 'copy-combination').props.onClick()
  assert.match(copied, /Ascendancy: Oracle \(Druid\) — minion and Spirit effects not modeled yet/)
  assert.doesNotMatch(copied, /;/)

  // Remount restores Oracle from localStorage; Reset clears back to Not ascended yet.
  view.dispose()
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(view.control('ascendancy-class').props.value, 'oracle')
  assert.equal(noticeNode().props['data-ascendancy-status'], 'unmodeled-minion-spirit')
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(view.control('ascendancy-class').props.value, '')
  assertAbsent(noticeNode())
  assert.equal(requests.at(-1).options.overrides.ascendancy, undefined)
  view.dispose()
})

test('Step 0 Where are you? stage picker populates editable presets, tracks manual edits, migrates legacy/v2/v3 localStorage cleanly, and resets to Early campaign', async t => {
  const { items, storage } = browserStorage(t)
  const address = browserAddress(t, '')
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  const submit = (view, save = false) => view.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {}, submitter: save ? { name: 'save-inputs' } : null })
  const stageCaption = view => text(view.nodes().find(n => n.props?.['data-stage-caption'] !== undefined))
  const stageStatus = view => view.nodes().find(n => n.props?.['data-stage-status'] !== undefined)

  // 1. Fresh load defaults to Early campaign (Lv 7, +1, 220 Spirit, Rattling Sceptre 2 free Warriors, Hound locked).
  let view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(view.control('stage-early-campaign').props['aria-pressed'], true)
  assert.equal(view.control('stage-late-campaign').props['aria-pressed'], false)
  assert.equal(view.control('stage-early-maps').props['aria-pressed'], false)
  assert.equal(view.control('stage-endgame').props['aria-pressed'], false)
  assertAbsent(stageStatus(view))
  assert.match(stageCaption(view), /Starting assumptions: Lv 7, \+1 minion level, 220 Spirit, Rattling Sceptre \(2 free Warriors\)\. All values stay editable below\./)
  assert.doesNotMatch(stageCaption(view), /;/)

  // 2. Picking Stoic Discipline first, then clicking Late campaign / Early maps / Endgame applies each stage's values and restores Rattling Sceptre cleanly.
  selectSceptreOption(view, 'stoic')
  view.control('discipline-aura').props.onChange({ currentTarget: { checked: true } })
  assert.equal(sceptreRadio(view, 'stoic').props.checked, true)
  assert.equal(text(stageStatus(view)), 'Customized')
  assert.match(stageCaption(view), /Customized — starting assumptions were edited below/)

  const stageChecks = [
    ['late-campaign', 'Late campaign', 13, 3, 320, '?v=4&stage=late-campaign&spirit=320&lvl=13&bonus=3'],
    ['early-maps', 'Early maps', 15, 5, 380, '?v=4&stage=early-maps&spirit=380&lvl=15&bonus=5'],
    ['endgame', 'Endgame', 19, 8, 440, '?v=4&stage=endgame&spirit=440&lvl=19&bonus=8'],
    ['early-campaign', 'Early campaign', 7, 1, 220, ''],
  ]
  for (const [id, label, lvl, bonus, spirit, expectedSearch] of stageChecks) {
    view.control(`stage-${id}`).props.onClick()
    assert.equal(view.control(`stage-${id}`).props['aria-pressed'], true, `${id} marked active`)
    assertAbsent(stageStatus(view), `${id} unedited shows no edited badge`)
    assert.equal(valueOf(view.control('effective-level')), lvl, `${id} sets Gem level ${lvl}`)
    assert.equal(valueOf(view.control('gem-level-bonus')), bonus, `${id} sets + Minion skill levels ${bonus}`)
    assert.equal(valueOf(view.control('spirit')), spirit, `${id} sets Spirit ${spirit}`)
    assert.equal(sceptreRadio(view, 'rattling').props.checked, true, `${id} sets Rattling Sceptre`)
    assertAbsent(view.control('discipline-aura'), `${id} clears Stoic Discipline`)
    assert.match(stageCaption(view), new RegExp(`Starting assumptions: Lv ${lvl}, \\+${bonus} minion level${bonus === 1 ? '' : 's'}, ${spirit} Spirit, Rattling Sceptre \\(2 free Warriors\\)\\. All values stay editable below\\.`))
    assert.doesNotMatch(stageCaption(view), /;/)
    submit(view, false)
    assert.equal(address.location.search, expectedSearch, `${id} syncs expected share URL`)
    assert.equal(requests.at(-1).options.overrides.stage, id === 'early-campaign' ? undefined : id)
  }

  // 3. Pick Early maps -> manually edit Spirit to 310 -> edit sticks freely, other fields stay untouched, and UI shows Early maps (edited).
  view.control('stage-early-maps').props.onClick()
  view.control('spirit').props.onInput(inputEvent('310'))
  assert.equal(valueOf(view.control('spirit')), 310)
  assert.equal(valueOf(view.control('effective-level')), 15)
  assert.equal(valueOf(view.control('gem-level-bonus')), 5)
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true)
  assert.equal(view.control('stage-early-maps').props['aria-pressed'], true)
  assert.equal(text(stageStatus(view)), 'Early maps (edited)')
  assert.match(stageCaption(view), /Early maps \(edited\) — started from Lv 15, \+5 minion levels, 380 Spirit, Rattling Sceptre \(2 free Warriors\)\. Your edits below are kept\./)
  assert.doesNotMatch(stageCaption(view), /;/)
  submit(view, true)
  assert.equal(items.get(savedInputsVersionKey), '4')
  assert.equal(JSON.parse(items.get(savedInputsKey)).stage, 'early-maps')
  assert.equal(JSON.parse(items.get(savedInputsKey)).spirit, 310)
  assert.equal(address.location.search, '?v=4&stage=early-maps&spirit=310&lvl=15&bonus=5')

  // Reloading restores saved Early maps (edited) from localStorage v4; Reset restores Early campaign + Rattling + Hound locked.
  view.dispose()
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(valueOf(view.control('spirit')), 310)
  assert.equal(valueOf(view.control('effective-level')), 15)
  assert.equal(valueOf(view.control('gem-level-bonus')), 5)
  assert.equal(text(stageStatus(view)), 'Early maps (edited)')
  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(valueOf(view.control('spirit')), 220)
  assert.equal(valueOf(view.control('effective-level')), 7)
  assert.equal(valueOf(view.control('gem-level-bonus')), 1)
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true)
  assert.equal(view.control('stage-early-campaign').props['aria-pressed'], true)
  assertAbsent(stageStatus(view))
  assertAbsent(view.control('hound-presence'))
  view.dispose()

  // 4. localStorage migration matrix: v=2 (pos-bc94) preserves omitted fw=0 and locked Hound; legacy preserves fw=2 and unlocked Hound; v=3 preserves fw=2 and locked Hound.
  items.clear()
  items.set(savedInputsVersionKey, '2')
  items.set(savedInputsKey, JSON.stringify({ spirit: 160, effective_level: 9 }))
  view = await clientView(t, WorkerClass)
  assert.equal(valueOf(view.control('spirit')), 160)
  assert.equal(sceptreRadio(view, 'other').props.checked, true, 'v=2 save with omitted fw migrates cleanly to 0 (Other / no sceptre)')
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 0)
  assertAbsent(view.control('hound-presence'), 'v=2 save keeps Infernal Hound locked')
  assert.equal(text(stageStatus(view)), 'Customized')

  // Atomic rollback over existing v=2 save preserves v=2 marker and payload on QuotaExceededError.
  const originalSetItem = storage.setItem
  storage.setItem = (key, value) => {
    if (key === savedInputsKey) {
      const err = new Error('QuotaExceededError')
      err.name = 'QuotaExceededError'
      throw err
    }
    return originalSetItem(key, value)
  }
  view.control('spirit').props.onInput(inputEvent('220'))
  submit(view, true)
  assert.equal(items.get(savedInputsVersionKey), '2', 'Failed save over v=2 save rolls back version marker to 2')
  assert.equal(items.get(savedInputsKey), JSON.stringify({ spirit: 160, effective_level: 9 }), 'Failed save over v=2 save preserves original v=2 payload')
  storage.setItem = originalSetItem
  view.dispose()

  // v=3 sparse save restores Rattling (2) and locked Hound.
  items.clear()
  items.set(savedInputsVersionKey, '3')
  items.set(savedInputsKey, JSON.stringify({ spirit: 200, effective_level: 13, gem_level_bonus: 2, stage: 'late-campaign' }))
  view = await clientView(t, WorkerClass)
  assert.equal(sceptreRadio(view, 'rattling').props.checked, true, 'v=3 save with omitted fw restores Rattling Sceptre (2 free Warriors)')
  assert.equal(requests.at(-1).options.overrides.free_warriors_from_sceptre, 2)
  assertAbsent(view.control('hound-presence'), 'v=3 save keeps Infernal Hound locked')
  assert.equal(view.control('stage-late-campaign').props['aria-pressed'], true)
  assert.equal(text(stageStatus(view)), 'Late campaign (edited)')
  assert.equal(valueOf(view.control('spirit')), 200)
  assert.equal(valueOf(view.control('gem-level-bonus')), 2)
  submit(view, true)
  assert.equal(items.get(savedInputsVersionKey), '4')
  assert.equal(JSON.parse(items.get(savedInputsKey)).gem_level_bonus, 2)
  assert.equal(JSON.parse(items.get(savedInputsKey)).spirit, 200)
  view.dispose()

  for (const [version, freeWarriors, legacy] of [[null, 2, true], ['1', 2, true], ['2', 0, false], ['3', 2, false]]) {
    items.clear()
    address.location.search = ''
    if (version !== null) items.set(savedInputsVersionKey, version)
    items.set(savedInputsKey, JSON.stringify({ effective_level: 7, groups: { warrior: { effective_level: 9 } } }))
    view = await clientView(t, WorkerClass)
    assert.equal(valueOf(view.control('spirit')), 100, `v${version} save preserves omitted Spirit`)
    assert.equal(valueOf(view.control('gem-level-bonus')), 0, `v${version} save preserves omitted minion levels`)
    const { overrides } = requests.at(-1).options
    assert.equal(overrides.free_warriors_from_sceptre, freeWarriors)
    assert.equal(Boolean(view.control('hound-presence')), legacy, `v${version} keeps its Hound unlock behavior`)
    assert.equal(overrides.warrior_sceptre_level, legacy ? 9 : undefined)
    assert.equal(overrides.groups?.warrior?.effective_level, legacy ? undefined : 9)
    view.dispose()
  }

  // 5. Equipping two-handed Chober Chaber then picking Endgame or Early campaign keeps Chober Chaber equipped, keeps fw=0, treats conflict-adjusted values as matching the selected stage, and shows the notice right inside Step 0 even with the Unique items drawer collapsed.
  items.clear()
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  const stagePickerBlock = () => view.nodes().find(n => n.props?.['data-stage-picker'] !== undefined)
  const collectSubtree = node => !node || typeof node !== 'object' ? [] : [node, ...(node.children ?? []).flatMap(collectSubtree)]
  const stageNoticeInStep0 = () => collectSubtree(stagePickerBlock()).find(n => n.props?.['data-stage-sceptre-notice'] !== undefined)
  const uniqueDrawer = () => view.nodes().find(n => String(n.props?.class ?? '').includes('unique-items-drawer'))
  const sceptreStatusNotices = () => view.nodes().filter(n => n.props?.role === 'status' && String(n.props?.class ?? '').includes('unique-sceptre-notice'))
  const drawerSceptreNotices = () => collectSubtree(uniqueDrawer()).filter(n => n.props?.role === 'status' && String(n.props?.class ?? '').includes('unique-sceptre-notice'))
  assert.equal(Boolean(uniqueDrawer().props?.open), false, 'Unique items drawer starts collapsed')
  // Open the Unique items drawer to verify notices never duplicate across Step 0 and the drawer when open.
  uniqueDrawer().props.open = true
  view.control('unique-item-chober-chaber').props.onChange({ currentTarget: { checked: true } })
  assert.equal(view.control('unique-item-chober-chaber').props.checked, true)
  assert.equal(sceptreRadio(view, 'other').props.checked, true)
  assert.equal(sceptreStatusNotices().length, 1, 'Toggling Chober Chaber renders exactly 1 role="status" sceptre-conflict notice')
  assert.equal(drawerSceptreNotices().length, 1, 'Unique-toggle notice renders only inside the Unique items drawer')
  assertAbsent(stageNoticeInStep0(), 'Unique-toggle notice does not duplicate into Step 0')
  // Collapse drawer before picking Endgame to confirm Step 0 still shows the notice, then open drawer to confirm still only 1 notice exists.
  uniqueDrawer().props.open = false
  view.control('stage-endgame').props.onClick()
  assert.equal(Boolean(uniqueDrawer().props?.open), false, 'Unique items drawer remains collapsed when picking Endgame')
  assert.equal(view.control('unique-item-chober-chaber').props.checked, true, 'Chober Chaber stays equipped when picking Endgame')
  assert.equal(sceptreRadio(view, 'other').props.checked, true, 'Your sceptre stays on Other / no sceptre while Chober Chaber is equipped')
  assert.equal(view.control('stage-endgame').props['aria-pressed'], true, 'Endgame stays selected with Chober Chaber equipped')
  assert.equal(String(view.control('stage-endgame').props.class ?? '').includes('is-edited'), false, 'Endgame chip is not marked edited')
  assertAbsent(stageStatus(view), 'Endgame with Chober Chaber does not show Endgame (edited) badge')
  assert.doesNotMatch(stageCaption(view), /edited|Customized/)
  assert.equal(valueOf(view.control('effective-level')), 19)
  assert.equal(valueOf(view.control('gem-level-bonus')), 8)
  assert.equal(valueOf(view.control('spirit')), 440)
  const skipNotice = stageNoticeInStep0()
  assert.ok(skipNotice, 'Step 0 stage picker renders the sceptre-conflict notice even with Unique items drawer collapsed')
  assert.equal(skipNotice.props.role, 'status')
  assert.match(text(skipNotice), /Chober Chaber is two-handed.*Rattling Sceptre free Warriors skipped/)
  assert.doesNotMatch(text(skipNotice), /;/)
  uniqueDrawer().props.open = true
  assert.equal(sceptreStatusNotices().length, 1, 'Picking Endgame renders exactly 1 role="status" sceptre-conflict notice even with Unique items drawer open')
  assert.equal(drawerSceptreNotices().length, 0, 'Stage-selection notice does not duplicate inside the Unique items drawer')
  submit(view, false)
  const appliedConflictOverrides = requests.at(-1).options.overrides
  assert.deepEqual(appliedConflictOverrides.uniques, ['chober-chaber'])
  assert.equal(appliedConflictOverrides.free_warriors_from_sceptre, 0, 'Applied overrides keep free_warriors_from_sceptre at 0')
  const conflictSnap = normalizeMinionPlanning(defaultPublicJournal, research, appliedConflictOverrides)
  assert.equal(conflictSnap.groups.find(g => g.id === 'warrior').freeCount, 0, 'Calculator grants 0 free Rattling Warriors with Chober Chaber equipped')
  // Equipping an unrelated unique (Bones of Ullr) after Chober Chaber + Endgame keeps the Step 0 notice visible (still 1 role="status" notice).
  view.control('unique-item-bones-of-ullr').props.onChange({ currentTarget: { checked: true } })
  assert.equal(sceptreStatusNotices().length, 1, 'Equipping Bones of Ullr after Chober Chaber + Endgame keeps the Step 0 sceptre-conflict notice visible (still 1 role="status" notice)')
  assert.match(text(stageNoticeInStep0()), /Chober Chaber is two-handed.*Rattling Sceptre free Warriors skipped/)

  // Switching to Early campaign with Chober Chaber equipped keeps Early campaign selected (not Customized) and keeps exactly 1 notice in Step 0.
  view.control('stage-early-campaign').props.onClick()
  assert.equal(view.control('stage-early-campaign').props['aria-pressed'], true, 'Early campaign stays selected with Chober Chaber equipped')
  assert.equal(String(view.control('stage-early-campaign').props.class ?? '').includes('is-edited'), false, 'Early campaign chip is not marked edited')
  assertAbsent(stageStatus(view), 'Early campaign with Chober Chaber does not show Customized badge')
  assert.doesNotMatch(stageCaption(view), /edited|Customized/)
  assert.equal(sceptreRadio(view, 'other').props.checked, true)
  const earlySkipNotice = stageNoticeInStep0()
  assert.ok(earlySkipNotice, 'Step 0 sceptre-conflict notice stays visible when picking Early campaign')
  assert.match(text(earlySkipNotice), /Chober Chaber is two-handed.*Rattling Sceptre free Warriors skipped/)
  assert.doesNotMatch(text(earlySkipNotice), /;/)
  assert.equal(sceptreStatusNotices().length, 1, 'Early campaign with open Unique items drawer still renders exactly 1 role="status" sceptre-conflict notice')
  assert.equal(drawerSceptreNotices().length, 0)
  // Unchecking Chober Chaber clears the Step 0 stage notice cleanly.
  view.control('unique-item-chober-chaber').props.onChange({ currentTarget: { checked: false } })
  assert.equal(sceptreStatusNotices().length, 0, 'Removing Chober Chaber clears all sceptre-conflict notices')
  view.dispose()

  // 6. Version 4 and version 2 saves preserve fixed Warrior level representation verbatim without running legacy Warrior-level migration.
  items.clear()
  address.location.search = '?v=3&bonus=8&wfollow=0&wlvl=6'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(requests.at(-1).options.overrides.warrior_follows_common_level, false)
  assert.equal(requests.at(-1).options.overrides.warrior_sceptre_level, undefined)
  assert.equal(requests.at(-1).options.overrides.groups?.warrior?.effective_level, 6)
  view.control('gem-level-bonus').props.onInput(inputEvent('2'))
  submit(view, true)
  assert.equal(items.get(savedInputsVersionKey), '4')
  assert.equal(JSON.parse(items.get(savedInputsKey)).warrior_sceptre_level, undefined)
  assert.equal(JSON.parse(items.get(savedInputsKey)).groups?.warrior?.effective_level, 6)
  view.dispose()

  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(requests.at(-1).options.overrides.warrior_follows_common_level, false, 'Reloaded v4 save keeps warrior_follows_common_level false')
  assert.equal(requests.at(-1).options.overrides.warrior_sceptre_level, undefined, 'Reloaded v4 save does not migrate fixed Warrior level into warrior_sceptre_level')
  assert.equal(requests.at(-1).options.overrides.groups?.warrior?.effective_level, 6, 'Reloaded v4 save preserves fixed Warrior level 6')
  view.control('gem-level-bonus').props.onInput(inputEvent('5'))
  submit(view, false)
  assert.equal(requests.at(-1).options.overrides.warrior_sceptre_level, undefined, 'Raising bonus after v4 reload leaves fixed Warrior level unmigrated')
  assert.equal(requests.at(-1).options.overrides.groups?.warrior?.effective_level, 6, 'Raising bonus to +5 keeps fixed Warrior level at 6 instead of 9')
  const v4FixedWarriorSnap = normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides)
  assert.equal(v4FixedWarriorSnap.groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, 6)
  view.dispose()

  // Version 2 save with fixed Warrior level 6 and bonus +2 also stays fixed at level 6 after reload and raising bonus to +5.
  items.clear()
  items.set(savedInputsVersionKey, '2')
  items.set(savedInputsKey, JSON.stringify({ spirit: 100, effective_level: 7, gem_level_bonus: 2, warrior_follows_common_level: false, groups: { warrior: { effective_level: 6 } } }))
  address.location.search = ''
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(requests.at(-1).options.overrides.warrior_sceptre_level, undefined, 'Reloaded v2 save does not migrate fixed Warrior level')
  assert.equal(requests.at(-1).options.overrides.groups?.warrior?.effective_level, 6)
  view.control('gem-level-bonus').props.onInput(inputEvent('5'))
  submit(view, false)
  assert.equal(requests.at(-1).options.overrides.groups?.warrior?.effective_level, 6)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides).groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, 6)
  view.dispose()

  // 7. Opening v=3 and v=2 share links with wfollow=0&wlvl=6&bonus=2 preserves fixed Warrior level 6 (does NOT run legacy migration), while v=1 still migrates.
  for (const version of ['3', '2']) {
    items.clear()
    address.location.search = `?v=${version}&bonus=2&wfollow=0&wlvl=6`
    view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
    assert.equal(requests.at(-1).options.overrides.warrior_follows_common_level, false, `v=${version} share link keeps warrior_follows_common_level false`)
    assert.equal(requests.at(-1).options.overrides.warrior_sceptre_level, undefined, `v=${version} share link does not migrate fixed wlvl=6 to warrior_sceptre_level`)
    assert.equal(requests.at(-1).options.overrides.groups?.warrior?.effective_level, 6, `v=${version} share link preserves fixed Warrior level 6`)
    view.control('gem-level-bonus').props.onInput(inputEvent('5'))
    submit(view, false)
    assert.equal(requests.at(-1).options.overrides.warrior_sceptre_level, undefined, `v=${version} share link keeps warrior_sceptre_level undefined after raising bonus`)
    assert.equal(requests.at(-1).options.overrides.groups?.warrior?.effective_level, 6, `v=${version} share link keeps Warrior fixed at Lv 6 when bonus rises to +5`)
    assert.equal(
      normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides).groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value,
      6,
      `v=${version} share link scores Warrior at Lv 6 (not Lv 9) after raising bonus to +5`,
    )
    view.dispose()
  }

  // Legacy v=1 share links continue migrating representable fixed wlvl into warrior_sceptre_level.
  items.clear()
  address.location.search = '?v=1&bonus=2&wfollow=0&wlvl=6'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(requests.at(-1).options.overrides.warrior_sceptre_level, 4, 'v=1 legacy share link migrates wlvl=6 with bonus=2 to warrior_sceptre_level=4')
  view.control('gem-level-bonus').props.onInput(inputEvent('5'))
  submit(view, false)
  assert.equal(
    normalizeMinionPlanning(defaultPublicJournal, research, requests.at(-1).options.overrides).groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value,
    9,
    'v=1 legacy share link scales migrated Warrior level with +5 bonus to Lv 9',
  )
  view.dispose()
})

test('Step 1 and Step 2 defaults hints track the active Step 0 stage preset, hide on custom edits, reflect Chober Chaber sceptre skip, and restore on Reset', async t => {
  const { items } = browserStorage(t)
  const address = browserAddress(t, '')
  const WorkerClass = class { postMessage() {} terminate() {} }
  const defaultsHintNode = view => view.nodes().find(n => n.props?.['data-defaults-hint'] !== undefined)
  const spiritHintText = view => text(view.nodes().find(n => n.props?.['data-spirit-hint'] !== undefined))
  const gemLevelHintText = view => text(view.nodes().find(n => n.props?.['data-gem-level-hint'] !== undefined))

  // 1. Fresh load shows Early campaign defaults hint, Spirit 220 hint, and Gem level 7 hint.
  let view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  const initialHint = defaultsHintNode(view)
  assert.ok(initialHint, 'Fresh load renders defaults-hint banner')
  assert.equal(initialHint.props['data-defaults-hint'], 'early-campaign')
  assert.equal(
    text(initialHint),
    'Early campaign starting assumptions. Starts at 220 Spirit, gem level 7, +1 minion level, and Rattling Sceptre (2 free Warriors). All values stay editable.',
  )
  assert.equal(
    spiritHintText(view),
    "Your character's total Spirit available for minions. Starts at 220 (early campaign default).",
  )
  assert.equal(
    gemLevelHintText(view),
    "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked. Starts at 7 (early campaign default).",
  )
  assert.doesNotMatch(`${text(initialHint)}\n${spiritHintText(view)}\n${gemLevelHintText(view)}`, /;/)

  // 2. Picking Late campaign, Early maps, and Endgame updates all three hints dynamically.
  const stageExpectations = [
    ['late-campaign', 'Late campaign', 320, 13, 3],
    ['early-maps', 'Early maps', 380, 15, 5],
    ['endgame', 'Endgame', 440, 19, 8],
  ]
  for (const [id, label, spirit, lvl, bonus] of stageExpectations) {
    view.control(`stage-${id}`).props.onClick()
    const hint = defaultsHintNode(view)
    assert.ok(hint, `${id} renders defaults-hint banner`)
    assert.equal(hint.props['data-defaults-hint'], id)
    assert.equal(
      text(hint),
      `${label} starting assumptions. Starts at ${spirit} Spirit, gem level ${lvl}, +${bonus} minion levels, and Rattling Sceptre (2 free Warriors). All values stay editable.`,
    )
    assert.equal(
      spiritHintText(view),
      `Your character's total Spirit available for minions. Starts at ${spirit} (${label} preset).`,
    )
    assert.equal(
      gemLevelHintText(view),
      `Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked. Starts at ${lvl} (${label} preset).`,
    )
    assert.doesNotMatch(`${text(hint)}\n${spiritHintText(view)}\n${gemLevelHintText(view)}`, /;/)
  }

  // 3. Equipping two-handed Chober Chaber updates the sceptre portion of defaults-hint on Endgame and Early campaign.
  view.control('unique-item-chober-chaber').props.onChange({ currentTarget: { checked: true } })
  view.control('stage-endgame').props.onClick()
  assert.equal(defaultsHintNode(view)?.props['data-defaults-hint'], 'endgame')
  assert.equal(
    text(defaultsHintNode(view)),
    'Endgame starting assumptions. Starts at 440 Spirit, gem level 19, +8 minion levels, and Other / no sceptre (0 free Warriors). All values stay editable.',
  )
  view.control('stage-early-campaign').props.onClick()
  assert.equal(defaultsHintNode(view)?.props['data-defaults-hint'], 'early-campaign')
  assert.equal(
    text(defaultsHintNode(view)),
    'Early campaign starting assumptions. Starts at 220 Spirit, gem level 7, +1 minion level, and Other / no sceptre (0 free Warriors). All values stay editable.',
  )
  assert.doesNotMatch(text(defaultsHintNode(view)), /;/)

  // 3b. Selecting Stoic Sceptre with Discipline off while Chober Chaber is equipped hides defaults-hint instead of claiming Other / no sceptre.
  selectSceptreOption(view, 'stoic')
  assert.equal(sceptreRadio(view, 'stoic').props.checked, true)
  assert.equal(view.control('discipline-aura').props.checked, false)
  assertAbsent(defaultsHintNode(view), 'Stoic Sceptre (Discipline off) with Chober Chaber hides defaults-hint banner')
  assert.equal(spiritHintText(view), "Your character's total Spirit available for minions.")
  assert.equal(gemLevelHintText(view), "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked.")
  view.control('stage-early-campaign').props.onClick()
  assert.equal(defaultsHintNode(view)?.props['data-defaults-hint'], 'early-campaign')

  // 4. Editing Spirit manually or clearing the required Gem level field hides defaults-hint and drops stale "Starts at ..." tails; Reset restores Early campaign hints cleanly.
  view.control('spirit').props.onInput(inputEvent('225'))
  assertAbsent(defaultsHintNode(view), 'Customizing Spirit hides the defaults-hint banner')
  assert.equal(spiritHintText(view), "Your character's total Spirit available for minions.")
  assert.equal(gemLevelHintText(view), "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked.")
  assert.doesNotMatch(`${spiritHintText(view)}\n${gemLevelHintText(view)}`, /Starts at|;/)

  view.nodes().find(n => n.type === 'button' && text(n) === 'Reset default assumptions').props.onClick()
  assert.equal(defaultsHintNode(view)?.props['data-defaults-hint'], 'early-campaign')
  assert.equal(
    text(defaultsHintNode(view)),
    'Early campaign starting assumptions. Starts at 220 Spirit, gem level 7, +1 minion level, and Rattling Sceptre (2 free Warriors). All values stay editable.',
  )
  assert.equal(
    spiritHintText(view),
    "Your character's total Spirit available for minions. Starts at 220 (early campaign default).",
  )
  assert.equal(
    gemLevelHintText(view),
    "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked. Starts at 7 (early campaign default).",
  )

  // Clearing the required Gem level field on Early campaign suppresses the banner and both "Starts at ..." tails while blank.
  view.control('effective-level').props.onInput(inputEvent(''))
  assert.equal(valueOf(view.control('effective-level')), '')
  assertAbsent(defaultsHintNode(view), 'Clearing Gem level suppresses defaults-hint banner while blank')
  assert.equal(spiritHintText(view), "Your character's total Spirit available for minions.")
  assert.equal(gemLevelHintText(view), "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked.")
  view.control('effective-level').props.onInput(inputEvent('7'))
  assert.equal(defaultsHintNode(view)?.props['data-defaults-hint'], 'early-campaign')
  assert.equal(spiritHintText(view), "Your character's total Spirit available for minions. Starts at 220 (early campaign default).")
  assert.equal(gemLevelHintText(view), "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked. Starts at 7 (early campaign default).")
  view.dispose()

  // 5. Loading a custom share link or restoring a customized saved build hides defaults-hint and drops stale "Starts at ..." tails; an unmodified stage share link shows its preset hints.
  address.location.search = '?v=2&spirit=150'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assertAbsent(defaultsHintNode(view), 'Custom share link hides defaults-hint banner')
  assert.equal(spiritHintText(view), "Your character's total Spirit available for minions.")
  assert.equal(gemLevelHintText(view), "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked.")
  view.dispose()

  address.location.search = ''
  items.set(savedInputsVersionKey, '3')
  items.set(savedInputsKey, JSON.stringify({ stage: 'late-campaign', spirit: 225, effective_level: 14, gem_level_bonus: 2, free_warriors_from_sceptre: 2 }))
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assertAbsent(defaultsHintNode(view), 'Restoring a saved build customized away from its stage preset hides defaults-hint banner')
  assert.equal(spiritHintText(view), "Your character's total Spirit available for minions.")
  assert.equal(gemLevelHintText(view), "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked.")
  view.dispose()
  items.clear()

  address.location.search = '?v=4&stage=late-campaign&spirit=320&lvl=13&bonus=3'
  view = await clientView(t, WorkerClass, 'default', {}, v => v.MinionOptions({ compareFeedbackMinMs: 0 }))
  assert.equal(defaultsHintNode(view)?.props['data-defaults-hint'], 'late-campaign')
  assert.equal(
    text(defaultsHintNode(view)),
    'Late campaign starting assumptions. Starts at 320 Spirit, gem level 13, +3 minion levels, and Rattling Sceptre (2 free Warriors). All values stay editable.',
  )
  assert.equal(spiritHintText(view), "Your character's total Spirit available for minions. Starts at 320 (Late campaign preset).")
  assert.equal(gemLevelHintText(view), "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked. Starts at 13 (Late campaign preset).")
  view.dispose()
})

test('legacy shared and saved hidden Spectre settings are omitted with one non-error notice per species', async t => {
  const { items } = browserStorage(t, { [savedInputsVersionKey]: '4' })
  const requests = []
  const WorkerClass = class { postMessage(request) { requests.push(request) } terminate() {} }
  const hidden = [['powered-zealot', 'Powered Zealot'], ['forgotten-stag', 'Forgotten Stag']]
  for (const [version, species] of [[3, hidden.slice(0, 1)], [4, hidden.slice(1)], [4, hidden]]) {
    const ids = species.map(([id]) => id)
    const share = decodeShareUrl(`?v=${version}&on=${ids.join(',')}&pin=${ids.join(',')}`, research)
    assert.equal(share.error, undefined)
    for (const [source, props] of [['this link', { share }], ['your saved inputs', {}]]) {
      items.set(savedInputsKey, JSON.stringify({ spirit: 137, groups: Object.fromEntries(ids.map(id => [id, { summoned: true }])), required_groups: ids }))
      const view = await clientView(t, WorkerClass, 'default', props)
      const notices = view.nodes().filter(node => node.type === 'p' && node.props?.role === 'status' && text(node).includes('was omitted from'))
      assert.deepEqual(notices.map(text), species.map(([, name]) => `${name} was omitted from ${source} because it is currently hidden in the calculator.`))
      assertAbsent(view.nodes().find(node => node.props?.role === 'alert'))
      for (const [id] of hidden) {
        assertAbsent(view.control(`${id}-presence`))
        assert.ok(!JSON.stringify(requests.at(-1).options.overrides).includes(id))
      }
      if (!props.share) assert.equal(requests.at(-1).options.overrides.spirit, 137)
      view.dispose()
    }
  }
})
