import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { constants } from 'node:os'
import { fileURLToPath } from 'node:url'

// npm test runs in phases, one after another, inside one 4 GiB OS memory cgroup (see REFERENCES.md):
//   1. vite build, alone, so web/dist is fresh for test-public-bundle.mjs and test-browser.mjs
//   2. unit files at --test-concurrency=3 with a 768 MB V8 heap per process
//   3. UI files (Vite SSR, native Chrome) one at a time with a 1536 MB V8 heap
// Each phase's heap limit is a tripwire that fails a runaway file fast, well before the cgroup cap.
const webDir = fileURLToPath(new URL('.', import.meta.url))
const uiFile = name => /^test-(?:browser|generated-minions|recommended-supports|unique-items|wiki-guide|wiki-developers|ui-.*)\.mjs$/.test(name)
const distFile = name => /^test-(?:browser|public-bundle|recommended-supports|unique-items|wiki-(?:developers|guide|minions|supports))\.mjs$/.test(name)
const tiers = [
  { name: 'unit', files: name => !uiFile(name), concurrency: 3, heapMb: 768 },
  { name: 'ui', files: uiFile, concurrency: 1, heapMb: 1536 },
]
// Node flags whose value can follow as a separate argument, so `--import ./setup.mjs` is not a test file.
const valueFlags = new Set(['--import', '--require', '-r', '--loader', '--experimental-loader', '--conditions', '-C', '--env-file',
  '--test-concurrency', '--test-name-pattern', '--test-skip-pattern', '--test-reporter', '--test-reporter-destination',
  '--test-shard', '--test-timeout', '--test-global-setup', '--test-isolation', '--input-type'])
const heapLimit = /(?:^|\s)--max[-_]old[-_]space[-_]size(?:=|\s|$)/

const args = process.argv.slice(2), flags = [], files = []
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg.startsWith('-')) {
    flags.push(arg)
    if (valueFlags.has(arg) && i + 1 < args.length) flags.push(args[++i])
  } else if (/\.[cm]?[jt]s$/.test(arg)) files.push(arg)
  else flags.push(arg)
}
const hasConcurrency = flags.some(flag => flag === '--test-concurrency' || flag.startsWith('--test-concurrency='))
const selected = files.length ? files : readdirSync(webDir).filter(name => /^test-.*\.mjs$/.test(name)).sort()
const baseName = path => path.split(/[\\/]/).pop()
const needsBuild = selected.some(file => distFile(baseName(file)))
const existingNodeOptions = process.env.NODE_OPTIONS?.trim() ?? ''

function run(command, commandArgs, env = process.env) {
  const result = spawnSync(command, commandArgs, { cwd: webDir, stdio: 'inherit', env })
  if (result.error) {
    console.error(result.error)
    return 1
  }
  if (result.signal) return 128 + (constants.signals[result.signal] ?? 0)
  return result.status ?? 1
}

function runPhases() {
  if (needsBuild) {
    console.error('run-tests.mjs: building web/dist before the browser and bundle tests')
    const status = run(process.execPath, [fileURLToPath(new URL('./node_modules/vite/bin/vite.js', import.meta.url)), 'build', '--logLevel', 'warn'])
    if (status !== 0) return status
  }
  let failed = 0
  for (const tier of tiers) {
    const tierFiles = selected.filter(file => tier.files(baseName(file)))
    if (!tierFiles.length) continue
    const nodeOptions = heapLimit.test(existingNodeOptions) ? existingNodeOptions : [existingNodeOptions, `--max-old-space-size=${tier.heapMb}`].filter(Boolean).join(' ')
    console.error(`run-tests.mjs: ${tier.name} tier, ${tierFiles.length} file${tierFiles.length === 1 ? '' : 's'}`)
    const status = run(process.execPath, ['--test', ...(hasConcurrency ? [] : [`--test-concurrency=${tier.concurrency}`]), ...flags, ...tierFiles], { ...process.env, NODE_OPTIONS: nodeOptions })
    if (status > 128) return status
    failed ||= status
  }
  return failed
}

if (process.env.RUN_TESTS_IN_SCOPE === '1') process.exit(runPhases())

// Node 22.12+/24.x strict assert Myers diff allocates off-heap Int32Array copies outside V8's heap limit
// (see REFERENCES.md and nodejs/node#62792, #61346, PR #68107), so enforce a real 4G OS cgroup when available.
const scopeArgs = ['--quiet', '--user', '--scope', '-p', 'MemoryMax=4G', '-p', 'MemorySwapMax=0', '-p', 'OOMPolicy=kill']
const hasSystemdScope = process.platform === 'linux' && spawnSync('systemd-run', [...scopeArgs, '--', 'true'], { stdio: 'ignore' }).status === 0
if (!hasSystemdScope) {
  console.error('run-tests.mjs: user systemd-run unavailable, running tests with per-tier V8 heap limits only (no OS 4G memory cgroup).')
  process.exit(runPhases())
}
process.exit(run('systemd-run', [...scopeArgs, '--', process.execPath, fileURLToPath(import.meta.url), ...args], { ...process.env, RUN_TESTS_IN_SCOPE: '1' }))
