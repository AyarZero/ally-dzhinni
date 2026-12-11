// Multiple Codex (ChatGPT) accounts via isolated CODEX_HOME directories. Metadata-only probing + interactive login.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { codexCommand } from './codex-cli.mjs'
import { codexQuota } from '../core/availability-policy.mjs'
import { subscriptionEnv } from './local-executor-probes.mjs'
import { engineDataDirectory } from './helper-policy.mjs'

const VALID_IDS = ['primary', 'secondary']
const AUTO_SWITCH_FRESH_MS = 2 * 60 * 1000

function safeWriteJson(file, data) {
  const tmp = file + '.tmp'
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  renameSync(tmp, file)
}

function resetOffer(data) {
  const summary = data?.rateLimitResetCredits
  if (data?.accountType !== 'chatgpt' || data.authRequired || data.rateLimitError || !(summary?.availableCount > 0)) return null
  const credit = summary.credits?.find(item => item.status === 'available' && item.resetType === 'codexRateLimits'
    && typeof item.id === 'string' && item.id && (item.expiresAt == null || item.expiresAt * 1000 > Date.now()))
  const limits = data.rateLimitsByLimitId?.codex ?? data.rateLimits
  const labels = new Map([[300, '5 часов'], [10080, 'Неделя'], [43200, 'Месяц']])
  const windows = [limits?.primary, limits?.secondary].filter(window => labels.has(window?.windowDurationMins) && Number.isFinite(window.usedPercent))
  if (!credit || !windows.some(window => window.usedPercent > 20)) return null
  return { creditId: credit.id, windows: windows.filter(window => window.usedPercent > 0).map(window => labels.get(window.windowDurationMins)) }
}

