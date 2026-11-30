// Только клиентская сборка: запускает собственный мост без задач планировщика владельца.
const fs = require('fs')
const path = require('path')
const { spawn, spawnSync } = require('child_process')
const { randomUUID } = require('node:crypto')

module.exports = function clientRuntime(here) {
  const root = [path.resolve(here, '..'), path.resolve(here, '../../..')]
    .find(folder => fs.existsSync(path.join(folder, '.ally-client.json')))
  if (!root) throw Error('Не найдено описание пользовательской сборки AllY')
  const config = JSON.parse(fs.readFileSync(path.join(root, '.ally-client.json'), 'utf8'))
  if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65534) throw Error('Неверный порт AllY')
  const storage = path.join(root, '.ally-data')
  const bridgeId = randomUUID()
  const receipt = process.env.ALLY_SETUP_RECEIPT
  let child = null
  function start() {
    if (child && child.exitCode === null && child.signalCode === null) return
    fs.mkdirSync(storage, { recursive: true })
    const env = { ...process.env }
    // Ярлык пробы может быть запущен из другой Джинни: её история и порты не наследуются.
    for (const key of Object.keys(env)) if (key.startsWith('DZHINNI_')) delete env[key]
    // The first slot uses the machine's standard Codex login; the second belongs to this installation.
    delete env.CODEX_HOME
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ALLY_SETUP_RECEIPT
    let tools = []
    const toolsFile = path.join(storage, 'install-tools.json')
    if (fs.existsSync(toolsFile)) {
      tools = JSON.parse(fs.readFileSync(toolsFile, 'utf8').replace(/^\uFEFF/, ''))
      if (!Array.isArray(tools)) tools = []
    }
    const validTools = tools.filter(file => typeof file === 'string' && path.isAbsolute(file) && fs.existsSync(file))
    const node = validTools.find(file => path.basename(file).toLowerCase() === 'node.exe') || 'node'
    const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'Path'
    env[pathKey] = [...new Set(validTools.map(file => path.dirname(file))), env[pathKey]].filter(Boolean).join(path.delimiter)
    Object.assign(env, { ALLY_CLIENT: '1', DZHINNI_REPO: root,
      DZHINNI_PROVIDER: 'direct', DZHINNI_PORT: String(config.port),
      DZHINNI_ENGINE_DATA: storage, DZHINNI_MOBILE_ENABLED: '0', DZHINNI_CLIENT_BOOT_ID: bridgeId,
      ALLY_COMMAND_LOG_DIR: path.join(storage, 'command-output') })
    const feedback = config.feedbackUrl
    if (feedback) {
      const address = new URL(feedback)
      if (address.protocol !== 'https:' || address.username || address.password) throw Error('Неверный адрес обратной связи')
      env.DZHINNI_OTZYVY = address.href.replace(/\/$/, '')
    }
    const previewFile=path.join(root,'.ally-preview.json')
    if(fs.existsSync(previewFile))env.DZHINNI_PREVIEW_ANCESTORS=JSON.stringify(JSON.parse(fs.readFileSync(previewFile,'utf8')).origins)
    const out = fs.openSync(path.join(storage, 'server.out.log'), 'a')
    const err = fs.openSync(path.join(storage, 'server.err.log'), 'a')
    try {
      child = spawn(node, [path.join(root, 'most', 'engine-server.mjs')], {
        cwd: root, env, windowsHide: true, shell: false, detached: true, stdio: ['ignore', out, err] })
      const launched = child
      launched.once('error', error => {
        fs.appendFileSync(path.join(storage, 'server.err.log'), error.message + '\n')
        if (child === launched) child = null
      })
      launched.once('exit', () => { if (child === launched) child = null })
      child.unref()
    } finally { fs.closeSync(out); fs.closeSync(err) }
  }
  function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) { child = null; return }
    const pid = child.pid
    child = null
    if (process.platform === 'win32' && pid) {
      spawnSync('taskkill.exe', ['/pid', String(pid), '/t', '/f'], { windowsHide: true })
    } else if (pid) {
      try { process.kill(pid, 'SIGTERM') } catch {}
    }
  }
  async function waitForBridge(seconds) {
    const until = Date.now() + seconds * 1000
    do {
      try {
        const response = await fetch(`http://127.0.0.1:${config.port}/api/client-ready`, { signal: AbortSignal.timeout(900) })
        if (response.ok && (await response.json().catch(() => null))?.id === bridgeId) return true
        throw Error('Локальный порт AllY занят другой программой. Закрой другое окно AllY и попробуй снова.')
      } catch (error) {
        if (error.message.startsWith('Локальный порт')) throw error
      }
      if (!child || child.exitCode !== null) return false
      await new Promise(resolve => setTimeout(resolve, 300))
    } while (Date.now() < until)
    return false
  }
  function markReady() {
    if (/^[0-9a-f]{32}$/.test(receipt || '')) fs.writeFileSync(path.join(storage, `setup-ready-${receipt}`), 'ready')
  }
  return { root, port: config.port, start, stop, waitForBridge, markReady }
}
