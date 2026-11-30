import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const kinds = ['turn', 'chronicle', 'helper']
const views = new Map()
const token = value => Number.isSafeInteger(value) && value >= 0 ? value : null
const dayOf = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-')
const pathFor = (storage, now) => join(storage, 'token-spend-' + dayOf(new Date(now)) + '.jsonl')

export function spendOf(usage = {}) {
  const result = {
    input: token(usage.input_tokens ?? usage.input),
    output: token(usage.output_tokens ?? usage.output),
    cached: token(usage.cached_input_tokens ?? usage.cache_read_input_tokens ?? usage.cache_read_tokens ?? usage.cache?.read),
  };
  return Object.values(result).some(value => value > 0) ? result : null
}

export function usageEvent(event) {
  const raw = event?.event
  if (event?.type === 'turn.completed') return spendOf(event.usage)
  if (raw?.type === 'result') return spendOf(raw.usage)
  return null
}

export function codexQuotaSample(readStatus) {
  let account
  try { account = readStatus()?.codexAccounts?.accounts?.find(row => row.active) } catch { return null }
  if (!account?.id) return null
  const observedAt = token(account.observedAt)
  const windows = (account.quota?.windows || []).filter(row => row.id && token(row.resetAt) != null &&
    Number.isFinite(row.usedPercent) && row.usedPercent >= 0)
    .map(({ id, resetAt, usedPercent }) => ({ id, resetAt, usedPercent }))
  return { account: account.id, observedAt, windows }
}

export function comparableQuota(before, after, started) {
  if (!before || !after || before.account !== after.account || before.observedAt == null ||
      after.observedAt == null || before.observedAt > started || started - before.observedAt > 300000 ||
      after.observedAt <= started) return null
  const windows = before.windows.flatMap(first => {
    const last = after.windows.find(row => row.id === first.id && row.resetAt === first.resetAt)
    return !last || first.resetAt <= after.observedAt || last.usedPercent < first.usedPercent
      ? [] : [{ id: first.id, resetAt: first.resetAt, before: first.usedPercent, after: last.usedPercent }]
  })
  return windows.length ? { beforeAt: before.observedAt, afterAt: after.observedAt, windows } : null
}

export function recordSpend(storage, { kind, usage, serviceChars = null, comparison = null, now = Date.now() }) {
  if (!storage || !kinds.includes(kind)) return
  try {
    mkdirSync(storage, { recursive: true })
    appendFileSync(pathFor(storage, now),
      JSON.stringify({ kind, at: now, usage: usage ? {
        input: token(usage.input), output: token(usage.output), cached: token(usage.cached)
      } : null, serviceChars: token(serviceChars), ...(comparison && { comparison }) }) + '\n', 'utf8')
  } catch {}
}

export function tokenSpend(storage, now = Date.now()) {
  if (!storage) return null
  const path = pathFor(storage, now)
  try {
    const info = statSync(path)
    if (info.size > 2048 * 1024) return null
    const version = info.mtimeMs + ':' + info.size
    const previous = views.get(storage)
    if (previous?.path === path && previous.version === version) return previous.value
    const rows = Object.fromEntries(kinds.map(kind => [kind, { calls: 0, measured: 0, input: null, output: null, cached: null }]))
    let lastTurn = null
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      let entry
      try { entry = JSON.parse(line) } catch { continue }
      if (!kinds.includes(entry?.kind)) continue
      const row = rows[entry.kind]
      row.calls++
      if (entry.usage) {
        row.measured++
        for (const key of ['input', 'output', 'cached']) {
          const number = token(entry.usage[key])
          if (number != null) row[key] = (row[key] ?? 0) + number
        }
      }
      if (entry.kind === 'turn') lastTurn = { ...(entry.usage || {}), serviceChars: entry.serviceChars,
        serviceBeforeChars: token(entry.comparison?.beforeChars), at: entry.at }
    }
    const value = { lastTurn, chronicle: rows.chronicle, helpers: rows.helper }
    if (views.size >= 16 && !views.has(storage)) views.delete(views.keys().next().value)
    views.set(storage, { path, version, value })
    return value
  } catch { return null }
}
