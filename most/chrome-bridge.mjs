import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const chromeToolKey = randomUUID()
const detached = () => ({ origin: null })
const error = message => Object.assign(new Error(message), { status: 400 })

const fingerprint = key => typeof key === 'string' && key.length === 36
  ? createHash('sha256').update(key).digest('hex') : null
const webOrigin = value => {
  const url = typeof value === 'string' && URL.parse(value)
  return url && ['https:', 'http:'].includes(url.protocol) && url.origin === value
}

export function createChromeBridge({ storage, now = Date.now, heartbeatMs = 7000, commandMs = 5500 } = {}) {
  let invitation = null, tab = null, work = null
  const profileFile = storage && join(storage, 'chrome-profile.key')
  let profileKey = null
  if (profileFile) {
    try {
      const stored = readFileSync(profileFile, 'utf8')
      if (/^[a-f0-9]{64}$/.test(stored)) profileKey = stored
    } catch (failure) { if (failure.code !== 'ENOENT') throw failure }
  }
  function saveProfile(key) {
    const value = fingerprint(key)
    if (profileFile) {
      if (value) {
        writeFileSync(profileFile + '.tmp', value, { mode: 0o600 })
        renameSync(profileFile + '.tmp', profileFile)
      } else rmSync(profileFile, { force: true })
    }
    profileKey = value
  }
  function clear() {
    tab = null
    if (work) finish({ error: work.sent ? 'Связь прервалась после отправки. Проверь результат во вкладке перед повтором.' : 'Доступ к вкладке завершён.' })
  }
  function current() {
    if (tab && now() - tab.seen > heartbeatMs) clear()
    return tab
  }
  function finish(result) {
    const pending = work
    work = null
    clearTimeout(pending.timer)
    pending.resolve(result)
  }
  function owner(action) {
    if (action === 'disconnect') { saveProfile(null); invitation = null; clear() }
    if (action === 'invite') {
      invitation = { code: randomUUID(), until: now() + 120_000 }
      return { ...status(), code: invitation.code }
    }
    return { ...status(), ...(invitation && now() <= invitation.until && { awaitingCode: true }) }
  }
  function status() {
    const live = current()
    return profileKey ? { origin: null, profile: true, connected: Boolean(live?.profile) } :
      live ? { origin: live.origin } : detached()
  }
  function extension(data) {
    if (data.action === 'connect') {
      if (!invitation || data.code !== invitation.code || now() > invitation.until) throw error('Получите новый код подключения в AllY.')
      const profile = data.scope === 'profile'
      if (!profile && !webOrigin(data.origin)) throw error('Откройте обычную вкладку сайта.')
      const key = randomUUID()
      saveProfile(profile ? key : null)
      invitation = null
      clear()
      tab = { origin: profile ? null : data.origin, profile, key, seen: now() }
      return { key }
    }
    const live = current()
    const validProfile = Boolean(profileKey && fingerprint(data.key) === profileKey)
    if (data.action === 'disconnect' && (validProfile || (live && data.key === live.key))) {
      saveProfile(null); clear(); return { disconnected: true }
    }
    if (!live && validProfile && data.action === 'poll') tab = { profile: true, key: data.key, origin: null, seen: now() }
    if (!tab || data.key !== tab.key) return { disconnected: true }
    tab.seen = now()
    if (data.action === 'complete' && work?.sent && data.id === work.id) {
      const result = data.result
      finish(result && typeof result === 'object' ? result : { error: 'Chrome не подтвердил результат.' })
    }
    if (data.action !== 'poll' || !work || work.sent) return {}
    work.sent = true
    return { command: work.command, id: work.id }
  }
  async function tool(command) {
    if (command.action === 'status') return status()
    if (!current()) return { error: 'Открой нужную вкладку Chrome и подключи её через расширение AllY.' }
    if (work) return { error: 'Дождись результата предыдущей команды во вкладке.' }
    const { action, selector, text, tabId, origin } = command
    const mutation = ['click', 'type'].includes(action)
    if (!['tabs', 'read', 'click', 'type'].includes(action)) return { error: 'Неизвестное действие Chrome.' }
    if (action === 'tabs' && !tab.profile) return { error: 'Список вкладок доступен при подключении профиля Chrome.' }
    if (mutation && (typeof selector !== 'string' || !selector || selector.length > 500)) {
      return { error: 'Укажи CSS-селектор видимого элемента.' }
    }
    if (tab.profile && action !== 'tabs' && (!Number.isSafeInteger(tabId) || tabId < 0 || !webOrigin(origin))) {
      return { error: 'Вызови tabs и передай идентификатор и адрес нужной вкладки.' }
    }
    if (action === 'type' && (typeof text !== 'string' || text.length > 4000)) return { error: 'Для ввода нужен текст до 4000 символов.' }
    return new Promise(resolve => {
      const timer = setTimeout(() => finish({ error: work.sent
        ? 'Chrome не подтвердил команду. Проверь результат во вкладке перед повтором.' : 'Вкладка не получила команду.' }), commandMs)
      work = { id: randomUUID(), command: { action, selector, text, ...(tab.profile && { tabId, origin }) }, timer, resolve, sent: false }
    })
  }
  return { owner, extension, tool }
}