export function createCodexAccounts({ storage = engineDataDirectory(), repo, quotaFn = null, resetFn = null, spawnFn = spawn, onUpdate = () => {} } = {}) {
  const file = join(storage, 'codex-accounts.json')
  const secondaryDefaultHome = join(storage, 'codex-homes', 'secondary')
  let state = {
    active: 'primary',
    accounts: [
      { id: 'primary', nick: '', home: null, added: true },
      { id: 'secondary', nick: '', home: secondaryDefaultHome, added: false }
    ]
  }
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (parsed && Array.isArray(parsed.accounts)) {
        const byId = new Map(parsed.accounts.filter(a => a && VALID_IDS.includes(a.id)).map(a => [a.id, a]))
        const p = byId.get('primary'), s = byId.get('secondary')
        state = {
          active: VALID_IDS.includes(parsed.active) ? parsed.active : 'primary',
          accounts: [
            { id: 'primary', nick: String(p?.nick || '').slice(0, 32), home: null, added: p?.added !== false },
            { id: 'secondary', nick: String(s?.nick || '').slice(0, 32), home: String(s?.home || secondaryDefaultHome), added: Boolean(s?.added) }
          ]
        }
        if (!state.accounts.some(a => a.added)) state.accounts[0].added = true
        if (!state.accounts.some(a => a.id === state.active && a.added)) state.active = state.accounts.find(a => a.added).id
      }
    } catch {}
  }

  const cache = {}
  const loginState = {}
  const loginChildren = {}
  const logoutChildren = new Set()
  const resetting = new Set()

  const save = () => {
    mkdirSync(storage, { recursive: true })
    safeWriteJson(file, state)
  }

  const find = id => state.accounts.find(a => a.id === id) || null
  const hasSecondary = () => Boolean(find('secondary')?.added)

  function envFor(id, baseEnv = process.env) {
    const acc = find(id)
    const out = subscriptionEnv(baseEnv)
    if (acc?.home) out.CODEX_HOME = acc.home
    return out
  }

  function activeEnv(baseEnv = process.env) {
    return envFor(state.active, baseEnv)
  }

  function activeHome() {
    return find(state.active)?.home || null
  }

  function addSecondary() {
    const slot = state.accounts.find(a => !a.added)
    if (slot) {
      if (slot.home) mkdirSync(slot.home, { recursive: true })
      slot.added = true
      save()
      onUpdate()
    }
    return snapshot()
  }

  function disconnect(id) {
    const account = find(id)
    if (!account?.added) return state.active
    const other = state.accounts.find(a => a.added && a.id !== id)
    if (!other) throw new Error('Сначала подключи второй аккаунт Codex')
    if (loginChildren[id] || logoutChildren.has(id)) throw new Error('Сначала заверши вход в этот аккаунт')
    if (resetting.has(id)) throw new Error('Дождись завершения сброса лимитов')
    account.added = false
    if (state.active === id) state.active = other.id
    save()
    onUpdate()
    return state.active
  }

  function select(id) {
    const acc = find(id)
    if (!acc || !acc.added) throw new Error('Этот аккаунт Codex ещё не подключён')
    const changed = state.active !== id
    state.active = id
    save()
    onUpdate()
    return { changed, snapshot: snapshot() }
  }

  // Account failover requires a confirmed quota and a separate, available login.
  function autoSelect({ now = Date.now(), maxAgeMs = AUTO_SWITCH_FRESH_MS } = {}) {
    const added = state.accounts.filter(a => a.added)
    if (added.length < 2) return { changed: false, reason: 'single' }
    const fresh = id => {
      const row = cache[id]
      return Boolean(row) && Number.isFinite(row.observedAt) && now - row.observedAt >= 0 && now - row.observedAt <= maxAgeMs
    }
    const current = cache[state.active]
    if (!find(state.active) || !current || !fresh(state.active)) return { changed: false, reason: 'active_unknown' }
    if (current.quota?.state !== 'exhausted') return { changed: false, reason: 'active_ok' }
    const candidate = added.find(acc => acc.id !== state.active && acc.home !== find(state.active).home && fresh(acc.id) &&
      !loginChildren[acc.id] && !logoutChildren.has(acc.id) && !resetting.has(acc.id) &&
      cache[acc.id]?.authenticated === true && cache[acc.id]?.quota?.state === 'available' &&
      current.duplicateOf !== acc.id && !cache[acc.id]?.duplicateOf)
    if (!candidate) return { changed: false, reason: 'no_candidate' }
    const from = state.active
    select(candidate.id)
    return { changed: true, from, to: candidate.id, reason: 'switched' }
  }

  function rename(id, nick) {
    const acc = find(id)
    if (!acc || !acc.added) throw new Error('Аккаунт Codex не найден')
    acc.nick = String(nick ?? '').trim().slice(0, 32)
    save()
    onUpdate()
    return snapshot()
  }

  async function probeAccounts(added) {
    if (typeof quotaFn !== 'function') return snapshot()
    await Promise.allSettled(added.map(async acc => {
      try {
        const res = await quotaFn({ repo, env: envFor(acc.id), includeAccountEmail: true })
        const authenticated = Boolean(res?.accountType === 'chatgpt' && !res?.authRequired)
        const quota = res?.rateLimitError ? { state: 'unknown', windows: [] } : codexQuota(res || {})
        cache[acc.id] = {
          authenticated,
          email: res?.email || null,
          planType: res?.planType || null,
          quota,
          resetOffer: resetFn ? resetOffer(res) : null,
          observedAt: Date.now()
        }
      } catch {
        cache[acc.id] = {
          authenticated: false,
          email: null,
          planType: null,
          quota: { state: 'unknown', windows: [] },
          observedAt: Date.now()
        }
      }
    }))
    const owners = new Map()
    for (const acc of state.accounts.filter(row => row.added)) {
      const row = cache[acc.id]
      if (!row) continue
      row.duplicateOf = null
      const email = String(row.email || '').trim().toLowerCase()
      if (!email || !row.authenticated) continue
      if (owners.has(email)) row.duplicateOf = owners.get(email)
      else owners.set(email, acc.id)
    }
    onUpdate()
    return snapshot()
  }
  const probeAll = () => probeAccounts(state.accounts.filter(a => a.added))
  const probeActive = () => probeAccounts(state.accounts.filter(a => a.added && a.id === state.active && !resetting.has(a.id)))

  let lastAutoProbeAt = 0
  async function refreshForAutoSwitch(rejectedAt) {
    const now = Date.now()
    const active = cache[state.active]
    const fresh = state.accounts.filter(account => account.added).every(({ id }) => now - cache[id]?.observedAt < 30000)
    if (fresh && active?.quota?.state === 'exhausted') return
    if (lastAutoProbeAt >= rejectedAt && now - lastAutoProbeAt < 15000) return
    lastAutoProbeAt = now
    await probeAll()
  }

  async function redeemReset(id, creditId) {
    if (!resetFn || !find(id)?.added || !creditId || resetting.has(id) || loginChildren[id]) {
      throw new Error('Сброс сейчас недоступен для этого аккаунта')
    }
    resetting.add(id)
    try {
      const env = envFor(id)
      const data = await quotaFn({ repo, env })
      if (!find(id)?.added || loginChildren[id] || resetOffer(data)?.creditId !== creditId) {
        throw new Error('Сброс больше недоступен для этого аккаунта')
      }
      const idempotencyKey = createHash('sha256').update('ally-codex-reset:' + creditId).digest('hex')
      return await resetFn({ repo, env, creditId, idempotencyKey })
    } finally {
      await probeAll()
      resetting.delete(id)
    }
  }

  // Disconnect is metadata only. A repeated sign-in in the same CODEX_HOME silently reuses the stored
  // account, so switching accounts must clear that profile first.
  function logout(id) {
    const env = envFor(id)
    const [cmd, prefix] = codexCommand(env)
    return new Promise(resolve => {
      let settled = false, timer = null
      const finish = ok => { if (settled) return; settled = true; if (timer) clearTimeout(timer); resolve(ok) }
      const child = spawnFn(cmd, [...prefix, 'logout'], { cwd: repo, env, windowsHide: true, shell: false })
      timer = setTimeout(() => { try { child.kill() } catch {} finish(false) }, 20000)
      child.once('error', () => finish(false))
      child.once('close', code => finish(code === 0))
    })
  }

  function spawnLogin(id, device) {
    const env = envFor(id)
    const [cmd, prefix] = codexCommand(env)
    const args = [...prefix, 'login', ...(device ? ['--device-auth'] : [])]
    const child = spawnFn(cmd, args, { cwd: repo, env, windowsHide: true, shell: false })
    loginChildren[id] = child
    loginState[id] = { running: true, text: 'Открываю вход в ChatGPT…', error: '', link: null }
    onUpdate()
    const absorb = chunk => {
      const s = String(chunk || '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')
      const cur = loginState[id] || { running: true, text: '', error: '', link: null }
      cur.text = (cur.text === 'Открываю вход в ChatGPT…' ? '' : cur.text + '\n') + s.trim()
      cur.text = cur.text.trim().slice(-2000)
      const m = cur.text.match(/https:\/\/(?:[\w-]+\.)*(?:openai\.com|chatgpt\.com)(?:\/[^\s<>"']*)?(?=\s|$)/i)
      if (m) cur.link = m[0]
      loginState[id] = cur
      onUpdate()
    }
    child.stdout?.on('data', absorb)
    child.stderr?.on('data', absorb)
    child.on('error', () => {
      loginState[id] = { running: false, error: 'Не удалось запустить вход в Codex' }
      delete loginChildren[id]
      onUpdate()
    })
    child.on('close', async code => {
      if (loginChildren[id] === child) delete loginChildren[id]
      loginState[id] = {
        running: false,
        error: code === 0 ? '' : (loginState[id]?.error || `Вход завершился с кодом ${code}`)
      }
      await probeAll()
      const duplicateOf = cache[id]?.duplicateOf
      if (!code && duplicateOf) {
        const other = find(duplicateOf)
        loginState[id] = { running: false, text: '', link: null,
          error: `Это тот же аккаунт, что и «${other?.nick || duplicateOf}». Для второго лимита нужен вход в другой аккаунт.` }
      }
      onUpdate()
    })
  }

  function startLogin(id = state.active, device = false, { fresh = false } = {}) {
    const acc = find(id)
    if (!acc || !acc.added) throw new Error('Аккаунт Codex не найден')
    if (resetting.has(id)) throw new Error('Дождись завершения сброса лимитов')
    if (acc.home) { try { mkdirSync(acc.home, { recursive: true }) } catch {} }
    if (loginChildren[id] || logoutChildren.has(id)) return snapshot()
    if (!fresh) { spawnLogin(id, device); return snapshot() }
    logoutChildren.add(id)
    loginState[id] = { running: true, text: 'Выхожу из текущего аккаунта…', error: '', link: null }
    onUpdate()
    void Promise.resolve().then(() => logout(id)).then(ok => {
      logoutChildren.delete(id)
      if (loginChildren[id]) return
      if (!ok) {
        loginState[id] = { running: false, text: '', link: null, error: 'Не удалось выйти из текущего аккаунта Codex' }
        onUpdate(); return
      }
      spawnLogin(id, device)
    }).catch(() => {
      logoutChildren.delete(id)
      loginState[id] = { running: false, text: '', link: null, error: 'Не удалось выйти из текущего аккаунта Codex' }
      onUpdate()
    })
    return snapshot()
  }

  function snapshot() {
    const added = state.accounts.filter(a => a.added)
    return {
      active: state.active,
      multi: added.length > 1,
      accounts: added.map(a => ({
        id: a.id,
        nick: a.nick || '',
        added: true,
        active: a.id === state.active,
        ...(cache[a.id] || { authenticated: null, email: null, planType: null, quota: { state: 'unknown', windows: [] }, observedAt: null }),
        duplicateOf: cache[a.id]?.duplicateOf || null,
        login: loginState[a.id] ? { running: loginState[a.id].running, error: loginState[a.id].error, link: loginState[a.id].link } : null
      }))
    }
  }

  function close() {
    for (const child of Object.values(loginChildren)) { try { child.kill() } catch {} }
  }

  return { hasSecondary, envFor, activeEnv, activeHome, autoSelect, refreshForAutoSwitch, addSecondary, disconnect, select, rename, probeAll, probeActive, redeemReset, startLogin, snapshot, close }
}
