// Presentation only: these strings never decide routing, quota or replay safety.
const names = { claude: 'Claude', codex: 'Codex', tokenator: 'Агрегатор', antigravity: 'Antigravity', deepseek: 'DeepSeek' }
const nameOf = executor => names[executor] || 'нейросети'

export function resetTime(at) {
  return new Intl.DateTimeFormat('ru-RU', { 
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(at)
}

export function quotaNotice(rows) {
  const lines = rows.map(({ executor, until, windows }) => executor === 'codex'
    ? `Codex\n${codexResetTimes(windows)}`
    : `${nameOf(executor)} — ${Number.isFinite(until)
      ? 'лимит обновится ' + resetTime(until) : 'время обновления лимита пока неизвестно'}.`)
  return 'Лимиты исчерпаны.\n\n' + lines.join('\n') +
    '\n\nМожешь писать дальше: сообщения остаются в очереди на компьютере. После обновления лимита прочитаю накопленное и продолжу.'
}

function codexResetTimes(windows = []) {
  return [['primary', 'Пятичасовой лимит'], ['secondary', 'Недельный лимит']]
    .map(([id, name]) => {
      const at = windows.find(window => window.id === id)?.resetAt
      return `${name} — ${Number.isFinite(at) ? 'сброс ' + resetTime(at) : 'время сброса пока неизвестно'}.`
    }).join('\n')
}

export const isCodexQuotaMessage = message => /you[’']ve hit your usage limit/i.test(message)

export function interruptedNotice({ executor, message = '', failure, sameSession = false, quotaWindows, handoff = false, snapshotSaved = false }) {
  if (executor === 'antigravity' && ['quota_exhausted', 'rate_limited'].includes(failure?.kind)) {
    const cause = failure.kind === 'quota_exhausted' ? 'Исчерпана личная квота Antigravity.' : 'Antigravity ограничил скорость запросов (429).'
    const reset = Number.isFinite(failure.resetAt) ? ` По данным Google, сброс ${resetTime(failure.resetAt)}.` : ''
    const saved = snapshotSaved ? ' Сохранила точку продолжения.' : ''
    const next = handoff ? 'Поручение осталось в очереди и продолжится, когда будет доступен исполнитель.'
      : 'Сначала сверю результат прерванной попытки. Автоматического повтора не будет.'
    return `${cause}${reset} Ход остановлен.${saved}\n\n${next}`
  }
  // Codex can send an English quota error before the metadata refresh catches up.
  // Translate its presentation without promoting this text into a quota observation.
  if (failure?.kind === 'quota_exhausted' || executor === 'codex' && isCodexQuotaMessage(message)) {
    return `Лимит ${nameOf(executor)} исчерпан.\n\n` +
      (executor === 'codex' ? codexResetTimes(quotaWindows)
        : Number.isFinite(failure?.resetAt) ? 'Обновится ' + resetTime(failure.resetAt) + '.'
        : 'Время обновления уточняется.') +
      '\n\nХод остановлен. Перед продолжением сверю, что успела выполнить, чтобы не повторить сделанное.'
  }
  if (failure?.kind === 'rate_limited') {
    return `${nameOf(executor)} временно ограничил скорость запросов (429).\n\n` +
      'Короткая пауза на стороне провайдера; перед продолжением сверю, что успела выполнить.'
  }
  const reason = /не ответил вовремя|без единого события/i.test(message)
    ? 'Слишком долго не было ответа от нейросети.'
    : 'Не удалось подтвердить завершение работы.'
  return `Ход прервался.\n\n${reason}\n\n` +
    'Напиши «продолжай» — сначала сверю результат, затем продолжу' + (sameSession ? ' в той же беседе.' : '.')
}
