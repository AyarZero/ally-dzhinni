import { canonical, requireThat, text } from './task-contract.mjs'

export const PIPELINE_SCHEMA = `
CREATE TABLE task_pipelines (
 task_id TEXT PRIMARY KEY REFERENCES tasks(task_id),
 planner_attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id),
 packets TEXT NOT NULL, summary TEXT, accepted_by TEXT REFERENCES attempts(attempt_id));
CREATE TABLE pipeline_dispatches (
 task_id TEXT NOT NULL REFERENCES task_pipelines(task_id),
 packet_id TEXT NOT NULL, role TEXT NOT NULL,
 attempt_id TEXT NOT NULL UNIQUE REFERENCES delegation_attempts(attempt_id),
 PRIMARY KEY (task_id, packet_id, role));
CREATE TABLE pipeline_continuations (
 task_id TEXT PRIMARY KEY REFERENCES tasks(task_id),
 pipeline_id TEXT NOT NULL REFERENCES task_pipelines(task_id));
PRAGMA user_version=6;`

function activeLead(store, taskId, leadAttempt) {
  requireThat(['sending', 'running'].includes(store.attempt(taskId, leadAttempt).state),
    'INVALID_STATE', 'Нужен активный ход ведущей')
}

function pipelineId(store, taskId) {
  return store.db.prepare('SELECT pipeline_id FROM pipeline_continuations WHERE task_id=?').get(taskId)?.pipeline_id ?? taskId
}

export function resumePipeline(store, { taskId, leadAttempt, pipelineId: origin }) {
  text(origin, 'pipelineId', 100)
  return store.transaction(() => {
    activeLead(store, taskId, leadAttempt)
    const current = pipelineSnapshot(store, taskId)
    if (current) {
      requireThat(current.pipelineId === origin, 'IDEMPOTENCY_CONFLICT', 'У хода уже есть другой план')
      return current
    }
    const existing = pipelineSnapshot(store, origin)
    requireThat(existing?.pipelineId === origin && !existing.acceptedBy, 'NOT_FOUND', 'Открытый план не найден')
    store.db.prepare('INSERT INTO pipeline_continuations VALUES (?, ?)').run(taskId, origin)
    return existing
  })
}

export function planPipeline(store, { taskId, leadAttempt, packets }) {
  requireThat(Array.isArray(packets) && packets.length >= 2 && packets.length <= 6,
    'INVALID_INPUT', 'Нужно от двух до шести пакетов')
  const plan = packets.map(packet => {
    requireThat(packet && typeof packet.id === 'string' && /^[a-z0-9_-]{1,32}$/.test(packet.id),
      'INVALID_INPUT', 'Неверный ID пакета')
    return { id: packet.id, goal: text(packet.goal, 'goal', 240).trim(),
      acceptance: text(packet.acceptance, 'acceptance', 400).trim() }
  })
  requireThat(new Set(plan.map(packet => packet.id)).size === plan.length, 'INVALID_INPUT', 'ID пакетов повторяются')
  const payload = canonical(plan)
  return store.transaction(() => {
    activeLead(store, taskId, leadAttempt)
    const origin = pipelineId(store, taskId)
    const existing = store.db.prepare('SELECT packets FROM task_pipelines WHERE task_id=?').get(origin)
    if (existing) {
      requireThat(existing.packets === payload, 'IDEMPOTENCY_CONFLICT', 'План задачи уже сохранён')
      return { pipelineId: origin, replayed: true }
    }
    store.db.prepare('INSERT INTO task_pipelines (task_id, planner_attempt_id, packets) VALUES (?, ?, ?)')
      .run(taskId, leadAttempt, payload)
    return { pipelineId: taskId, replayed: false }
  })
}

export function pipelineSnapshot(store, taskId) {
  if (!store.hasPipelines) return null
  const origin = pipelineId(store, taskId)
  const plan = store.db.prepare('SELECT * FROM task_pipelines WHERE task_id=?').get(origin)
  if (!plan) return null
  const dispatches = store.db.prepare(`SELECT p.packet_id AS packetId, p.role, a.attempt_id AS attemptId,
    d.task_id AS taskId, a.executor, a.state, a.contract, r.verdict, CASE WHEN p.role='verify' THEN a.answer END AS report FROM pipeline_dispatches p
    JOIN delegation_attempts a USING (attempt_id)
    JOIN delegations d USING (delegation_id)
    LEFT JOIN delegation_reviews r USING (attempt_id) WHERE p.task_id=?`).all(origin)
  const byStep = new Map(dispatches.map(({ report, ...step }) => [step.packetId + ':' + step.role,
    { ...step, ...(step.role === 'verify' ? { passed: step.contract === 'passed' && positiveReport(report) } : {}) }]))
  const packets = JSON.parse(plan.packets).map(packet => ({ ...packet,
    execute: byStep.get(packet.id + ':execute') ?? null, verify: byStep.get(packet.id + ':verify') ?? null }))
  const ready = packets.every(packet => packet.execute?.verdict === 'accepted' &&
    packet.verify?.verdict === 'accepted' && packet.verify.passed)
  return { pipelineId: origin, plannerAttempt: plan.planner_attempt_id, packets, ready, summary: plan.summary, acceptedBy: plan.accepted_by }
}

function positiveReport(report) {
  try {
    const value = JSON.parse(report)
    return value?.status === 'ok' && Array.isArray(value.checks) && value.checks.length > 0 &&
      value.checks.every(check => check?.ok === true)
  } catch { return false }
}

export function pipelineDispatch(store, taskId, step) {
  if (step === null) return null
  requireThat(step && ['execute', 'verify'].includes(step.role), 'INVALID_INPUT', 'Неверная роль пакета')
  const plan = pipelineSnapshot(store, taskId)
  const packet = plan?.packets.find(item => item.id === step.packetId)
  requireThat(packet && !plan.acceptedBy, 'INVALID_STATE', 'Нет открытого пакета с этим ID')
  requireThat(!packet[step.role], 'DELEGATION_EXISTS', 'У пакета уже есть попытка в этой роли. Сверь её исход')
  const details = { pipelineId: plan.pipelineId, goal: packet.goal, acceptance: packet.acceptance }
  if (step.role === 'execute') return details
  requireThat(packet.execute?.state === 'returned' && !['rejected', 'needs_changes'].includes(packet.execute.verdict),
    'INVALID_STATE', 'Для проверки нужен полученный результат исполнения')
  const { answer } = store.db.prepare('SELECT answer FROM delegation_attempts WHERE attempt_id=?').get(packet.execute.attemptId)
  return { ...details, answer }
}

export function pipelineOwnsAttempt(store, taskId, attemptId) {
  return Boolean(store.db.prepare('SELECT 1 FROM pipeline_dispatches WHERE task_id=? AND attempt_id=?')
    .get(pipelineId(store, taskId), attemptId))
}

export function acceptPipeline(store, { taskId, leadAttempt, summary }) {
  summary = text(summary, 'summary', 1200).trim()
  return store.transaction(() => {
    activeLead(store, taskId, leadAttempt)
    const plan = pipelineSnapshot(store, taskId)
    requireThat(plan?.ready, 'INVALID_STATE', 'В плане есть пакеты без принятого исполнения или проверки')
    if (plan.acceptedBy) {
      requireThat(plan.summary === summary, 'IDEMPOTENCY_CONFLICT', 'Итог уже сохранён')
      return { replayed: true }
    }
    store.db.prepare('UPDATE task_pipelines SET summary=?, accepted_by=? WHERE task_id=?').run(summary, leadAttempt, plan.pipelineId)
    return { replayed: false }
  })
}
