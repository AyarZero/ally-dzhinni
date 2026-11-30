// Нативное сжатие существующей сессии DeepSeek Harness (/compact через SDK JSON-RPC).
// Никогда не создаёт и не ветвит сессию, не отправляет текст в чат.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { dshEnv, dshInstall, DSH_MODEL } from './dsh-turn.mjs'
import { profileModel } from './dsh-model.mjs'

export function dshCompact({
  cwd,
  threadId,
  model = null,
  env = process.env,
  timeoutMs = 180000,
  spawnProcess = spawn,
} = {}) {
  if (!threadId) return Promise.reject(new Error('Нет текущей сессии DeepSeek'))
  let install
  try { install = dshInstall(env) } catch (error) { return Promise.reject(error) }
  const resolvedModel = model || profileModel(env) || DSH_MODEL.id

  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawnProcess(install.exe, [install.bin, '--profile', 'sdk'], {
        cwd,
        env: dshEnv(env),
        windowsHide: true,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(error)
      return
    }

    let settled = false, shuttingDown = false, nextId = 1, stderr = ''
    const pending = new Map()
    const timer = setTimeout(() => fail(new Error('Исход сжатия DeepSeek неизвестен: истекло время ожидания')), timeoutMs)
    timer.unref?.()

    function cleanup() {
      clearTimeout(timer)
      for (const [, item] of pending) item.reject(new Error('SDK-процесс DeepSeek завершился раньше ответа'))
      pending.clear()
      try { child.stdin?.end() } catch {}
      if (child.exitCode == null && child.signalCode == null) {
        try { child.kill() } catch {}
      }
    }

    function fail(error) {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }

    function succeed(result) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      pending.clear()
      resolve(result)
    }

    function rpc(method, params) {
      return new Promise((res, rej) => {
        if (settled) { rej(new Error('Соединение закрыто')); return }
        const id = nextId++
        pending.set(id, { resolve: res, reject: rej })
        try {
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
        } catch (error) {
          pending.delete(id)
          rej(error)
        }
      })
    }

    createInterface({ input: child.stdout }).on('line', raw => {
      let msg
      try { msg = JSON.parse(String(raw).replace(/^\uFEFF/, '')) } catch { return }
      if (!msg || typeof msg !== 'object') return
      if (msg.id != null && pending.has(msg.id)) {
        const { resolve: res, reject: rej } = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) rej(new Error(msg.error.message || 'Ошибка SDK DeepSeek'))
        else res(msg.result)
      }
    })

    child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-2000) })
    child.once('error', error => fail(error))
    child.once('close', (code) => {
      if (!settled && !shuttingDown) {
        fail(new Error('DeepSeek SDK закрылся до завершения сжатия' + (code != null ? ` (код ${code})` : '') + (stderr.trim() ? ': ' + stderr.trim().slice(-200) : '')))
      }
    })

    void (async () => {
      await rpc('initialize', { cwd, provider: 'deepseek-account', model: resolvedModel })
      await rpc('session/resume', { sessionId: threadId })
      const reply = await rpc('session/query', {
        sessionId: threadId,
        contentBlocks: [{ type: 'text', text: '/compact' }],
      })
      const result = reply?.kind === 'command' ? reply?.execution?.result : null
      if (!result || result.kind !== 'success') {
        const message = result?.text || 'Команда /compact не подтвердила сжатие DeepSeek'
        throw new Error(message)
      }
      const summaryText = String(result.text || '')
      const noHistory = /No compactable history/i.test(summaryText)
      shuttingDown = true
      await Promise.race([
        rpc('shutdown', {}).catch(() => {}),
        new Promise(done => setTimeout(done, 2000)),
      ])
      try { child.stdin?.end() } catch {}
      await new Promise(done => {
        if (child.exitCode != null || child.signalCode != null) { done(); return }
        const killTimer = setTimeout(() => { try { child.kill() } catch {}; done() }, 1500)
        killTimer.unref?.()
        child.once('close', () => { clearTimeout(killTimer); done() })
      })
      succeed({ threadId, state: 'completed', summaryText, noHistory })
    })().catch(fail)
  })
}
