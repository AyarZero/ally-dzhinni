// User-facing native messages go to the shared chat as they arrive, in stream order.
// Tool output and reasoning never enter this channel. The runner still owns task completion.
// Language guard: a message without a single Russian letter is held
// if intermediate and marked if it is the answer, so the rule does not depend on attention.
import { splitOcenka } from './ocenki.mjs'
import { stripChatDirectives } from './chat-citations.mjs'
import { bezMd, apkKartochkami, bezFileSsylok } from './skachat.mjs'
const RUSSIAN = /[А-Яа-яЁё]/
export const NO_RUSSIAN_MARK = '⚠ Сторож моста: в этой реплике нет ни одной русской буквы — исполнитель нарушил правило «писать владельцу по-русски».'
export const hasRussian = text => RUSSIAN.test(text)

// The lead's hidden <ocenka> block never reaches the chat: it goes to onOcenka.
// An intermediate message that opens with the address «пользователь» is an answer. The second such message in one turn is
// the same answer rewritten before the next tool (twelve bubbles «пользователь, вижу проблему…» to one
// question, ). It is held, not shown; if the turn ends on it, finish delivers it.
export const isAddressed = text => /^\s*[*_]*владелец(?![А-Яа-яЁё])/i.test(text) // \b в JS не видит кириллицу
// Claude ended the turn with «You've hit your limit · resets 2:40pm», the language guard held it,
// and пользователь waited four hours without a word. The limit line is the CLI's, not the lead's: it is translated, never held.
// эта строка и limitNotice очереди сказали одно и то же
// через секунду. Очередь молчит, если лимит только что объявлен здесь.
let limitSaidAt = 0
export const limitJustSaid = (now = Date.now(), windowMs = 30 * 60 * 1000) => now - limitSaidAt < windowMs
export function limitPoRusski(text) {
  if (!/hit your .*limit|usage limit|limit reached/i.test(text) || hasRussian(text)) return null
  limitSaidAt = Date.now()
  const m = /resets\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap]m)?/i.exec(text)
  let until = ''
  if (m) {
    let h = +m[1] % 12
    if (/pm/i.test(m[3] || '')) h += 12
    if (!m[3] && +m[1] >= 12) h = +m[1]
    until = ` Обновится в ${String(h).padStart(2, '0')}:${m[2] || '00'}.`
  }
  const which = /week/i.test(text) ? 'Недельный лимит Claude кончился.' : /session|5-hour|five/i.test(text) ? 'Лимит Claude на 5 часов кончился.' : 'Лимит Claude кончился.'
  return which + until + ' Твои сообщения ждут на компьютере, ничего не потеряно. Пиши дальше: после сброса я прочитаю всё накопленное и продолжу работу.'
}
export function localReplies({ say, onHold = () => {}, onOcenka = () => {}, fileExists = () => false, releaseOrigin = '' }) {
  const seen = new Set(), messages = [], subturnFinals = []
  let addressedShown = false, subturnStart = 0
  let delivery = Promise.resolve()
  let deliveryError = null
  async function flush() {
    await delivery
    if (deliveryError) throw deliveryError
  }
  const norm = s => String(s || '').replace(/\r\n/g, '\n')
  const matchOrdered = (normText, items) => {
    const clean = items.map(s => norm(s).trim()).filter(Boolean)
    if (!clean.length || !normText) return null
    let pos = 0
    for (let i = 0; i < clean.length; i++) {
      const item = clean[i]
      if (i > 0) {
        while (pos < normText.length && /\s/.test(normText[pos])) pos++
      }
      if (!normText.startsWith(item, pos)) return null
      pos += item.length
    }
    let end = pos
    while (end < normText.length && /\s/.test(normText[end])) end++
    if (end === normText.length) return { consolidated: true, remainder: '' }
    if (!normText.slice(pos, end).includes('\n')) return null
    return { consolidated: false, remainder: normText.slice(end).trim() }
  }
  const matchMessages = (text, list) => {
    const normText = norm(text).trim()
    if (!normText || !list.length) return null
    const shown = list.filter(m => !m.held)
    const variants = []
    for (const group of [list, shown]) {
      if (!group.length) continue
      variants.push(group.map(m => m.text))
      const raws = group.map(m => norm(m.raw).trim())
      if (raws.some((r, i) => r !== norm(group[i].text).trim())) variants.push(raws)
    }
    for (const items of variants) {
      const hit = matchOrdered(normText, items)
      if (hit) return hit
    }
    for (const items of variants) {
      const clean = items.map(s => norm(s).trim()).filter(Boolean)
      for (let start = 1; start < clean.length; start++) {
        if (normText.startsWith(clean[start])) {
          const hit = matchOrdered(normText, clean.slice(start))
          if (hit?.consolidated) return hit
        }
      }
    }
    return null
  }
  const consolidatedOf = (text, list) => matchMessages(text, list)?.consolidated === true
  const stripJoinedPrefix = (text, list) => {
    const hit = matchMessages(text, list)
    return hit && hit.remainder ? hit.remainder : text
  }
  function send(message) {
    message.held = false
    const text = bezFileSsylok(apkKartochkami(bezMd(message.text, fileExists), fileExists, releaseOrigin))
    const shown = hasRussian(text) ? text : NO_RUSSIAN_MARK + '\n\n' + text
    // Keep saving new replies even when an earlier reply is awaiting recovery.
    delivery = delivery.then(() => say(shown)).catch(error => { deliveryError ??= error })
    return shown
  }
  const cut = value => {
    const { text, ocenki } = splitOcenka(value)
    for (const ocenka of ocenki) { try { onOcenka(ocenka) } catch {} }
    return stripChatDirectives(text)
  }
  function publish(value, key, phase) {
    value = cut(value)
    if (typeof value === 'string') value = limitPoRusski(value) ?? value
    const text = typeof value === 'string' ? value.trim() : ''
    if (!text || seen.has(key || text)) return ''
    seen.add(key || text)
    const message = { text, phase, raw: value, held: false }
    messages.push(message)
    if (phase === 'commentary' && !hasRussian(text)) {
      message.held = true
      try { onHold(text) } catch {}
      return ''
    }
    if (phase === 'commentary' && isAddressed(text)) {
      if (addressedShown) { message.held = true; message.addressedHeld = true; return '' }
      addressedShown = true
    }
    return send(message)
  }
  function lastAddressedToSend() {
    const index = messages.findLastIndex(message => message.addressedHeld)
    if (index < 0 || !messages[index].held || messages.slice(index + 1).some(message =>
      message.phase && message.phase !== 'commentary' && !message.held)) return null
    return messages[index]
  }
  function flushSubturn(value) {
    const cleaned = cut(value)
    const normalized = typeof cleaned === 'string' ? (limitPoRusski(cleaned) ?? cleaned) : ''
    const text = typeof normalized === 'string' ? normalized.trim() : ''
    const subMessages = messages.slice(subturnStart)
    let delivered = ''
    if (text) {
      const existing = messages.findLast(message => message.text === text)
      const consolidated = !existing && (consolidatedOf(text, subMessages) || consolidatedOf(text, messages))
      if (existing) {
        if (existing.held) delivered = send(existing)
      } else if (!consolidated) {
        const afterSub = stripJoinedPrefix(text, subMessages)
        const remainder = afterSub !== text ? afterSub : stripJoinedPrefix(text, messages)
        delivered = publish(remainder, null, 'final')
      }
      if (!delivered && messages.at(-1)?.held) delivered = send(messages.at(-1))
    } else if (messages.at(-1)?.held) {
      delivered = send(messages.at(-1))
    }
    if (!delivered) {
      const lastAddressed = lastAddressedToSend()
      if (lastAddressed) delivered = send(lastAddressed)
    }
    if (text) subturnFinals.push(text)
    addressedShown = false
    for (const message of messages) if (message.addressedHeld) message.addressedHeld = false
    subturnStart = messages.length
    return delivered
  }
  function finish(value) {
    // The final result repeats the streamed text: its block is the same rating, so it is not counted twice.
    value = stripChatDirectives(splitOcenka(value).text)
    if (typeof value === 'string') value = limitPoRusski(value) ?? value
    const text = typeof value === 'string' ? value.trim() : ''
    const finalList = messages.filter(message => message.phase !== 'commentary')
    const joinedSubturns = subturnFinals.join('\n\n')
    const alreadySubturns = subturnFinals.length > 0 && text && (text === joinedSubturns || subturnFinals.includes(text))
    // CLI results may echo the final message or concatenate every message (no phase field, \n or \n\n).
    // Neither should create a second bubble containing the whole conversation with ourselves.
    if (text && !alreadySubturns && !messages.some(message => message.text === text) && !consolidatedOf(text, messages) && !consolidatedOf(text, finalList)) {
      const remainder = stripJoinedPrefix(text, messages)
      publish(remainder, null, 'final')
    } else if (messages.at(-1)?.held) {
      // The turn ended on a held message: that is the answer. Deliver it, marked, not lose it.
      send(messages.at(-1))
    }
    // держанное «пользователь, …» терялось, если итог хода совпал с более поздней репликой. Выпускаем
    // последнее держанное обращение (свежая переписка ответа), если его нет в итоге. Ранние переписки им же заменены,
    // их не выпускаем — иначе вернутся «три ответа» ; английские реплики держит сторож языка — тоже не выпускаем.
    const lastAddressed = lastAddressedToSend()
    if (lastAddressed?.held && !(text && text.includes(lastAddressed.text))) send(lastAddressed)
    return flush()
  }
  function event(value, executor) {
    if (value.type === 'local.subturn_done') return flushSubturn(value.text || '')
    if (value.type === 'antigravity.steered') { addressedShown = false; return '' }
    if (executor === 'codex' && value.type === 'item.completed' && value.item?.type === 'agent_message') {
      return publish(value.item.text, value.item.id, value.item.phase)
    }
    // DeepSeek Harness: каждое committed-сообщение шага приходит как text (dsh-turn.mjs).
    if (['deepseek','antigravity'].includes(executor) && value.type === 'item.completed' && value.item?.type === 'agent_message') {
      return publish(value.item.text, value.item.id, value.item.phase)
    }
    const stream = executor === 'claude'
    if (stream && value.type === executor + '.progress' && value.event?.type === 'result') {
      return flushSubturn(value.event.result || '')
    }
    if (stream && value.type === executor + '.progress' && value.event?.type === 'assistant') {
      const raw = value.event, content = raw.message?.content
      // A helper's own messages are its report to the lead, not words to пользователь.
      if (raw.parent_tool_use_id) return ''
      const text = Array.isArray(content) ? content.filter(block => block.type === 'text').map(block => block.text || '').join('\n') : ''
      // Claude streams one message id per content block; the uuid keeps each block distinct.
      return publish(text, (executor === 'claude' ? raw.uuid : null) || raw.message?.id || raw.uuid, 'commentary')
    }
    // Claude also emits a normalized final item on process close. Its result can be an echo.
    if (stream && value.type === 'item.completed' && value.item?.type === 'agent_message') {
      const before = messages.length
      void finish(value.item.text).catch(() => {})
      return messages.length > before ? messages.at(-1).text : ''
    }
    return ''
  }
  return { event, finish, flush }
}
