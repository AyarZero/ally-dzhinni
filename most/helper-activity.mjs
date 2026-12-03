import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { redactAndTruncate } from './helper-contract.mjs'

const names = new Map([
  ['codex', 'Codex'], ['codex-secondary', 'Codex 2'], ['claude', 'Claude'],
  ['antigravity', 'Antigravity'], ['deepseek', 'DeepSeek'], ['qoder', 'Qoder'], ['tokenator', 'Агрегатор'],
])
const statuses = new Set(['started', 'returned', 'contract_failed', 'failed'])

export function workMap(plan) {
  if (!plan) return null
  const stage = (step, verify = false) => {
    if (!step) return 'Ждёт запуска'
    if (step.verdict === 'accepted') return verify && !step.passed ? 'Проверка не пройдена' : 'Принято'
    if (step.verdict === 'needs_changes') return 'На доработку'
    if (step.verdict === 'rejected') return 'Отклонено'
    if (step.state === 'dispatched') return 'В работе'
    if (step.state === 'returned') return step.contract === 'failed' ? 'Проверка не пройдена' : 'Ждёт приёмки'
    return 'Запуск завершился с ошибкой'
  }
  const items = plan.packets.map(({ goal, execute, verify }) => ({
    goal,
    execution: [names.get(execute?.executor), stage(execute)].filter(Boolean).join(' · '),
    verification: [names.get(verify?.executor), stage(verify, true)].filter(Boolean).join(' · '),
  }))
  const pending = plan.packets.find(({ execute, verify }) => !(execute?.verdict === 'accepted' && verify?.verdict === 'accepted' && verify.passed))
  let next = 'Принять общий итог'
  if (plan.acceptedBy) next = 'Общий итог принят'
  else if (pending) {
    const { execute, verify, goal } = pending
    if (!execute) next = 'Запустить поручение'
    else if (execute.state === 'dispatched' || verify?.state === 'dispatched') next = 'Дождаться ответа'
    else if (execute.state !== 'returned' || execute.contract === 'failed' || ['rejected', 'needs_changes'].includes(execute.verdict)) next = 'Разобрать результат поручения'
    else if (!execute.verdict) next = 'Принять результат поручения'
    else if (!verify) next = 'Запустить проверку'
    else if (!verify.passed || ['rejected', 'needs_changes'].includes(verify.verdict)) next = 'Разобрать результат проверки'
    else next = 'Принять проверку'
    next += ' · ' + goal
  }
  return { items, next }
}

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
