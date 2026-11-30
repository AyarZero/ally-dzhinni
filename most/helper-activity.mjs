import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { redactAndTruncate } from './helper-contract.mjs'

const names = new Map([
  ['codex', 'Codex'], ['codex-secondary', 'Codex 2'], ['claude', 'Claude'],
  ['antigravity', 'Antigravity'], ['deepseek', 'DeepSeek'], ['qoder', 'Qoder'], ['tokenator', 'Агрегатор'],
])
const statuses = new Set(['started', 'returned', 'contract_failed', 'failed'])

function activityFile(storage, attempt) {
  if (!storage || typeof attempt !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(attempt)) return null
  return join(storage, 'helper-activity', attempt + '.jsonl')
}

export function startHelperActivity(storage, attempt, executor, title, now = Date.now) {
  const file = activityFile(storage, attempt)
  if (!file || !names.has(executor)) return () => {}
  const runId = randomUUID()
  const started = now()
  const label = redactAndTruncate(String(title || '').replace(/[\r\n]+/g, ' ').trim(), { maxChars: 72 }).text
  const write = (status, at) => {
    try {
      mkdirSync(join(storage, 'helper-activity'), { recursive: true })
      appendFileSync(file, JSON.stringify({ runId, executor, status, at,
        ...(status === 'started' ? { label } : { durationMs: Math.max(0, at - started) }) }) + '\n', 'utf8')
    } catch {}
  }
  write('started', started)
  let finished = false
  return status => {
    if (finished || status === 'started' || !statuses.has(status)) return
    finished = true
    write(status, now())
  }
}

export function helperActivityReader(storage, attempt) {
  const file = activityFile(storage, attempt)
  const seen = new Set()
  const runs = new Set()
  let version = ''
  return () => {
    if (!file) return []
    try {
      const { size, mtimeMs } = statSync(file)
      if (size > 128 * 1024 || version === `${size}:${mtimeMs}`) return []
      const rows = []
      for (const line of readFileSync(file, 'utf8').split('\n').slice(0, -1)) {
        let row
        try { row = JSON.parse(line) } catch { continue }
        const name = names.get(row?.executor)
        if (!name || !statuses.has(row.status) || !Number.isFinite(row.at) ||
            typeof row.runId !== 'string' || !/^[a-f0-9-]{36}$/.test(row.runId)) continue
        const key = row.runId + ':' + row.status
        if (seen.has(key)) continue
        if (row.status !== 'started' && (!runs.has(row.runId) || !Number.isFinite(row.durationMs) || row.durationMs < 0)) continue
        if (row.status === 'started') runs.add(row.runId)
        seen.add(key)
        const label = typeof row.label === 'string' ? row.label.replace(/[\r\n]+/g, ' ').slice(0, 72) : ''
        const seconds = Math.round(row.durationMs / 100) / 10
        const time = `${seconds.toLocaleString('ru-RU')} с`
        const text = row.status === 'started' ? `Поручила помощнику ${name}${label ? ' · ' + label : ''}`
          : row.status === 'returned' ? `Ответ ${name} получен за ${time}`
          : row.status === 'contract_failed' ? `${name} · результат не прошёл проверку за ${time}`
          : `${name} · поручение завершилось ошибкой за ${time}`
        rows.push({ at: row.at, text, executor: row.executor, runId: row.runId, status: row.status, ...(row.durationMs >= 0 ? { durationMs: row.durationMs } : {}) })
      }
      version = `${size}:${mtimeMs}`
      return rows
    } catch {
      return []
    }
  }
}
