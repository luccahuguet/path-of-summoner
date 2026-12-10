import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { constants } from 'node:os'
import { fileURLToPath } from 'node:url'

const webDir = fileURLToPath(new URL('.', import.meta.url))
const args = process.argv.slice(2)
const hasConcurrency = args.some(arg => arg === '--test-concurrency' || arg.startsWith('--test-concurrency='))
const hasTestFiles = args.some(arg => !arg.startsWith('-') && /\.[cm]?[jt]s$/.test(arg))
const defaultFiles = hasTestFiles ? [] : readdirSync(webDir).filter(name => /^test-.*\.mjs$/.test(name)).sort()

const existingNodeOptions = process.env.NODE_OPTIONS?.trim() ?? ''
const hasHeapLimit = /(?:^|\s)--max-old-space-size(?:=|\s|$)/.test(existingNodeOptions)
const nodeOptions = hasHeapLimit
  ? existingNodeOptions
  : [existingNodeOptions, '--max-old-space-size=2048'].filter(Boolean).join(' ')

const nodeArgs = [
  '--test',
  ...(hasConcurrency ? [] : ['--test-concurrency=4']),
  ...args,
  ...defaultFiles,
]

// Node 22.12+/24.x strict assert Myers diff allocates off-heap Int32Array copies outside V8's heap limit
// (see REFERENCES.md and nodejs/node#62792, #61346, PR #68107), so enforce a real 4G OS cgroup when available.
const scopeArgs = ['--quiet', '--user', '--scope', '-p', 'MemoryMax=4G', '-p', 'MemorySwapMax=0', '-p', 'OOMPolicy=kill']
const hasSystemdScope = process.platform === 'linux' && spawnSync('systemd-run', [...scopeArgs, '--', 'true'], { stdio: 'ignore' }).status === 0

let command = process.execPath
let commandArgs = nodeArgs
if (hasSystemdScope) {
  command = 'systemd-run'
  commandArgs = [...scopeArgs, '--', process.execPath, ...nodeArgs]
} else {
  console.error('run-tests.mjs: user systemd-run unavailable, running tests with V8 --max-old-space-size=2048 only (no OS 4G memory cgroup).')
}

const result = spawnSync(command, commandArgs, {
  cwd: webDir,
  stdio: 'inherit',
  env: { ...process.env, NODE_OPTIONS: nodeOptions },
})

if (result.error) {
  console.error(result.error)
  process.exit(1)
}
if (result.signal) {
  const signalCode = constants.signals[result.signal]
  process.exit(signalCode ? 128 + signalCode : 1)
}
process.exit(result.status ?? 0)
