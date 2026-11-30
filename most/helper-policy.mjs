import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const HELPER_ROSTER = Object.freeze([
  { id: 'codex', title: 'Codex 1', enabled: true },
  { id: 'codex-secondary', title: 'Codex 2', enabled: true },
  { id: 'antigravity', title: 'Antigravity', enabled: true },
  { id: 'deepseek', title: 'DeepSeek', enabled: true },
  { id: 'claude', title: 'Claude', enabled: false },
  { id: 'qoder', title: 'Qoder', enabled: false }
])

export function engineDataDirectory() {
  return process.env.DZHINNI_ENGINE_DATA || fileURLToPath(new URL('./.ally-data', import.meta.url))
}

export function helperRoster(storage = engineDataDirectory()) {
  const file = join(storage, 'helper-roster.json')
  function read() {
    try {
      const configured = JSON.parse(readFileSync(file, 'utf8'))
      return Object.fromEntries(HELPER_ROSTER.filter(({ id }) => typeof configured?.[id] === 'boolean')
        .map(({ id }) => [id, configured[id]]))
    } catch (error) {
      if (error.code === 'ENOENT') return {}
      throw error
    }
  }
  function snapshot() {
    const configured = read()
    return HELPER_ROSTER.map(row => ({ ...row, enabled: configured[row.id] ?? row.enabled }))
  }
  function set(id, enabled) {
    if (!HELPER_ROSTER.some(row => row.id === id) || typeof enabled !== 'boolean') throw new Error('Некорректный выбор помощника')
    const configured = { ...read(), [id]: enabled }
    mkdirSync(storage, { recursive: true })
    const temporary = `${file}.${process.pid}.tmp`
    writeFileSync(temporary, JSON.stringify(configured, null, 2), 'utf8')
    renameSync(temporary, file)
    return snapshot()
  }
  return { snapshot, set }
}

export const SONUS_PRIORITY_UNTIL = Date.parse('2026-11-22T00:00:00+10:00')
export function configuredHelperRoster(roster, codexAccounts) {
  return roster.filter(row => row.id !== 'codex-secondary' || codexAccounts.accounts.some(account => account.id === 'secondary'))
}
export function helperSelection({ executor = 'auto', model, now = Date.now(), roster } = {}) {
  const promotional = now < SONUS_PRIORITY_UNTIL
  const allowed = id => !roster || roster.some(row => row.id === id && row.enabled)
  if (executor === 'auto') {
    if (promotional && allowed('qoder')) return { executor: 'qoder', model: model || 'Sonus' }
    const chosen = ['codex', 'codex-secondary'].find(allowed)
    if (!chosen) throw new Error('Для автоматического выбора отметь один из аккаунтов Codex в помощниках')
    return { executor: chosen, model }
  }
  if (!HELPER_ROSTER.some(row => row.id === executor)) throw new Error('Неизвестный помощник: ' + executor)
  if (!allowed(executor)) throw new Error('Помощник выключен в настройках: ' + executor)
  if (executor === 'claude' && model?.startsWith('tokenator:')) throw new Error('Claude в помощниках работает по подписке')
  return { executor, model: model || (executor === 'qoder' ? promotional ? 'Sonus' : 'Efficient' : undefined) }
}
