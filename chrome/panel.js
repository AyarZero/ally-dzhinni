const form = document.querySelector('form')
const status = document.getElementById('status')
const disconnect = document.getElementById('disconnect')
const profilePermission = { origins: ['http://*/*', 'https://*/*'] }
let currentTab

async function show() {
  const { origin, tabId, profile, connected } = await chrome.runtime.sendMessage({ action: 'status' })
  disconnect.hidden = !origin && !profile
  form.hidden = Boolean(profile)
  form.querySelector('[value="tab"]').hidden = Boolean(origin && tabId === currentTab?.id) || !/^https?:\/\//.test(currentTab?.url || '')
  status.textContent = profile ? (connected ? 'Подключены все сайты этого профиля' : 'Профиль сохранён. Жду связи с AllY.') :
    origin ? `Подключена вкладка ${origin}` : 'Получите одноразовый код в AllY.'
}

chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => { currentTab = tab; return show() })
  .catch(() => { status.textContent = 'Не удалось определить текущую вкладку.' })
form.addEventListener('submit', async event => {
  event.preventDefault()
  const scope = event.submitter?.value || 'profile'
  const buttons = form.querySelectorAll('button')
  for (const button of buttons) button.disabled = true
  try {
    if (scope === 'profile' && !await chrome.permissions.request(profilePermission)) {
      status.textContent = 'Chrome не получил разрешение. Можно выбрать одну вкладку.'
      return
    }
    const { error } = await chrome.runtime.sendMessage({ action: 'connect', scope, tabId: currentTab?.id,
      code: document.getElementById('code').value.trim(), port: Number(document.getElementById('port').value) })
    if (error) {
      if (scope === 'profile') await chrome.permissions.remove(profilePermission)
      status.textContent = error
      return
    }
    await show()
  } catch { status.textContent = 'Не удалось подключиться к AllY.' }
  finally { for (const button of buttons) button.disabled = false }
})
disconnect.onclick = async () => {
  try { await chrome.runtime.sendMessage({ action: 'disconnect' }); await show() }
  catch { status.textContent = 'Не удалось отключить Chrome. Повторите или отзовите разрешение в настройках расширения.' }
}
