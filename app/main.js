// Окно AllY на Electron: своя программа со своим Chromium, без WebView2 и Edge.
// Ждёт мост (../most/server.mjs) на 127.0.0.1:8798 и показывает его страницу.
// ярлык на панели задач запускает Dzhinni.exe напрямую, без переменной DZHINNI_PORT;
// прежнее умолчание 8794 показывало «Жду локальный мост…» навсегда — теперь умолчание совпадает с живым мостом.
const { app, BrowserWindow, dialog, session, shell, ipcMain } = require('electron')
const fs = require('fs')
const path = require('path')
const clientRuntime = require('./client-runtime.cjs')(__dirname)
const { createStartup } = require('./startup')
const { createClientUpdater, checkUpdate } = require('./client-update.cjs')

const PORT = clientRuntime.port
const ADRES = `http://127.0.0.1:${PORT}`
const ZNACHOK = path.join(__dirname, 'dzhinni.ico')
const RAZRESHENO = new Set(['media', 'clipboard-read', 'clipboard-sanitized-write', 'notifications'])
const previewOrigins = new Set()

// Папка установки клиента: на уровень выше «programma» лежат app, most, core и .ally-client.json.
// В режиме разработки (electron из node_modules) такого набора нет — кнопка обновления тогда скрыта,
// чтобы не обещать установку там, где её некуда ставить.
function naytiUstanovku() {
  const root = path.resolve(path.dirname(process.execPath), '..')
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(root, '.ally-client.json'), 'utf8'))
    if (cfg.schema !== 1) return null
    for (const name of ['app', 'most', 'programma']) {
      if (!fs.statSync(path.join(root, name)).isDirectory()) return null
    }
    return root
  } catch { return null }
}
const USTANOVKA = naytiUstanovku()

// Состояние обновления одно на окно: доступен ли новый выпуск и не идёт ли установка.
let updateState = { available: false, version: null, checkedAt: 0, installing: false }
let checking = null
function poslatObnovlenie() {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('ally-update:state', updateState)
  }
}
function proveritObnovlenie() {
  if (!USTANOVKA) return Promise.resolve(updateState)
  if (checking) return checking
  checking = checkUpdate(app.getVersion()).then(found => {
    updateState = { available: Boolean(found), version: found ? found.version : null,
      checkedAt: Date.now(), installing: false }
    poslatObnovlenie()
    return updateState
  }).finally(() => { checking = null })
  return checking
}

app.setName('AllY')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
// Папка данных окна прежняя («Джинни»): тема, черновик и вход окна переживают переименование.
// Вторая копия на этом же компьютере (проба клиентской на 8795) — свои данные и своя группа на панели задач,
// иначе замок одного окна погасит её как повторный запуск первой.
let appData
try { appData = app.getPath('appData') }
catch {
  appData = path.join(clientRuntime.root, '.ally-data', 'appdata')
  require('node:fs').mkdirSync(appData, { recursive: true })
  app.setPath('appData', appData)
}
app.setPath('userData', path.join(appData, PORT === 8794 ? 'Джинни' : `Джинни-${PORT}`))
app.setAppUserModelId(PORT === 8794 ? 'AllY.Dzhinni.Okno' : `AllY.Dzhinni.Okno.${PORT}`)

// второе окно не плодим: повторный запуск поднимает первое
if (!app.requestSingleInstanceLock()) app.quit()

let okno = null
let startup = null

// След запуска: без него «Жду локальный мост…» на экране ничего не говорит о том, где именно ждём.
const sled = (t) => {
  try {
    require('fs').appendFileSync(path.join(app.getPath('userData'), 'startup.log'),
      `${new Date().toISOString()} ${t}\n`)
  } catch {}
}

function oshibkaStarta(error) {
  if (startup?.cancelled || (okno && okno.isDestroyed())) return
  dialog.showErrorBox('AllY', error instanceof Error ? error.message : String(error))
  startup?.close()
  app.quit()
}

function mostZhiv(seconds) { return clientRuntime.waitForBridge(seconds) }

function svoya(url) {
  try { return new URL(url).origin === ADRES } catch { return false }
}
function svoyaRamka(url) {
  try { return svoya(url) || previewOrigins.has(new URL(url).origin) } catch { return false }
}

// свои виджеты (/vidzhet/…) пишет нейросеть — им ни микрофона, ни буфера обмена, даже если песочница даст сбой
const vidzhet = (url) => { try { return new URL(url).pathname.startsWith('/vidzhet/') } catch { return true } }

