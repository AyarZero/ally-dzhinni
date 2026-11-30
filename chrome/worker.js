let attachment = null
const profilePermission = { origins: ['http://*/*', 'https://*/*'] }
const profileStorage = 'allyProfile'

async function post(port, body) {
  const response = await fetch(`http://127.0.0.1:${port}/api/chrome/extension`, {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(3500)
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'AllY отклонила подключение.')
  return data
}

function originOf(url) {
  try { return new URL(url).origin } catch { return null }
}

async function detach(value, notify = true) {
  if (!value || attachment !== value) return
  attachment = null
  if (value.profile) {
    await chrome.storage.local.remove(profileStorage)
    await chrome.permissions.remove(profilePermission)
  }
  if (notify) await post(value.port, { action: 'disconnect', key: value.key }).catch(() => {})
}

function usePage(origin, { action, selector, text }) {
  if (location.origin !== origin) return { closed: true, error: 'Вкладка перешла на другой сайт.' }
  const visible = node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && node.getClientRects().length > 0
  if (action === 'read') {
    const elements = [...document.querySelectorAll('a[href], button, input, textarea, select, [role="button"]')]
      .filter(node => visible(node) && node.type !== 'password').slice(0, 100)
      .map(node => ({ tag: node.localName, id: node.id, name: node.getAttribute('name'), type: node.getAttribute('type'),
        label: (node.getAttribute('aria-label') || node.labels?.[0]?.innerText || node.innerText || node.placeholder || '').trim().slice(0, 180) }))
    return { origin, title: document.title.slice(0, 300), text: (document.body?.innerText || '').trim().slice(0, 18000), elements }
  }
  let matches
  try { matches = [...document.querySelectorAll(selector)].filter(visible) }
  catch { return { error: 'Неверный CSS-селектор.' } }
  if (matches.length !== 1) return { error: 'Селектор должен найти ровно один видимый элемент.' }
  const [node] = matches
  if (node.matches(':disabled, [aria-disabled="true"], input:is([type="password"], [type="file"], [type="hidden"])')) {
    return { error: 'Этот элемент требует ручного действия.' }
  }
  if (action === 'click') {
    node.click()
    return { clicked: true }
  }
  if (action !== 'type' || !node.matches('textarea, input:is([type="text"], [type="search"], [type="email"], [type="url"], [type="tel"]), input:not([type])') || node.readOnly) {
    return { error: 'Ввод доступен только в обычное редактируемое текстовое поле.' }
  }
  const prototype = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  node.focus()
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, text)
  node.dispatchEvent(new Event('input', { bubbles: true }))
  node.dispatchEvent(new Event('change', { bubbles: true }))
  return { typed: true }
}

function tabOrigin(tab, port) {
  const origin = originOf(tab?.url)
  if (!/^https?:\/\//.test(origin || '') || tab.incognito ||
      [`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(origin)) return null
  return origin
}

async function execute(value, command) {
  const { port } = value
  if (value.profile && !await chrome.permissions.contains(profilePermission)) {
    return { closed: true, error: 'Разрешение Chrome отозвано.' }
  }
  if (value.profile && command.action === 'tabs') {
    const tabs = await chrome.tabs.query({})
    return { tabs: tabs.flatMap(tab => {
      const origin = tabOrigin(tab, port)
      return origin && Number.isInteger(tab.id)
        ? [{ tabId: tab.id, origin, title: (tab.title || '').slice(0, 300), active: tab.active }] : []
    }) }
  }
  const tabId = value.profile ? command.tabId : value.tabId
  const origin = value.profile ? command.origin : value.origin
  if (!origin || tabOrigin(await chrome.tabs.get(tabId), port) !== origin) {
    return { error: 'Вкладка сменила сайт или закрылась. Запроси актуальный список.' }
  }
  if (attachment !== value) return { error: 'Доступ к Chrome завершён.' }
  const [execution] = await chrome.scripting.executeScript({ target: { tabId }, func: usePage, args: [origin, command] })
  const answer = execution?.result || { error: 'Chrome не подтвердил выполнение команды.' }
  if (value.profile) delete answer.closed
  return answer
}

async function poll(value) {
  if (attachment !== value) return
  try {
    if (value.profile) {
      if (!await chrome.permissions.contains(profilePermission)) return await detach(value)
    } else if (originOf((await chrome.tabs.get(value.tabId)).url) !== value.origin) return await detach(value)
    const { disconnected, command, id } = await post(value.port, { action: 'poll', key: value.key })
    if (attachment !== value) return
    if (disconnected) return await detach(value, false)
    value.connected = true
    if (command) {
      let answer
      try {
        answer = await execute(value, command)
      } catch { answer = { error: 'Доступ к вкладке прерван. Проверь состояние страницы.' } }
      await post(value.port, { action: 'complete', key: value.key, id, result: answer })
      if (answer.closed) return await detach(value)
    }
    if (attachment === value) setTimeout(() => poll(value), 850)
  } catch {
    if (value.profile && attachment === value) {
      value.connected = false
      setTimeout(() => poll(value), 3000)
    } else await detach(value)
  }
}

async function handle(message) {
  if (message.action === 'status') return { origin: attachment?.origin, tabId: attachment?.tabId,
    profile: attachment?.profile, connected: attachment?.connected }
  if (message.action === 'disconnect') { await detach(attachment); return {} }
  if (message.action !== 'connect') return { error: 'Неизвестное действие.' }
  const { port, tabId, code } = message
  const profile = message.scope === 'profile'
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return { error: 'Проверьте порт AllY.' }
  let origin = null
  if (profile) {
    if (!await chrome.permissions.contains(profilePermission)) return { error: 'Разрешите доступ к сайтам в Chrome.' }
  } else {
    const tab = await chrome.tabs.get(tabId)
    origin = tabOrigin(tab, port)
    if (!tab.active || !origin) return { error: 'Откройте нужную вкладку сайта.' }
  }
  const { key } = await post(port, { action: 'connect', code, origin, scope: profile ? 'profile' : 'tab' })
  const previous = attachment
  attachment = { key, origin, tabId, port, profile, connected: true }
  if (profile) await chrome.storage.local.set({ [profileStorage]: { key, port } })
  else if (previous?.profile) {
    await chrome.storage.local.remove(profileStorage)
    await chrome.permissions.remove(profilePermission)
  }
  if (previous && previous.port !== port) void post(previous.port, { action: 'disconnect', key: previous.key }).catch(() => {})
  void poll(attachment)
  return {}
}

const restored = chrome.storage.local.get(profileStorage).then(saved => {
  const profile = saved[profileStorage]
  if (!profile?.key || !profile?.port) return
  attachment = { ...profile, profile: true, connected: false }
  void poll(attachment)
})
chrome.runtime.onStartup.addListener(() => {})

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL('panel.html')) return false
  restored.then(() => handle(message)).then(reply, error => reply({ error: error instanceof TypeError ? 'Откройте AllY и проверьте порт.' : error.message }))
  return true
})
chrome.tabs.onRemoved.addListener(tabId => { if (attachment && !attachment.profile && attachment.tabId === tabId) void detach(attachment) })
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (attachment && !attachment.profile && attachment.tabId === tabId && change.url && originOf(change.url) !== attachment.origin) void detach(attachment)
})
