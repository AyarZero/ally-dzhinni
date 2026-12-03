// HTTP/UI boundary. Live chat is read through getChat because server replaces the array.
import http from 'node:http'
import { readFile, readdir, mkdir, stat, unlink } from 'node:fs/promises'
import { createReadStream, createWriteStream } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'


import { zhelezo } from './zhelezo.mjs'
import { skachat } from './skachat.mjs'
import { mobileRoutes } from './mobile-routes.mjs'

import { oknoZhizn } from './okno-zhizn.mjs'


import { keshStatus } from './kesh-uchet.mjs'
import { helperResources, resourceFile } from './helper-resources.mjs'
import { localFileReferences } from './local-file-reference.mjs'



import { windowSecurity } from './window-security.mjs'
import { aggregatorPublicStatus } from './tokenator.mjs'
import { probeQoderInstalled } from './engine-login.mjs'

import { normalizeWorkspaceKey, pickLocalFolder, validateWorkspacePath } from './workspace-store.mjs'
import { createChatSearch } from './chat-search.mjs'
import { createNeuroTeam, enrichNeuroTeamSnapshot } from './neuro-team.mjs'
import { handleActionPost } from './http-action-routes.mjs'

import { validateChoiceAnswer } from './choice-question.mjs'
import { chromeToolKey, createChromeBridge } from './chrome-bridge.mjs'

// в отзыв разработчикам — без имён файлов человека: /f/<имя> и /fajl/<код> сводим к префиксу
export const dlyaOtzyva = (pathname) => String(pathname).replace(/^\/(f|fajl)\/.*$/s, '/$1/…')

export function formatViewContext(raw) {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return ''
  const view = typeof raw.view === 'string' ? raw.view.trim().slice(0, 40) : ''
  const viewLabel = (typeof raw.viewLabel === 'string' ? raw.viewLabel.trim() : view).slice(0, 80) || view
  if (!view || view === 'map') return ''

  return `\n\n[Контекст открытой вкладки AllY: ${viewLabel} (${view})]`
}

export function serveWindow({ HERE, REPO, HOST, PORT, CODEX, EXTERNAL, provider, state, listeners, getChat,
  repoState, otz, dst, vid, dokSpisok, doki, sohranitDoki,
  clip, HOD_DIR, den, istoriyaRaboty, sohranitVoprosy, remember, PUT,
  ochered, razbudit, mcp, pravkaZadachi, nazhat, push, bezPutey, log, helperBalanceReader = null, referencePicker, workspace = null, workspacePicker = null, HISTORY = null, chatSearch = null,
  neuroTeamStorage = provider?.storage || process.env.DZHINNI_ENGINE_DATA || join(HERE, '.ally-data'),
  chrome = provider?.id === 'direct' || process.env.DZHINNI_PROVIDER === 'direct' ? createChromeBridge({ storage: neuroTeamStorage }) : null }) {
/* HTTP: окно ---------- */
const answeringQuestions = new Set()
// Чужие страницы в браузере не должны писать в сессию: принимаем только запросы
// с нашим Host и с заголовком X-Dzhinni (его нельзя послать с чужого сайта без
// предварительного запроса, на который мы не отвечаем разрешением).
const okHost = (req) => req.headers.host === `${HOST}:${PORT}` || req.headers.host === `localhost:${PORT}`
const body = (req) => new Promise((res, rej) => {
  // куски склеиваем байтами: русская буква на границе куска иначе рвётся
  const kuski = []
  let n = 0
  // 1 МБ, как у шлюза телефона (mobile-proxy.mjs): 120 000 русских знаков с JSON-экранированием \uXXXX — до ~720 КБ;
  // прежние 128 000 байт обрывали сообщение уже на ~60 000 знаков.
  req.on('data', (c) => { kuski.push(c); n += c.length; if (n > 1024 * 1024) { rej(Object.assign(new Error('сообщение слишком длинное'), { status: 413 })); req.destroy() } })
  req.on('end', () => res(Buffer.concat(kuski).toString('utf8')))
  req.on('error', rej)
})
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)) }
let chatSearchInstance = chatSearch
const getChatSearch = () => {
  if (!chatSearchInstance) {
    const historyPath = HISTORY || process.env.DZHINNI_HISTORY || join(HERE, '.istoriya.jsonl')
    chatSearchInstance = createChatSearch({ historyPath })
  }
  return chatSearchInstance
}
const neuroTeam = createNeuroTeam({
  storage: neuroTeamStorage,
  initialHelperRoster: provider?.status?.()?.helperRoster || null,
  getReviews: provider?.reviewedDelegations,
})