function razresheniya() {
  const ses = session.defaultSession
  // Only the local build endpoint can authorize a disposable client origin.
  ses.webRequest.onHeadersReceived({ urls: [ADRES + '/api/developer/preview'] }, (details, callback) => {
    const header = Object.entries(details.responseHeaders || {}).find(([key]) => key.toLowerCase() === 'x-ally-preview-origin')?.[1]?.[0]
    if (details.statusCode === 200 && header) try {
      const url = new URL(header), port = Number(url.port)
      if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && port >= 22000 && port < 37000 && url.origin === header) previewOrigins.add(url.origin)
    } catch {}
    callback({})
  })
  // камера не нужна никогда; из «media» — только звук
  const bezKamery = (perm, det) => perm !== 'media' || !(det?.mediaTypes || []).includes('video') && det?.mediaType !== 'video'
  ses.setPermissionRequestHandler((wc, perm, cb, det) => cb(svoyaRamka(det.requestingUrl) && !vidzhet(det.requestingUrl) && RAZRESHENO.has(perm) && bezKamery(perm, det)))
  ses.setPermissionCheckHandler((wc, perm, origin, det) => svoyaRamka(origin) && !vidzhet(det.requestingUrl || origin) && RAZRESHENO.has(perm) && bezKamery(perm, det))
}

function sozdatOkno() {
  okno = new BrowserWindow({
    title: 'AllY',
    icon: ZNACHOK,
    backgroundColor: '#0b0f14',
    minWidth: 800,
    minHeight: 560,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true, sandbox: true, spellcheck: false, backgroundThrottling: false,
      // Кнопка «Обновить AllY» спрашивает у программы, доступна ли установка из GitHub.
      preload: path.join(__dirname, 'update-preload.cjs'),
    },
  })
  okno.setMenu(null)
  startup.present(okno).then(() => { sled('заставка закрыта, окно показано'); clientRuntime.markReady() })
    .catch(error => { sled('present ошибка: ' + (error?.message || error)); oshibkaStarta(error) })
  okno.webContents.on('did-finish-load', () => sled('страница загружена'))
  okno.webContents.on('did-fail-load', (e, code, opis, url, main) => { if (main) sled('страница не загрузилась: ' + code + ' ' + opis) })
  // чужие ссылки — в обычный браузер, не внутрь окна
  // наружу — только веб-адреса: file:, ms-msdt: и прочие схемы запускают программы на компьютере
  const naruzhu = (url) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url) }
  okno.webContents.setWindowOpenHandler(({ url }) => { naruzhu(url); return { action: 'deny' } })
  okno.webContents.on('will-navigate', (e, url) => { if (!svoya(url)) { e.preventDefault(); naruzhu(url) } })
  // виджет в своей рамке не уходит на чужой адрес — иначе унесёт данные в строке адреса
  okno.webContents.on('will-frame-navigate', (e) => { if (!e.isMainFrame && !svoyaRamka(e.url) && !/^about:/.test(e.url)) e.preventDefault() })
  // мост перезапустили — страница отвалилась: ждём и подгружаем снова
  okno.webContents.on('did-fail-load', async (e, kod, opis, url, glavnyj) => {
    if (!glavnyj) return
    if (await mostZhiv(30).catch(() => false)) okno.loadURL(ADRES)
  })
  okno.loadURL(ADRES)
  storozh(okno)
  pulsMosta(okno)
}

// 
// Окно трое суток без перезапуска держало ядро на 100% и зависло. Сторож страницы:
// - раз в минуту меряет процессор и память страницы, раз в час пишет в журнал (следующий раз будет что смотреть);
// - 5 минут подряд выше 60% ядра — страница перезагружается (переписка живёт в мосте, черновик поля сохраняем);
// - страница старше суток, окно не в фокусе 10+ минут и поле пустое — тихая перезагрузка, чистит накопленное.
const ZHURNAL = path.join(app.getPath('userData'), 'storozh.log')
function zapis(t) { try { require('fs').appendFileSync(ZHURNAL, `${new Date().toISOString()} ${t}\n`) } catch {} }
function storozh(win) {
  let goryacho = 0, zagruzheno = Date.now(), vneFokusa = 0, minuta = 0
  win.webContents.on('did-finish-load', () => { zagruzheno = Date.now(); goryacho = 0 })
  win.on('focus', () => { vneFokusa = 0 })
  const chernovik = () => win.webContents.executeJavaScript("(document.getElementById('q')||{}).value||''").catch(() => '')
  const perezagruzit = async (pochemu) => {
    const tekst = await Promise.race([chernovik(), new Promise(r => setTimeout(() => r(''), 2000))])
    zapis(`перезагружаю страницу: ${pochemu}`)
    if (tekst) win.webContents.once('did-finish-load', () => win.webContents.executeJavaScript(
      `(()=>{const q=document.getElementById('q');if(q&&!q.value){q.value=${JSON.stringify(tekst)};q.dispatchEvent(new Event('input'))}})()`).catch(() => {}))
    win.webContents.reload()
  }
  setInterval(async () => {
    if (win.isDestroyed()) return
    minuta++
    const pid = win.webContents.getOSProcessId()
    const m = app.getAppMetrics().find(x => x.pid === pid)
    const cpu = m?.cpu?.percentCPUUsage ?? 0, mb = Math.round((m?.memory?.workingSetSize || 0) / 1024)
    if (minuta % 60 === 0) zapis(`страница: процессор ${cpu.toFixed(0)}%, память ${mb} МБ, работает ${Math.round((Date.now() - zagruzheno) / 36e5)} ч`)
    goryacho = cpu > 60 ? goryacho + 1 : 0
    vneFokusa = win.isFocused() ? 0 : vneFokusa + 1
    if (goryacho >= 5) return perezagruzit(`процессор ${cpu.toFixed(0)}% пять минут подряд, память ${mb} МБ`)
    if (Date.now() - zagruzheno > 24 * 36e5 && vneFokusa >= 10 && !(await chernovik())) perezagruzit('страница старше суток, окно не в фокусе — чистка')
  }, 60e3)
}

