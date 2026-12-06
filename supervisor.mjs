#!/usr/bin/env node
// dsh-pwa-supervisor — 独立于 DSH 引擎的 PWA 托管与管理系统
// 由 Shizuku (adb_shell) 以 nohup 启动，被 init 领养后常驻；DSH 引擎死活不影响它。
// 只监听 127.0.0.1；管理 API 需要 adminToken；端口从 PORT_BASE 起自动分配。
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, existsSync, appendFileSync } from 'node:fs'
import { join, extname, normalize, resolve, basename } from 'node:path'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'

const ROOT = '/sdcard/Download/工作台/pwa-apps'
const APPS_JSON = join(ROOT, 'apps.json')
const ADMIN_PORT = 8686
try { mkdirSync(join(ROOT, "logs"), { recursive: true }) } catch {}
const PORT_BASE = 8800
const NODE_BIN = '/data/app/~~c7qljw8_GI5SY5T5VduK3g==/io.github.jackwener.dsh-fkn4bf0iwODRp01JoO_Y0g==/lib/arm64/libdshnode.so'

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2', '.map': 'application/json',
}

// ── 注册表 ────────────────────────────────────────────────────────────────
function loadState() {
  try { return JSON.parse(readFileSync(APPS_JSON, 'utf8')) } catch { return null }
}
function saveState(state) {
  writeFileSync(APPS_JSON + '.tmp', JSON.stringify(state, null, 2), 'utf8')
  writeFileSync(APPS_JSON, JSON.stringify(state, null, 2), 'utf8')
}
function freshState() {
  return { version: 1, adminToken: randomBytes(12).toString('hex'), nextPort: PORT_BASE, apps: [] }
}
let state = loadState() || freshState()
saveState(state)
const log = (line) => appendFileSync(join(ROOT, 'logs', 'supervisor.log'), `[${new Date().toISOString()}] ${line}\n`, 'utf8')
try { mkdirSync(join(ROOT, 'logs'), { recursive: true }) } catch {}

// ── 运行实例表：id -> { port, child, type, startedAt } ─────────────────────
const running = new Map()

function portTaken(port) {
  return state.apps.some(a => a.port === port) || [...running.values()].some(r => r.port === port)
}
function allocPort() {
  let p = state.nextPort
  while (portTaken(p)) p++
  state.nextPort = p + 1
  saveState(state)
  return p
}

// 静态目录 server（supervisor 进程内直接监听，零子进程）
function serveStatic(dir, port) {
  const srv = createServer((req, res) => {
    try {
      const u = decodeURIComponent(new URL(req.url, 'http://x').pathname)
      let p = resolve(normalize(join(dir, u === '/' ? 'index.html' : u)))
      if (!p.startsWith(resolve(dir))) { res.writeHead(403); res.end(); return }
      if (!existsSync(p)) { res.writeHead(404); res.end('404'); return }
      const st = statSync(p)
      if (st.isDirectory()) p = join(p, 'index.html')
      res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream' })
      res.end(readFileSync(p))
    } catch (e) { res.writeHead(500); res.end(String(e && e.message)) }
  })
  srv.on('error', (e) => log(`static ${dir} port ${port} error: ${e.code || e.message}`))
  srv.listen(port, '127.0.0.1')
  return srv
}

function startApp(app) {
  if (running.has(app.id)) return { ok: false, detail: '已在运行' }
  try {
    if (app.type === 'static') {
      const srv = serveStatic(app.dir, app.port)
      running.set(app.id, { port: app.port, srv, type: 'static', startedAt: Date.now() })
      log(`started ${app.id} (static) on 127.0.0.1:${app.port}`)
      return { ok: true }
    }
    // 脚本型：fork node 跑脚本
    const child = spawn(NODE_BIN, [app.script], { stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', (d) => appendFileSync(join(ROOT, 'logs', app.id + '.log'), d))
    child.stderr.on('data', (d) => appendFileSync(join(ROOT, 'logs', app.id + '.log'), d))
    child.on('exit', (code) => {
      running.delete(app.id)
      log(`script ${app.id} exited code=${code}`)
      if (app.autoRestart && app.enabled) { log(`autoRestart ${app.id}`); setTimeout(() => startApp(app), 2000) }
    })
    running.set(app.id, { port: app.port, child, type: 'script', startedAt: Date.now() })
    log(`started ${app.id} (script) port ${app.port} pid ${child.pid}`)
    return { ok: true }
  } catch (e) {
    running.delete(app.id)
    log(`start ${app.id} failed: ${e && e.message}`)
    return { ok: false, detail: String(e && e.message) }
  }
}

function stopApp(id) {
  const r = running.get(id)
  if (!r) return { ok: true, detail: '本来就没在运行' }
  try {
    if (r.srv) r.srv.close()
    if (r.child) r.child.kill('SIGTERM')
  } catch (e) { log(`stop ${id} error: ${e && e.message}`) }
  running.delete(id)
  log(`stopped ${id}`)
  return { ok: true }
}

function appById(id) { return state.apps.find(a => a.id === id) || null }

// ── 管理 API ──────────────────────────────────────────────────────────────
function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
function readBody(req) {
  return new Promise((resolve) => {
    let b = ''
    req.on('data', (d) => { b += d; if (b.length > 1e6) req.destroy() })
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}) } catch { resolve({}) } })
  })
}

