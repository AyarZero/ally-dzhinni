import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ocenkiDay, ocenkiDir } from './ocenki.mjs'
import { redactAndTruncate } from './helper-contract.mjs'

const idPattern = /^[a-f0-9]{16}$/
const states = new Set(['verified', 'rejected', 'deferred'])
const days = /^\d{4}-\d{2}-\d{2}$/
const noChange = /^(?:нет|ничего|ничего не менять|ничего не меняем|без изменений|распределение без изменений|изменений не требуется|ничего менять не требуется(?:\s+[—–]\s+фикс уже готов.*)?|не было, ничего)$/iu

export function isNoChangeObservation(note) {
  const action = note.slice(note.lastIndexOf('→') + 1).trim().replace(/[.!…]+$/u, '').trim().replace(/\s+/gu, ' ')
  return !action || noChange.test(action)
}

export function readImprovementSnapshot(repo) {
  try {
    return JSON.parse(readFileSync(join(ocenkiDir(repo), 'gigiena-latest.json'), 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

function readDecisions(repo) {
  let text
  try { text = readFileSync(join(ocenkiDir(repo), 'improvement-decisions.jsonl'), 'utf8') }
  catch (error) { if (error.code === 'ENOENT') return new Map(); throw error }
  const decisions = new Map()
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (idPattern.test(row?.id) && states.has(row.state)) decisions.set(row.id, row)
    } catch {}
  }
  return decisions
}

export function improvementObservations(repo, summary = readImprovementSnapshot(repo), today = ocenkiDay()) {
  const entries = summary?.ocenki?.actionableItems
  if (!Array.isArray(entries)) return []
  const decisions = readDecisions(repo)
  return entries.filter(row => typeof row?.note === 'string' && row.note.trim()).map(row => {
    const id = idPattern.test(row.id) ? row.id : createHash('sha256')
      .update(row.note.toLowerCase().trim().replace(/\s+/g, ' ')).digest('hex').slice(0, 16)
    const decision = decisions.get(id)
    const repeated = decision?.state === 'verified' && Date.parse(row.at) > Date.parse(decision.at)
    const due = decision?.state === 'deferred' && decision.until <= today
    return { ...row, id, state: repeated ? 'repeated' : due ? 'pending' : decision?.state || 'pending',
      evidence: decision?.evidence || null }
  })
}

export function recordImprovementDecision(repo, { id, state, evidence, until = null, at = new Date().toISOString() }) {
  if (!states.has(state)) throw Error('Нужен исход verified, rejected или deferred')
  const proof = redactAndTruncate(String(evidence || '').trim(), { maxChars: 1000 }).text
  if (!proof) throw Error('Укажи тест и результат проверки либо конкретную причину решения')
  const validDate = day => days.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  if (state === 'deferred' && (!validDate(until) || until <= at.slice(0, 10))) {
    throw Error('Для отложенного наблюдения нужна будущая дата ГГГГ-ММ-ДД')
  }
  if (!improvementObservations(repo).some(item => item.id === id)) throw Error('Наблюдение отсутствует в сводке')
  const row = { id, state, evidence: proof, at, ...(state === 'deferred' ? { until } : {}) }
  const target = ocenkiDir(repo)
  mkdirSync(target, { recursive: true })
  appendFileSync(join(target, 'improvement-decisions.jsonl'), JSON.stringify(row) + '\n', 'utf8')
  return row
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const client = resolve(import.meta.dirname, '..')
    const repo = existsSync(join(client, '.ally-client.json')) ? client : resolve(import.meta.dirname, '../../..')
    const [command, id, state, evidence, until] = process.argv.slice(2)
    if (command === 'list') console.log(JSON.stringify(improvementObservations(repo), null, 2))
    else if (command === 'decision') console.log(JSON.stringify(recordImprovementDecision(repo, { id, state, evidence, until })))
    else throw Error('Команды: list | decision ID verified|rejected|deferred "доказательство или причина" [дата]')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
