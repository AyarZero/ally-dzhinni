import { stripChatDirectives } from './chat-citations.mjs'

// Чтение .istoriya.jsonl: строка JSON на реплику; битая строка пропускается, а не обнуляет чат.
export function readHistory(raw, limit = 300) {
  const out = []
  for (const line of String(raw || '').split('\n')) {
    if (!line.trim()) continue
    try {
      const m = JSON.parse(line)
      if (!m || typeof m !== 'object' || Array.isArray(m)) continue
      if (m.who === 'ya' || m.who === 'dzhinni') {
        const visible = stripChatDirectives(m.text)
        if (visible === '' && visible !== m.text && !m.files?.length) continue
        m.text = visible
      }
      out.push(m)
    } catch {}
  }
  return out.slice(-limit)
}