async function handleAdmin(req, res) {
  const url = new URL(req.url, 'http://x')
  const p = url.pathname
  const token = url.searchParams.get('token') || ''
  const authorized = token === state.adminToken

  const staticAssets = {
    '/manifest.json': { file: 'manifest.json', type: 'application/json; charset=utf-8' },
    '/sw.js': { file: 'sw.js', type: 'text/javascript; charset=utf-8' },
    '/icon-192.png': { file: 'icon-192.png', type: 'image/png' },
    '/icon-512.png': { file: 'icon-512.png', type: 'image/png' },
  }
  if (staticAssets[p] && req.method === 'GET') {
    try {
      const a = staticAssets[p]
      res.writeHead(200, { 'content-type': a.type })
      res.end(readFileSync(join(ROOT, a.file)))
    } catch (e) { res.writeHead(404); res.end('not found') }
    return
  }
  if (p === '/' ) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(ADMIN_UI)
    return
  }
  if (p === '/api/state' && req.method === 'GET') {
    json(res, 200, { ok: true, pid: process.pid, apps: state.apps.length, running: running.size, port: ADMIN_PORT, tokenRequired: true })
    return
  }
  if (!authorized) { json(res, 401, { ok: false, detail: 'token 不对' }); return }

  if (p === '/api/apps' && req.method === 'GET') {
    json(res, 200, { ok: true, token: state.adminToken, apps: state.apps.map(a => ({
      id: a.id, name: a.name, type: a.type, port: a.port, enabled: a.enabled,
      autoRestart: !!a.autoRestart, running: running.has(a.id), dir: a.dir || '', script: a.script || '',
    })) })
    return
  }
  if (p === '/api/apps/register' && req.method === 'POST') {
    const body = await readBody(req)
    const id = String(body.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '')
    if (!id) return json(res, 400, { ok: false, detail: 'id 只能是字母数字_-' })
    if (appById(id)) return json(res, 409, { ok: false, detail: 'id 已存在' })
    const type = body.type === 'script' ? 'script' : 'static'
    const dir = String(body.dir || ''), script = String(body.script || '')
    if (type === 'static' && !existsSync(join(dir, 'index.html'))) return json(res, 400, { ok: false, detail: '静态目录里没有 index.html: ' + dir })
    if (type === 'script' && !existsSync(script)) return json(res, 400, { ok: false, detail: '脚本不存在: ' + script })
    const wantPort = Number(body.port) || 0
    const port = wantPort > 0 ? (portTaken(wantPort) ? null : wantPort) : allocPort()
    if (!port) return json(res, 409, { ok: false, detail: '端口被占用' })
    const app = { id, name: String(body.name || id).slice(0, 80), type, port, enabled: true, autoRestart: body.autoRestart !== false, ...(type === 'static' ? { dir } : { script }) }
    state.apps.push(app)
    saveState(state)
    const started = app.enabled ? startApp(app) : { ok: true }
    log(`registered ${id} on port ${port}`)
    json(res, started.ok ? 200 : 500, { ok: started.ok, detail: started.detail || '', app, url: `http://127.0.0.1:${port}/` })
    return
  }
  const m = p.match(/^\/api\/apps\/([^/]+)\/([a-z]+)$/)
  if (m && ['start', 'stop', 'restart', 'enable', 'disable', 'delete', 'port', 'update'].includes(m[2])) {
    const [, id, op] = m
    const app = appById(id)
    if (!app) return json(res, 404, { ok: false, detail: '没有这个 app' })
    if (op === 'start') { const r = startApp(app); return json(res, r.ok ? 200 : 500, r) }
    if (op === 'stop') { const r = stopApp(id); return json(res, 200, r) }
    if (op === 'restart') { stopApp(id); const r = startApp(app); return json(res, r.ok ? 200 : 500, r) }
    if (op === 'enable') { app.enabled = true; saveState(state); startApp(app); return json(res, 200, { ok: true }) }
    if (op === 'disable') { app.enabled = false; saveState(state); stopApp(id); return json(res, 200, { ok: true }) }
    if (op === 'delete') { stopApp(id); state.apps = state.apps.filter(a => a.id !== id); saveState(state); log(`deleted ${id}`); return json(res, 200, { ok: true }) }
    if (op === 'port') {
      const body = await readBody(req)
      const newPort = Number(body.port) || 0
      if (newPort < 1024 || newPort > 65535) return json(res, 400, { ok: false, detail: '端口范围 1024-65535' })
      if (portTaken(newPort)) return json(res, 409, { ok: false, detail: '端口被占用' })
      const was = running.has(id)
      stopApp(id)
      app.port = newPort
      saveState(state)
      if (was) startApp(app)
      log(`moved ${id} to port ${newPort}`)
      return json(res, 200, { ok: true, app })
    }
    if (op === 'update') {
      // 更新：重新读目录并重启（静态目录内容变化即时生效，无需动作；脚本型重启）
      if (app.type === 'script') { stopApp(id); const r = startApp(app); return json(res, r.ok ? 200 : 500, r) }
      return json(res, 200, { ok: true, detail: '静态目录无需更新，刷新浏览器即可' })
    }
  }
  json(res, 404, { ok: false, detail: '未知路径' })
}