// а мост в 01:58 получил «закрыта» от страницы
// (pagehide), больше ни одного «жива» не услышал и в 02:42 закрылся — сообщения до утра не уходили.
// Теперь жизнь окна подтверждает САМА программа, а не страница: её таймер не замедляется в фоне и не зависит
// от того, работает ли скрипт страницы. «Закрыта» — только когда окно действительно уничтожено.
// Мост пропал при живом окне — страница сама попросит, а программа поднимает задачу планировщика.
function pulsMosta(win) {
  const poslat = (put) => new Promise((ok) => {
    const req = require('http').request({ host: '127.0.0.1', port: PORT, path: put, method: 'POST',
      headers: { 'x-dzhinni': '1', 'content-length': 0 }, timeout: 5000 }, (res) => { res.resume(); ok(res.statusCode) })
    req.on('error', () => ok(0)); req.on('timeout', () => { req.destroy(); ok(0) }); req.end()
  })
  let podnimayu = 0
  const puls = async () => {
    if (win.isDestroyed()) return
    if (await poslat('/api/okno/zhiva')) return
    // мост не отвечает: раз в 2 минуты пробуем поднять его, окно потом само подгрузит страницу
    if (Date.now() - podnimayu < 120e3) return
    podnimayu = Date.now()
    zapis('мост не отвечает при открытом окне — запускаю задачу планировщика')
    clientRuntime.start()
    if (await mostZhiv(60) && !win.isDestroyed()) win.loadURL(ADRES)
  }
  puls(); const t = setInterval(puls, 20e3)
  win.on('closed', () => { clearInterval(t); poslat('/api/okno/zakryta') })
}

app.on('second-instance', () => {
  if (!okno || !okno.isVisible()) {
    startup?.focus()
    return
  }
  if (okno.isMinimized()) okno.restore()
  okno.focus()
})

// Задача планировщика, которая поднимает сам мост (engine-server.mjs на 8798).

// Запуск с панели задач идёт прямо в exe, без launch-engine.ps1 — мост может быть не поднят.
// Поднимаем его сами и ждём: иначе окно минуту смотрит в закрытый порт.
function podnyatMost() { clientRuntime.start() }

app.whenReady().then(async () => {
  sled('whenReady, порт ' + PORT)
  razresheniya()
  // Окно всегда спрашивает, доступна ли установка, — так кнопка не появляется
  // там, где программу запустили из исходников.
  ipcMain.handle('ally-update:available', () => Boolean(USTANOVKA))
  ipcMain.handle('ally-update:state', () => updateState)
  ipcMain.handle('ally-update:check', () => proveritObnovlenie())
  if (USTANOVKA) {
    const ustanovit = createClientUpdater({
      root: USTANOVKA, port: PORT, current: app.getVersion(), app, getWindow: () => okno,
    })
    ipcMain.handle('ally-update:install', async event => {
      updateState = { ...updateState, installing: true }
      poslatObnovlenie()
      const result = await ustanovit(event)
      updateState = { ...updateState, installing: false }
      poslatObnovlenie()
      return result
    })
    sled('обновление из GitHub включено: ' + USTANOVKA)
  } else sled('обновление из GitHub недоступно: папка установки не найдена')
  startup = createStartup(ZNACHOK)
  try {
    await startup.ready
    sled('заставка готова')
    podnyatMost()
    const zhiv = await mostZhiv(60)
    sled('мост ' + (zhiv ? 'отвечает' : 'не отвечает'))
    if (!zhiv) throw new Error('Не запустился локальный мост AllY. Запусти установку ещё раз. Для диагностики открой .ally-data/server.err.log в папке установки.')
    const stranica = await startup.waitForPage(ADRES)
    sled('страница ' + (stranica ? 'отвечает' : 'не отвечает'))
    if (!stranica) {
      throw new Error('Порт моста открыт, но страница AllY пока не отвечает. Закрой это сообщение и запусти AllY ещё раз.')
    }
    sled('создаю окно')
    sozdatOkno()
    // Значок обновления: проверяем при старте и раз в шесть часов, без загрузки пакета.
    void proveritObnovlenie()
    setInterval(() => { if (okno && !okno.isDestroyed()) void proveritObnovlenie() }, 6 * 3600e3).unref?.()
  } catch (error) {
    sled('ошибка старта: ' + (error?.message || error))
    oshibkaStarta(error)
  }
}).catch(oshibkaStarta)

app.once('will-quit', () => clientRuntime.stop())
app.on('window-all-closed', () => app.quit())
