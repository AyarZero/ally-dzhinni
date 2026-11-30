import { readFile, writeFile, rename } from 'node:fs/promises'

export function applyReceivedTime(list, messageId, receivedAt, { onlyIfOutOfOrder = false } = {}) {
  if (!Array.isArray(list) || !messageId || !Number.isFinite(receivedAt) || receivedAt <= 0) {
    return { changed: false, list, message: null }
  }
  const idx = list.findIndex(m => m?.messageId === messageId)
  if (idx < 0) return { changed: false, list, message: null }
  const current = list[idx]
  if (onlyIfOutOfOrder) {
    const hasLaterAfter = list.slice(idx + 1).some(row => (row?.at || 0) >= (current?.at || 0))
    if (!hasLaterAfter) return { changed: false, list, message: current }
  } else {
    const ordered = list.slice(idx + 1).every(row => (row?.at || 0) >= receivedAt)
    if (current.at === receivedAt && current.receivedAt === receivedAt && ordered) {
      return { changed: false, list, message: current }
    }
  }
  const updated = onlyIfOutOfOrder
    ? { ...current, at: receivedAt }
    : { ...current, at: receivedAt, receivedAt }
  const next = list.filter((_, i) => i !== idx)
  let insertAt = next.length
  for (let i = next.length - 1; i >= 0; i--) {
    if ((next[i]?.at || 0) <= receivedAt) { insertAt = i + 1; break }
    if (i === 0) insertAt = 0
  }
  next.splice(insertAt, 0, updated)
  return { changed: true, list: next, message: updated }
}

export async function rewriteHistoryTimestamps(filePath, updates) {
  if (!updates?.length) return false
  let raw
  try { raw = await readFile(filePath, 'utf8') } catch (error) { if (error.code === 'ENOENT') return false; throw error }
  const lines = raw.split('\n').filter(Boolean)
  if (!lines.length) return false
  let dirty = false
  for (const update of updates) {
    const messageId = update?.messageId, receivedAt = update?.receivedAt
    if (!messageId || !Number.isFinite(receivedAt) || receivedAt <= 0) continue
    let idx = -1, parsed = null
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes(messageId)) continue
      try {
        const row = JSON.parse(lines[i])
        if (row?.messageId === messageId) { idx = i; parsed = row; break }
      } catch {}
    }
    if (idx < 0 || !parsed) continue
    let outOfOrder = false
    for (let i = idx + 1; i < lines.length; i++) {
      try {
        const row = JSON.parse(lines[i])
        if ((row?.at || 0) < receivedAt) { outOfOrder = true; break }
      } catch {}
    }
    if (parsed.at === receivedAt && parsed.receivedAt === receivedAt && !outOfOrder) continue
    const updatedLine = JSON.stringify({ ...parsed, at: receivedAt, receivedAt })
    lines.splice(idx, 1)
    let insertAt = idx
    for (let i = idx; i < lines.length; i++) {
      try {
        const row = JSON.parse(lines[i])
        if ((row?.at || 0) <= receivedAt) insertAt = i + 1
      } catch {}
    }
    lines.splice(insertAt, 0, updatedLine)
    dirty = true
  }
  if (!dirty) return false
  await writeFile(filePath + '.tmp', lines.join('\n') + '\n', { encoding: 'utf8', flush: true })
  await rename(filePath + '.tmp', filePath)
  return true
}

export function syncHistoryWithReceipts(list, deliveryFn) {
  if (!Array.isArray(list) || typeof deliveryFn !== 'function') return { list, updates: [] }
  const updates = []
  for (const m of list) {
    if (m?.who !== 'ty' || !m.messageId) continue
    const delivery = deliveryFn(m.messageId)
    if (delivery?.receivedAt > 0 && (m.at !== delivery.receivedAt || m.receivedAt !== delivery.receivedAt)) {
      updates.push({ messageId: m.messageId, receivedAt: delivery.receivedAt })
    }
  }
  if (!updates.length) return { list, updates: [] }
  updates.sort((a, b) => a.receivedAt - b.receivedAt)
  let next = list
  for (const update of updates) {
    next = applyReceivedTime(next, update.messageId, update.receivedAt).list
  }
  return { list: next, updates }
}
