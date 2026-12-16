import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

export const chrome = [process.env.CHROME_BIN, 'google-chrome', 'chromium', 'chromium-browser']
  .filter(Boolean)
  .find(command => spawnSync(command, ['--version']).status === 0)

export const distDir = fileURLToPath(new URL('./dist/', import.meta.url))

const contentTypes = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
}

// Serve the production build that run-tests.mjs makes before browser tests, with optional checker injection.
export async function serveDist({ check, phone, onReport, onApiBuild, requireBypassToken, onRequest, dir = distDir } = {}) {
  assert.ok(existsSync(join(dir, 'index.html')), `${join(dir, 'index.html')} is missing. Run npm test, which builds web/dist first, or npm run build.`)
  const rawIndex = readFileSync(join(dir, 'index.html'), 'utf8')
  const index = check ? rawIndex.replace('</head>', `<script>addEventListener('load', ${check})</script></head>`) : rawIndex
  const server = createServer((request, response) => {
    onRequest?.(request)
    if (requireBypassToken && request.headers['x-vercel-protection-bypass'] !== requireBypassToken) {
      response.statusCode = 401
      response.setHeader('Content-Type', 'text/plain')
      response.end('Unauthorized')
      return
    }
    const { pathname } = new URL(request.url, 'http://127.0.0.1')
    if (pathname === '/__browser-check') {
      const chunks = []
      request.on('data', chunk => { chunks.push(chunk) })
      request.on('end', () => { response.end(); onReport(JSON.parse(Buffer.concat(chunks).toString('utf8'))) })
      return
    }
    if (pathname === '/api/build' || pathname.startsWith('/api/build/')) {
      onApiBuild?.()
      response.statusCode = 404
      response.end()
      return
    }
    if (phone && pathname === '/__phone') {
      response.setHeader('Content-Type', 'text/html')
      response.end(`<iframe src="/" style="border:0;width:${phone.width}px;height:${phone.height}px"></iframe>`)
      return
    }
    const file = normalize(join(dir, decodeURIComponent(pathname)))
    const dirIndex = join(file, 'index.html')
    if (pathname !== '/' && file.startsWith(dir) && existsSync(file) && statSync(file).isFile()) {
      response.setHeader('Content-Type', contentTypes[extname(file)] ?? 'application/octet-stream')
      response.end(readFileSync(file))
    } else if (pathname !== '/' && file.startsWith(dir) && existsSync(dirIndex) && statSync(dirIndex).isFile()) {
      response.setHeader('Content-Type', 'text/html')
      response.end(readFileSync(dirIndex))
    } else if (extname(pathname)) {
      response.statusCode = 404
      response.end()
    } else {
      response.setHeader('Content-Type', 'text/html')
      response.end(index)
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }),
  }
}

export async function openCdpChrome(directory) {
  const browser = spawn(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--remote-debugging-port=0', `--user-data-dir=${directory}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const exited = new Promise(resolve => browser.once('exit', resolve).once('error', resolve))
  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = ''
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for Chrome DevTools. stderr:\n${stderr}`)), 15000)
    browser.stderr.on('data', chunk => {
      stderr += chunk
      const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/)
      if (match) { clearTimeout(timer); browser.stderr.resume(); resolve(match[1]) }
    })
    browser.once('exit', code => { clearTimeout(timer); reject(new Error(`Chrome exited before DevTools opened (${code})`)) })
  })
  const ws = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }) })
  let nextId = 1
  const pending = new Map()
  const eventListeners = new Map()
  ws.addEventListener('message', event => {
    const message = JSON.parse(String(event.data))
    if (message.method && message.sessionId) {
      const list = eventListeners.get(message.sessionId)
      if (list) for (const fn of list) fn(message)
    }
    const entry = message.id && pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    if (message.error) entry.reject(new Error(`CDP ${message.error.message}`))
    else entry.resolve(message.result)
  })
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }))
  })
  const evaluate = async (sessionId, expression) => {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text)
    return response.result?.value
  }
  const until = async (sessionId, expression, label, timeoutMs = 30000) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (await evaluate(sessionId, expression)) return
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error(`Timed out waiting for ${label}`)
  }
  const openPage = async (url, { width, height, mobile }, { readySelector = '#minion-planning', trackErrors = false } = {}) => {
    const { browserContextId } = await send('Target.createBrowserContext')
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const consoleErrors = []
    const pageErrors = []
    if (trackErrors) {
      eventListeners.set(sessionId, [message => {
        if (message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'error') {
          consoleErrors.push(message.params.args?.map(a => a.value ?? a.description ?? '').join(' ') ?? 'console.error')
        } else if (message.method === 'Runtime.exceptionThrown') {
          pageErrors.push(message.params?.exceptionDetails?.exception?.description ?? message.params?.exceptionDetails?.text ?? 'exception')
        } else if (message.method === 'Log.entryAdded' && message.params?.entry?.level === 'error') {
          consoleErrors.push(message.params.entry.text ?? 'log.error')
        }
      }])
      await send('Runtime.enable', {}, sessionId)
      await send('Log.enable', {}, sessionId)
    }
    await send('Page.enable', {}, sessionId)
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }, sessionId)
    await send('Page.navigate', { url }, sessionId)
    await until(sessionId, `document.readyState === 'complete' && Boolean(document.querySelector(${JSON.stringify(readySelector)}))`, `page load (${readySelector}) at ${width}px`)
    return {
      sessionId,
      consoleErrors,
      pageErrors,
      close: () => {
        eventListeners.delete(sessionId)
        return send('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
      },
    }
  }
  const close = async () => { try { ws.close() } catch {} browser.kill(); await exited }
  return { send, evaluate, until, openPage, close }
}