const ADMIN_UI = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>PWA 管理台</title>
<meta name="theme-color" content="#101418">
<link rel="manifest" href="/manifest.json">
<link rel="icon" href="/icon-192.png">
<style>
:root{color-scheme:dark}
body{margin:0;background:#101418;color:#e6e6e6;font-family:system-ui,sans-serif}
header{padding:14px 16px;border-bottom:1px solid #2a2f36;display:flex;justify-content:space-between;align-items:center}
h1{font-size:17px;margin:0}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{padding:10px 12px;border-bottom:1px solid #23282e;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:0}
td.url{max-width:90px}
a{color:#5ea0ff;text-decoration:none}
button{background:#1d232a;color:#e6e6e6;border:1px solid #333a42;border-radius:6px;padding:5px 9px;margin-right:4px;font-size:12px}
button.on{background:#123c1e;border-color:#1f6b36}
button.off{background:#3c1212;border-color:#6b1f1f}
form{display:flex;gap:8px;flex-wrap:wrap;padding:12px 16px;border-bottom:1px solid #2a2f36;align-items:center}
input{background:#0b0e11;border:1px solid #333a42;color:#e6e6e6;border-radius:6px;padding:6px 8px;font-size:13px;width:120px}
input.wide{width:230px}
.badge{font-size:11px;padding:2px 7px;border-radius:9px;background:#2a2f36}
.badge.run{background:#123c1e;color:#7be39b}
.badge.stop{background:#3c1212;color:#ff9d9d}
</style></head><body>
<header><h1>PWA 管理台 <span id="st"></span></h1></header>
<form id="reg">
  <input id="rid" placeholder="id (英文数字_-)" required>
  <input id="rname" placeholder="名称" required>
  <select id="rtype"><option value="static">静态目录</option><option value="script">脚本</option></select>
  <input id="rpath" class="wide" placeholder="/sdcard/.../目录 或 .mjs 脚本" required>
  <button type="submit">注册并启动</button>
</form>
<table id="t"><tr><th>id</th><th>名称</th><th>类型</th><th>端口</th><th>状态</th><th>地址</th><th>操作</th></tr></table>
<script>
const $ = (s) => document.querySelector(s)
let token = new URLSearchParams(location.search).get('token') || localStorage.token || ''
function api(path, opts) {
  opts = opts || {}
  return fetch('/api' + path + (token ? (path.includes('?') ? '&' : '?') + 'token=' + token : ''), {
    method: opts.method || 'GET', headers: { 'content-type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }).then(r => r.json())
}
async function refresh() {
  const r = await api('/apps')
  if (r.ok) { localStorage.token = r.token; token = r.token; $('#st').textContent = 'token: ' + r.token.slice(0, 8) + '…' }
  const t = $('#t')
  t.innerHTML = '<tr><th>id</th><th>名称</th><th>类型</th><th>端口</th><th>状态</th><th>地址</th><th>操作</th></tr>'
  if (!r.ok) { $('#st').textContent = 'token 不对（清 localStorage.token）'; return }
  for (const a of r.apps) {
    const tr = document.createElement('tr')
    tr.innerHTML = '<td>' + a.id + '</td><td>' + a.name + '</td><td>' + a.type + '</td><td>' + a.port + '</td>' +
      '<td><span class="badge ' + (a.running ? 'run' : 'stop') + '">' + (a.running ? '运行中' : '已停止') + '</span>' + (a.enabled ? '' : ' 停用') + '</td>' +
      '<td class="url"><a href="http://127.0.0.1:' + a.port + '/" target="_blank">打开</a></td>' +
      '<td><button onclick="act(' + "'" + a.id + "','start'" + ')">启动</button><button onclick="act(' + "'" + a.id + "','stop'" + ')">停止</button>' +
      '<button onclick="act(' + "'" + a.id + "','restart'" + ')">重启</button><button onclick="act(' + "'" + a.id + "','enable'" + ')">启用</button>' +
      '<button onclick="act(' + "'" + a.id + "','disable'" + ')">禁用</button>' +
      '<button onclick="mvPort(' + "'" + a.id + "'" + ')">挪端口</button><button onclick="act(' + "'" + a.id + "','delete'" + ')">删除</button></td>'
    t.appendChild(tr)
  }
}
function act(id, op) {
  const ok = op === 'delete' ? confirm('确认删除 ' + id + '？') : true
  if (!ok) return
  api('/apps/' + id + '/' + op, { method: 'POST' }).then(r => { alert((r.ok ? 'OK' : '失败') + ': ' + (r.detail || '')); refresh() })
}
function mvPort(id) {
  const p = prompt('新端口（1024-65535）')
  if (p) api('/apps/' + id + '/port', { method: 'POST', body: { port: Number(p) } }).then(r => { alert((r.ok ? 'OK' : '失败') + ': ' + (r.detail || '')); refresh() })
}
$('#reg').addEventListener('submit', (e) => {
  e.preventDefault()
  const type = $('#rtype').value
  api('/apps/register', { method: 'POST', body: {
    id: $('#rid').value, name: $('#rname').value, type,
    [type === 'static' ? 'dir' : 'script']: $('#rpath').value,
  } }).then(r => { alert((r.ok ? 'OK' : '失败') + ': ' + (r.detail || '')); refresh() })
})
refresh()
setInterval(refresh, 5000)
</script><script>try{if("serviceWorker"in navigator)navigator.serviceWorker.register("/sw.js").catch(function(){})}catch(e){}</script></body></html>`

// ── 启动时拉起所有 enabled 的 app ─────────────────────────────────────────
try { mkdirSync(join(ROOT, 'logs'), { recursive: true }) } catch {}
for (const app of state.apps) {
  if (app.enabled) {
    try { startApp(app) } catch (e) { log(`boot start ${app.id} failed: ${e && e.message}`) }
  }
}

const admin = createServer((req, res) => { handleAdmin(req, res).catch((e) => { try { json(res, 500, { ok: false, detail: String(e && e.message) }) } catch {} }) })
admin.listen(ADMIN_PORT, '127.0.0.1', () => {
  log(`supervisor up on 127.0.0.1:${ADMIN_PORT}, ${state.apps.length} apps, ${running.size} running, token ${state.adminToken}`)
  console.log(`supervisor up on 127.0.0.1:${ADMIN_PORT} token=${state.adminToken}`)
})

// ── 自动发现现有 PWA：扫描 /sdcard/Download/工作台/ 下含 index.html 的目录 ──
const SCAN_ROOT = '/sdcard/Download/工作台'
function scanCandidates() {
  const found = []
  try {
    const top = readdirSync(SCAN_ROOT)
    for (const name of top) {
      if (name === '发布') continue
      const dir = join(SCAN_ROOT, name)
      let st
      try { st = statSync(dir) } catch { continue }
      if (!st.isDirectory()) continue
      if (existsSync(join(dir, 'index.html'))) { found.push({ id: 'auto-' + name, dir }); continue }
      // 再扫一层
      try {
        for (const sub of readdirSync(dir)) {
          if (sub === '发布') continue
          const subDir = join(dir, sub)
          try { if (statSync(subDir).isDirectory() && existsSync(join(subDir, 'index.html'))) found.push({ id: 'auto-' + name + '-' + sub, dir: subDir }) } catch {}
        }
      } catch {}
    }
  } catch (e) { log('scan error: ' + (e && e.message)) }
  let added = 0
  for (const cand of found) {
    if (state.apps.some(a => a.dir === cand.dir)) continue
    const port = nextPort()
    state.apps.push({ id: cand.id, name: cand.id, type: 'static', dir: cand.dir, port, enabled: true, autoRestart: false })
    saveState()
    startApp(appById(cand.id))
    log('auto-registered ' + cand.id + ' -> ' + port + ' (' + cand.dir + ')')
    added++
  }
  if (added > 0) log('scan: auto-registered ' + added + ' app(s)')
  return found.length
}

setInterval(scanCandidates, 60000)
setTimeout(scanCandidates, 3000)