const helperBalances = helperBalanceReader || helperResources({ file: resourceFile(neuroTeamStorage) })
// The phone reads only the saved snapshot. Refresh it in the background so the amount is not hours old.
let helperRefresh = null
if (!helperBalanceReader) {
  helperRefresh = setInterval(() => { void helperBalances.get({ refresh: true }) }, 5 * 60e3)
  helperRefresh.unref?.()
  void helperBalances.get({ refresh: true })
}

// Окно закрыли — мост сам закрывается через 9 минут (okno-zhizn.mjs). Только у фонового моста с хранилищем
// (engine-server, 8798): старый канал Claude на 8794 живёт, пока жив его терминал.
const zhizn = provider && process.env.DZHINNI_ENGINE_DATA ? oknoZhizn({ file: join(process.env.DZHINNI_ENGINE_DATA, 'okno-zakrytie.json'),
  busy: () => { const p = provider.status?.() || {}; return !!p.busy || (p.queued || 0) > 0 }, log }) : null
const zhiznTimer = zhizn ? setInterval(() => zhizn.tick(), 15e3) : null
zhiznTimer?.unref?.()

// Вложения из окна (скриншоты из буфера, файлы, документы) ложатся сюда; в сессию уходят их пути
const FILES = process.env.DZHINNI_FILES || join(HERE, '.vlozheniya')
const OTZ_FILES = join(FILES, 'otzyvy-tmp')
const MAX_FILE = 50 * 1024 * 1024
const references = localFileReferences({ pick: referencePicker })
const fallbackWorkspace = (() => {
  let currentPath = resolve(REPO)
  const homeKey = normalizeWorkspaceKey(REPO)
  const recentPaths = [currentPath]
  const pick = workspacePicker || pickLocalFolder
  const snap = () => ({
    home: resolve(REPO),
    homeName: basename(resolve(REPO)) || resolve(REPO),
    current: currentPath,
    name: basename(currentPath) || currentPath,
    isHome: normalizeWorkspaceKey(currentPath) === homeKey,
    hasGit: false,
    fallbackFrom: null,
    recent: recentPaths.map(p => ({
      path: p,
      name: basename(p) || p,
      isHome: normalizeWorkspaceKey(p) === homeKey,
      active: normalizeWorkspaceKey(p) === normalizeWorkspaceKey(currentPath),
      exists: true,
    })),
  })
  return {
    current: () => currentPath,
    snapshot: snap,
    async set(input) {
      const previous = currentPath
      const valid = await validateWorkspacePath(input)
      const changed = normalizeWorkspaceKey(previous) !== normalizeWorkspaceKey(valid.path)
      currentPath = valid.path
      if (!recentPaths.some(p => normalizeWorkspaceKey(p) === normalizeWorkspaceKey(valid.path))) recentPaths.unshift(valid.path)
      return { changed, previous, workspace: snap() }
    },
    async resetHome() { return this.set(REPO) },
    async pick({ signal } = {}) {
      const chosen = await pick({ initialDir: currentPath, signal })
      if (!chosen) return { cancelled: true, changed: false, workspace: snap() }
      return { cancelled: false, ...(await this.set(chosen)) }
    },
    async removeRecent(targetPath) {
      const key = normalizeWorkspaceKey(targetPath)
      if (!targetPath || !key) throw Object.assign(new Error('Укажи путь к папке'), { status: 400 })
      if (key === homeKey || key === normalizeWorkspaceKey(currentPath)) {
        throw Object.assign(new Error('Нельзя удалить активную рабочую папку или дом AllY'), { status: 400 })
      }
      const idx = recentPaths.findIndex(p => normalizeWorkspaceKey(p) === key)
      if (idx >= 0) recentPaths.splice(idx, 1)
      return { workspace: snap() }
    },
  }
})()
const activeWorkspaceStore = workspace || provider?.workspaceStore || fallbackWorkspace
// Same as the phone's composer (android MainActivity: LengthFilter(120000)); a test keeps them equal.
const MAX_SAY_TEXT = 120000
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' }
const safeName = (s, limit = 120) => basename(String(s || '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(-limit)
let seq = 0
const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${++seq}` }
const saveTo = (req, path) => new Promise((ok, fail) => {
  let n = 0, settled = false
  const out = createWriteStream(path)
  const interrupted = error => {
    if (settled) return
    settled = true
    // Windows cannot remove an open upload. Wait for its own stream to close.
    out.once('close', () => unlink(path).catch(() => {})); out.destroy(); fail(error)
  }
  req.on('data', (c) => { n += c.length; if (n > MAX_FILE) { req.unpipe(out); interrupted(Object.assign(new Error('файл больше 50 МБ'), { status: 413 })) } })
  out.on('finish', () => { if (!settled) { settled = true; ok(n) } })
  out.on('error', interrupted)
  req.on('error', interrupted)
  req.on('aborted', () => interrupted(new Error('Загрузка файла прервана')))
  req.pipe(out)
})
const saveFeedbackTo = (req, path, limit, overMessage) => new Promise((ok, fail) => {
  let n = 0, settled = false
  const out = createWriteStream(path)
  const interrupted = error => {
    if (settled) return
    settled = true
    out.once('close', () => unlink(path).catch(() => {})); out.destroy(); fail(error)
  }
  req.on('data', (c) => { n += c.length; if (n > limit) { req.unpipe(out); interrupted(Object.assign(new Error(overMessage), { status: 413 })) } })
  out.on('finish', () => { if (!settled) { settled = true; ok(n) } })
  out.on('error', interrupted)
  req.on('error', interrupted)
  req.on('aborted', () => interrupted(new Error('Загрузка файла прервана')))
  req.pipe(out)
})
// Имя вложения из окна → полный путь, только если файл правда лежит в папке вложений
async function attached(names) {
  if (names === undefined) return []
  if (!Array.isArray(names) || names.length > 20) throw Object.assign(new Error('Можно отправить до 20 вложений за раз'), { status: 400 })
  const out = []
  for (const n of names) {
    // Stored names include the upload timestamp in addition to the 120-character original.
    if (typeof n !== 'string' || !n || safeName(n, 200) !== n) throw Object.assign(new Error('Некорректное имя вложения'), { status: 400 })
    let valid = false
    try { valid = (await stat(join(FILES, n))).isFile() } catch {}
    if (!valid) throw Object.assign(new Error('Вложение не найдено: ' + n), { status: 400 })
    out.push(n)
  }
  return out
}

const server = http.createServer(async (req, res) => {
  if (!okHost(req)) { res.writeHead(403); return res.end() }
  const url = new URL(req.url, `http://${HOST}:${PORT}`)
  let questionInFlight
  try {
    if (chrome && url.pathname.startsWith('/api/chrome/')) {
      const localOrigin = `http://${req.headers.host}`
      if (url.pathname === '/api/chrome/owner' && req.headers['x-dzhinni'] === '1' &&
          (!req.headers.origin || req.headers.origin === localOrigin) && ['GET', 'POST'].includes(req.method)) {
        const data = req.method === 'POST' ? JSON.parse(await body(req)) : {}
        return json(res, 200, chrome.owner(data.action))
      }
      if (url.pathname === '/api/chrome/tool' && req.method === 'POST' &&
          req.headers.authorization === `Bearer ${chromeToolKey}`) {
        return json(res, 200, await chrome.tool(JSON.parse(await body(req))))
      }
      if (url.pathname === '/api/chrome/extension' && req.method === 'POST' &&
          /^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin || '')) {
        return json(res, 200, chrome.extension(JSON.parse(await body(req))))
      }
      return json(res, 403, { error: 'Нет доступа к подключению Chrome.' })
    }


    if (await mobileRoutes({ req, res, url, HERE, REPO, provider, state, getChat, zhizn, helpers: helperBalances })) return

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      // окно не встраивается в чужой сайт: иначе под «ДА» можно подложить чужую кнопку
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...windowSecurity() })
      const html=await readFile(join(HERE, 'okno-engine.html'),'utf8')
      return res.end(html)
    }
    if (req.method === 'GET' && url.pathname === '/okno.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      const scripts = await Promise.all(['okno-motion.js', 'chat-render.js', 'okno.js', 'okno-core.js'].map(name => readFile(join(HERE, name), 'utf8')))
      return res.end(scripts.join('\n'))
    }
    if (req.method === 'GET' && url.pathname === '/okno-otzyvy.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(await readFile(join(HERE, 'okno-otzyvy.js')))
    }
    if (req.method === 'GET' && ['/okno-history.js'].includes(url.pathname)) {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(await readFile(join(HERE, url.pathname.slice(1))))
    }
    if (req.method === 'GET' && url.pathname === '/engines.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      return res.end((await Promise.all(['engine-window-appearance.js', 'engines-okno.js', 'chat-composer.js', 'onboarding-guides.js', 'onboarding-ui.js', 'guide-ui.js', 'workspace-ui.js', 'chat-search-ui.js', 'neuro-team-ui.js'].map(name => readFile(join(HERE, name), 'utf8')))).join('\n'))
    }
    if (req.method === 'GET' && url.pathname === '/api/neuro-team') {
      const status = provider?.status?.() || null
      if (status && process.env.ALLY_CLIENT === '1') status.aggregatorConfigured = aggregatorPublicStatus({ repo: REPO }).configured
      return json(res, 200, enrichNeuroTeamSnapshot(neuroTeam, status, probeQoderInstalled()))
    }
    if (req.method === 'GET' && url.pathname === '/api/neuro-team/stats') {
      return json(res, 200, { ok: true, summary: neuroTeam.qualitySummary() })
    }

    if (req.method === 'GET' && url.pathname === '/api/aggregator') {
      return json(res, 200, aggregatorPublicStatus({ repo: REPO }))
    }
    if (req.method === 'GET' && url.pathname === '/api/client-ready' && process.env.ALLY_CLIENT === '1') {
      return json(res, 200, { id: process.env.DZHINNI_CLIENT_BOOT_ID || null })
    }
    if (req.method === 'GET' && url.pathname === '/api/onboarding/status') {
      return json(res, 200, { qoder: probeQoderInstalled(), aggregator: aggregatorPublicStatus({ repo: REPO }) })
    }
    if (req.method === 'GET' && url.pathname === '/chat-composer.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(await readFile(join(HERE, 'chat-composer.js')))
    }
    if (req.method === 'GET' && url.pathname === '/task-board.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(await readFile(join(HERE, 'task-board-ui.js')))
    }
    if (req.method === 'GET' && url.pathname === '/resurs.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(await readFile(join(HERE, 'resurs.js')))
    }
    // Свой значок окна вместо глобуса Edge на панели задач
    if (req.method === 'GET' && url.pathname === '/znachok.png') {
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=86400' })
      return res.end(await readFile(join(HERE, 'dzhinni.png')))
    }
    if (req.method === 'GET' && url.pathname === '/api/state') {
      return json(res, 200, { ...(await repoState()), workspace: activeWorkspaceStore.snapshot(), provider: provider?.status() || { provider: 'claude' }, live: { processes: Object.values(state.processes), panels: state.panels, asks: Object.values(state.asks), voprosy: state.voprosy, said: state.said.at(-1) || null, chat: getChat(), zamer: state.zamer, hod: state.hod } })
    }
    if (req.method === 'GET' && url.pathname === '/api/provider') return json(res, 200, provider?.status() || { provider: 'claude' })
    if (req.method === 'GET' && url.pathname === '/api/workspace') {
      return json(res, 200, { ok: true, workspace: activeWorkspaceStore.snapshot(), busy: Boolean(provider?.status?.().busy) })
    }
    if (req.method === 'GET' && url.pathname === '/api/helper-resources') {
      if (req.headers['x-dzhinni'] !== '1') return json(res, 403, { error: 'Запрос только из AllY' })
      return json(res, 200, await helperBalances.get({ refresh: url.searchParams.get('refresh') === '1' }))
    }
    // «/» в поле ввода: свои команды Джинни + присланные Claude (komandy-claude.mjs).
    if (req.method === 'GET' && url.pathname === '/api/komandy') return json(res, 200, provider?.commands ? provider.commands() : { at: null, list: [] })
    // Кэш подсказки по ходам Claude: последние ходы, итог за сутки, причины промахов (kesh-uchet.mjs).
    if (req.method === 'GET' && url.pathname === '/api/kesh') {
      const storage = process.env.DZHINNI_ENGINE_DATA || join(HERE, '.ally-data')
      return json(res, 200, await keshStatus(storage, { n: Math.min(200, Number(url.searchParams.get('n')) || 20) }))
    }
    if (req.method === 'GET' && url.pathname === '/kesh.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(await readFile(join(HERE, 'kesh-okno.js')))
    }
    if (req.method === 'GET' && url.pathname === '/komandy.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(await readFile(join(HERE, 'komandy-okno.js')))
    }
    if (req.method === 'GET' && url.pathname === '/api/task-board') {
      if (!provider?.taskBoard) return json(res, 409, { error: 'Список поручений доступен в прямом режиме Джинни.' })
      const delivery = provider.taskBoard()
      return json(res, 200, delivery)
    }
    if (req.method === 'GET' && ['/api/performance', '/performance'].includes(url.pathname)) {
      const { performanceReport, performanceHTML } = await import('./performance-view.mjs')
      const report = await performanceReport(REPO, Number(url.searchParams.get('days') || 7))
      if (url.pathname === '/api/performance') return json(res, 200, report)
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' })
      return res.end(performanceHTML(report))
    }
    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
      res.write(': связь есть\n\n')
      const emit = (c) => res.write(c)
      listeners.add(emit)
      const ping = setInterval(() => res.write(': пинг\n\n'), 25000)
      req.on('close', () => { clearInterval(ping); listeners.delete(emit) })
      return
    }
    if (req.method === 'GET' && url.pathname === '/api/otzyvy') return json(res, 200, await otz.sostoyanie())
    // Окно обратной связи спрашивает ответы сразу при открытии, не дожидаясь десятиминутного таймера.
    if (req.method === 'GET' && url.pathname === '/api/otzyvy/check') {
      if (otz?.yashchik) await otz.yashchik().catch(() => {})
      return json(res, 200, await otz.sostoyanie())
    }

    if (req.method === 'GET' && url.pathname === '/vidzhety.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(await readFile(join(HERE, 'vidzhety_okno.js')))
    }

    if (req.method === 'GET' && url.pathname === '/guide') {
      let html = null
      for (const candidate of [join(REPO, 'docs', 'index.html'), join(HERE, '..', 'sborka', 'shablon', 'docs', 'index.html')]) {
        try { html = await readFile(candidate, 'utf8'); break } catch {}
      }
      if (!html) { res.writeHead(404); return res.end('Guide not found') }
      const sec = windowSecurity()
      const rawCsp = sec['content-security-policy'] || ''
      const csp = !rawCsp || rawCsp === "frame-ancestors 'none'"
        ? "frame-ancestors 'self'"
        : rawCsp.replace(/^frame-ancestors\s+/, "frame-ancestors 'self' ")
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': csp, 'x-frame-options': 'SAMEORIGIN' })
      return res.end(html)
    }



    if (req.method === 'GET' && url.pathname === '/api/dostup') return json(res, 200, (await dst.proverit(), dst.svodka()))
    if (req.method === 'GET' && url.pathname === '/api/vidzhety') return json(res, 200, { vidzhety: await vid.spisok() })
    {
      const m = req.method === 'GET' && url.pathname.match(/^\/vidzhet\/([a-z0-9-]{1,40})\/(vid\.html|dannye)$/)
      if (m && m[2] === 'dannye') return json(res, 200, await vid.dannye(m[1]))
      if (m) {
        const s = await vid.stranica(m[1])
        if (!s) { res.writeHead(404); return res.end() }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': s.csp, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
        return res.end(s.html)
      }
    }
    // 
    // путь к .md/.txt в ответе = ссылка, окно читает файл отсюда. Только внутри папки владельца, только текст,
    // секреты и служебное не отдаём.
    if (req.method === 'GET' && url.pathname === '/api/dokumenty') return json(res, 200, dokSpisok())
    if (req.method==='GET' && /^\/fajl\/[A-Za-z0-9_-]{1,1400}$/.test(url.pathname)) {
      const decoded=Buffer.from(url.pathname.slice(6),'base64url').toString('utf8')
      if(decoded.startsWith('@upload/')) {
        const name=decoded.slice(8)
        if(!name || safeName(name,200)!==name) { res.writeHead(404); return res.end() }
        url.pathname='/f/'+encodeURIComponent(name)
      }
    }
    const currentWs = activeWorkspaceStore.current()
    const extraRoots = normalizeWorkspaceKey(currentWs) !== normalizeWorkspaceKey(REPO) ? [currentWs] : []
    if (await skachat(req, res, url, REPO, extraRoots)) return
    if (req.method === 'GET' && url.pathname === '/api/fajl') {
      const put = String(url.searchParams.get('put') || '').replace(/^[`'"«]+|[`'"»]+$/g, '')
      const roots = [...extraRoots, REPO]
      let polnyy = null
      for (const root of roots) {
        const candidate = resolve(root, put)
        const low = candidate.toLowerCase(), rootLow = resolve(root).toLowerCase()
        const vnutri = low.startsWith(rootLow + '\\') || low.startsWith(rootLow + '/')
        if (!vnutri || !/\.(md|txt)$/i.test(candidate) || /[\\/](_?secrets?|\.git|node_modules)[\\/]|\.env/i.test(candidate)) continue
        try {
          const st = await stat(candidate)
          if (st.size > 2e6) return json(res, 413, { oshibka: 'файл больше 2 МБ' })
          return json(res, 200, { put: put.replace(/\\/g, '/'), tekst: await readFile(candidate, 'utf8'), at: st.mtimeMs })
        } catch { polnyy = candidate }
      }
      if (!polnyy) return json(res, 403, { oshibka: 'этот файл окно не открывает' })
      return json(res, 404, { oshibka: 'файла нет' })
    }

    // Страница «Задачи»: все живые задачи из свода + отметка фокуса

    // Карточка задачи — открыть, как страницу в Notion: свойства, текст, вложения, ссылки

    // Стройка навыков — только у владельца: в клиентской копии сводной задачи нет



    if (req.method === 'GET' && url.pathname === '/api/zhelezo') return json(res, 200, await zhelezo(REPO))
    if (req.method === 'GET' && url.pathname === '/api/istoriya') {
      return json(res, 200, await istoriyaRaboty(url.searchParams.get('den'), Object.fromEntries(url.searchParams)))
    }
    if (req.method === 'GET' && url.pathname === '/api/chat/search') {
      const sort = url.searchParams.get('sort') || 'relevance'
      if (!['relevance', 'newest', 'oldest'].includes(sort)) return json(res, 400, { ok: false, error: 'Некорректный порядок сортировки' })
      return json(res, 200, { ok: true, ...getChatSearch().search({
        q: url.searchParams.get('q') || '',
        who: url.searchParams.get('who') || '',
        engine: url.searchParams.get('engine') || '',
        from: url.searchParams.get('from') || '',
        to: url.searchParams.get('to') || '',
        limit: url.searchParams.get('limit') || 20,
        offset: url.searchParams.get('offset') || 0,
        sort
      }) })
    }
    if (req.method === 'GET' && url.pathname === '/api/chat/context') {
      const lineNo = url.searchParams.get('lineNo')
      const id = url.searchParams.get('id')
      if (lineNo === null && id === null) return json(res, 400, { ok: false, error: 'Нужен lineNo или id' })
      const ctx = getChatSearch().context({
        lineNo: lineNo !== null ? Number(lineNo) : undefined,
        id: id !== null ? Number(id) : undefined,
        before: url.searchParams.get('before') ?? 3,
        after: url.searchParams.get('after') ?? 3
      })
      if (!ctx) return json(res, 404, { ok: false, error: 'Сообщение не найдено' })
      return json(res, 200, { ok: true, ...ctx })
    }
    if (req.method === 'GET' && url.pathname === '/api/chat/search/status') {
      const cs = getChatSearch()
      cs.sync()
      return json(res, 200, { ok: true, ...cs.status() })
    }
    if (req.method === 'GET' && url.pathname.startsWith('/f/')) {
      let name = ''
      try { name = decodeURIComponent(url.pathname.slice(3)) } catch {}
      if (!name || safeName(name, 200) !== name) { res.writeHead(404); return res.end() }
      const full = join(FILES, name)
      let st
      try { st = await stat(full) } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'EISDIR') { res.writeHead(404); return res.end() }
        throw e
      }
      if (!st.isFile()) { res.writeHead(404); return res.end() }
      const etag = `"${st.size.toString(16)}-${Math.trunc(st.mtimeMs).toString(16)}"`
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { etag, 'cache-control': 'private, max-age=86400, immutable' })
        return res.end()
      }
      const type = MIME[extname(name).toLowerCase()]
      res.writeHead(200, {
        'content-type': type || 'application/octet-stream',
        'content-length': st.size,
        etag,
        'cache-control': 'private, max-age=86400, immutable',
        'x-content-type-options': 'nosniff',
        'content-disposition': `${type ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`
      })
      createReadStream(full).on('error', () => res.destroy()).pipe(res)
      return
    }
    if (req.method === 'POST' && req.headers['x-dzhinni'] === '1') {
      if (await handleActionPost({
        req, res, url, HERE, REPO, CODEX, FILES, OTZ_FILES, MAX_FILE, body, json,
        provider, otz, vid, references, activeWorkspaceStore, getChatSearch, neuroTeam,
        state, doki, sohranitDoki, dokSpisok, sohranitVoprosy, pravkaZadachi, nazhat, push, mcp,
        clip, safeName, stamp, saveTo, saveFeedbackTo,
      })) return
      if (zhizn && url.pathname === '/api/okno/zhiva') { zhizn.zhiva(); return json(res, 200, { ok: true }) }
      if (zhizn && url.pathname === '/api/okno/zakryta') { zhizn.zakryta(); return json(res, 200, { ok: true }) }
      // Летописец разбирает день через Джинни: текст → доступная нейросеть → текст (tekst-hod.mjs).
      if (url.pathname === '/api/tekst') {
        if (!provider?.tekst) return json(res, 503, { error: 'текстовый ход есть только в прямом режиме моста' })
        try { return json(res, 200, await provider.tekst(JSON.parse(await body(req)))) }
        catch (error) { return json(res, error.status || 500, { error: String(error.message || error).slice(0, 500) }) }
      }
      // запись с микрофона окна/телефона: PCM 16 кГц 16 бит моно или IMA-ADPCM 4:1, до 10 минут

      const data = JSON.parse((await body(req)) || '{}')
      // голос: кусок текста (окно режет ответ по предложениям) → mp3 Светланы; ошибка → окно говорит голосом Windows

      if (url.pathname === '/say') {
        const openChoices = (state.voprosy || []).filter(q => !q.otvechen && q.options?.length)
        if (Object.hasOwn(data, 'questionDismiss')) {
          const id = data.questionDismiss?.id
          if (typeof id !== 'string' || !id || Object.keys(data).length !== 1)
            return json(res, 400, { ok: false, error: 'Неверный вопрос' })
          if (answeringQuestions.has(id)) return json(res, 409, { ok: false, error: 'Ответ уже отправляется' })
          if (openChoices.some(q => q.id === id)) {
            state.voprosy = state.voprosy.filter(q => q.id !== id)
            await sohranitVoprosy?.()
          }
          return json(res, 200, { ok: true })
        }
        const answer = validateChoiceAnswer(data, state.voprosy, answeringQuestions)
        if (answer?.error) return json(res, answer.status, { ok: false, error: answer.error })
        if (answer) {
          questionInFlight = answer.question.id
          answeringQuestions.add(questionInFlight)
        }
        if (data.clientMessageId !== undefined && (typeof data.clientMessageId !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(data.clientMessageId)))
          return json(res, 400, { error: 'Неверный ID сообщения' })
        if (data.sentAt !== undefined && (!Number.isSafeInteger(data.sentAt) || data.sentAt <= 0 || data.sentAt > 8640000000000000))
          return json(res, 400, { error: 'Неверное время отправки' })
        const sentAt = data.sentAt ?? Date.now()
        // the phone lets 120 000 characters through, the bridge silently kept the first 4 000.
        // Now one limit for both, and a longer text is refused out loud (the phone keeps it in the field), not cut.
        if (String(data.text ?? '').length > MAX_SAY_TEXT) return json(res, 413, { ok: false, error: `Сообщение длиннее ${MAX_SAY_TEXT.toLocaleString('ru-RU')} знаков — раздели на части` })
        const text = answer?.text ?? String(data.text ?? '').trim()
        const files = await attached(data.files)
        // Mobile proxy deliberately does not forward Origin, so a known token alone grants no mobile disk access.
        if (data.references?.length && req.headers.origin !== `http://${req.headers.host}`) return json(res, 403, { ok: false, error: 'Ссылки на файлы компьютера отправляются из окна на компьютере' })
        const localFiles = await references.resolve(data.references)
        if (files.length + localFiles.length > 20) return json(res, 400, { ok: false, error: 'Можно отправить до 20 вложений за раз' })
        if (!text && !files.length && !localFiles.length) return json(res, 400, { ok: false })
        // Ответ на вопрос из «Ждёт тебя»: вопрос помечается «ответ получен», а мне в ту же реплику — что сделать
        // с ответом. решённые вопросы висели, пользователь спрашивал повторно.
        let pamyatka = ''
        const mOtv = /^Ответ на твой вопрос «([\s\S]*?)»:/.exec(text)
        const vOtv = answer?.question || (mOtv && state.voprosy.find((v) => v.text === mOtv[1]))
        if (vOtv) {
          pamyatka = answer ? `\n\n[окно: владелец нажал вариант ответа на вопрос id=${vOtv.id}. Продолжи по выбранному ответу.]`
            : `\n\n[окно: это ответ на вопрос id=${vOtv.id}. В этом же ходе: решение — в задача.md и letopisec.py decision; вопрос закрыт — vopros snyat; закрыт частично — vopros zadat с суженным текстом]`
        }
        const viewNote = formatViewContext(data.viewContext)
        const content = (files.length
          ? `${text}\n\nВложения из окна (открой их Read):\n${files.map((n) => join(FILES, n)).join('\n')}`.trim()
          : text) + (localFiles.length ? '\n\nЛокальные файлы, которыми пользователь поделился по пути (без загрузки; читай с диска):\n' + localFiles.map(f => JSON.stringify({ path: f.path, name: f.name, size: f.size })).join('\n') : '') + pamyatka + viewNote
        let receipt
        if (provider) receipt = await provider.enqueue(content, files.filter(name => /\.(png|jpe?g|webp|gif|bmp)$/i.test(name)).map(name => join(FILES, name)),
          provider.status().provider === 'direct' ? { ...data.taskContext, clientMessageId: answer?.question.id ?? data.clientMessageId,
            sentAt, deferDispatch: true, files, chronicleText: text, chronicleLocalFiles: localFiles.map(file => file.name) } : data.taskContext)
        else if (PUT === 'ochered') { ochered.push(content); razbudit() }
        else await mcp.notification({ method: 'notifications/claude/channel', params: { content, meta: { chat_id: 'okno' } } })
        if (receipt?.messageId && provider.dispatchQueued) {
          // A lost HTTP response must release the durable queue entry even while secondary writes are pending.
          const dispatch = () => {
            res.off('finish', dispatch)
            res.off('close', dispatch)
            provider.dispatchQueued(receipt.messageId)
          }
          if (res.destroyed) dispatch()
          else { res.once('finish', dispatch); res.once('close', dispatch) }
        }
        // id телефона помнит сам мост — иначе при поставщике не-direct (его проверка
        // контекста чужих полей не берёт) запись шла без clientMessageId и пузырь «жду» на телефоне не снимался.
        const clientMessageId = answer?.question.id ?? data.clientMessageId
        const historyText = text + (localFiles.length ? '\n\n' + localFiles.map(f => `Файл на компьютере (без загрузки): ${f.name} · ${f.size} байт\n\`${f.path}\``).join('\n') : '')
        try {
          await remember('ty', historyText, files, null, { sentAt, clientMessageId, ...receipt, ...(receipt?.clientMessageId ? {} : { clientMessageId }) })
          if (vOtv) vOtv.otvechen = Date.now()
          const dismissed = new Set(!answer ? openChoices.filter(q => q !== vOtv && !q.otvechen &&
            !answeringQuestions.has(q.id) && (!receipt?.duplicate || q.at < receipt.acceptedAt)) : [])
          if (dismissed.size) state.voprosy = state.voprosy.filter(q => !dismissed.has(q))
          if (vOtv || dismissed.size) await sohranitVoprosy?.()
        } catch (error) {
          if (!receipt?.messageId || !provider.dispatchQueued) throw error
          log('Сообщение принято, не сохранены дополнительные данные', receipt.messageId, error.message)
        }
        if (res.destroyed) return
        return json(res, 200, { ok: true, sentAt: receipt?.sentAt ?? sentAt, acceptedAt: receipt?.acceptedAt ?? Date.now(),
          ...(receipt?.messageId && { messageId: receipt.messageId, state: receipt.state }) })
      }
    }
    res.writeHead(404); res.end()
  } catch (e) {
    log('ошибка запроса', url.pathname, e.message)
    otz.sobytie('oshibka', bezPutey(`${dlyaOtzyva(url.pathname)}: ${e.message}`))
    json(res, [400, 413].includes(e.status) ? e.status : 500, { ok: false, error: e.message })
  } finally {
    if (questionInFlight) answeringQuestions.delete(questionInFlight)
  }
})
server.on('error', (e) => {
  log('окно не поднялось:', e.code === 'EADDRINUSE' ? `порт ${PORT} занят (второй мост уже запущен?)` : e.message)
  if (EXTERNAL) { provider.close(); process.exit(1) }
})
server.once('close', () => {
  clearInterval(helperRefresh)
  clearInterval(zhiznTimer)
  if (chatSearchInstance && chatSearchInstance !== chatSearch) chatSearchInstance.close?.()
})
server.listen(PORT, HOST, () => log(`окно: http://${HOST}:${PORT}  репо: ${REPO}`))
return server
}
