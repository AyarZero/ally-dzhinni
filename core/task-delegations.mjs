import { randomUUID } from 'node:crypto'
import { requireThat, text } from './task-contract.mjs'
import { pipelineDispatch, pipelineOwnsAttempt } from './task-pipeline.mjs'

export const DELEGATION_SCHEMA = `
CREATE TABLE delegations (delegation_id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(task_id),
 brief_digest TEXT NOT NULL, goal TEXT NOT NULL, UNIQUE(task_id, brief_digest));
CREATE TABLE delegation_attempts (attempt_id TEXT PRIMARY KEY,
 delegation_id TEXT NOT NULL REFERENCES delegations(delegation_id),
 lead_attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id), executor TEXT NOT NULL, model TEXT,
 state TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, answer TEXT);
CREATE INDEX delegation_attempts_owner ON delegation_attempts(delegation_id);
PRAGMA user_version=4;`

export const DELEGATION_REVIEW_SCHEMA = `
ALTER TABLE delegations ADD COLUMN task_type TEXT NOT NULL DEFAULT 'search';
ALTER TABLE delegation_attempts ADD COLUMN contract TEXT;
ALTER TABLE delegation_attempts ADD COLUMN format_retries INTEGER NOT NULL DEFAULT 0;
CREATE TABLE delegation_reviews (
 attempt_id TEXT PRIMARY KEY REFERENCES delegation_attempts(attempt_id),
 reviewer_attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id),
 verdict TEXT NOT NULL, reason TEXT NOT NULL, reviewed_at INTEGER NOT NULL);
CREATE INDEX delegation_reviews_time ON delegation_reviews(reviewed_at);
PRAGMA user_version=5;`

const terminalStates = new Set(['returned', 'contract_failed', 'failed'])
const verdicts = new Set(['accepted', 'needs_changes', 'rejected'])
const deliveryStates = { dispatched: 'unconfirmed', returned: 'received', contract_failed: 'received', failed: 'failed' }

export function hasDelegation(store, taskId, digest) {
  return Boolean(store.db.prepare('SELECT 1 FROM delegations WHERE task_id=? AND brief_digest=?').get(taskId, digest))
}

export function claimDelegation(store, { taskId, leadAttempt, digest, goal, executor, taskType = 'search', step = null }) {
  text(goal, 'goal', 240)
  text(executor, 'executor', 100)
  requireThat(typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest), 'INVALID_INPUT', 'Неверный отпечаток поручения')
  return store.transaction(() => {
    const lead = store.attempt(taskId, leadAttempt)
    requireThat(['sending', 'running'].includes(lead.state), 'INVALID_STATE', 'Попытка ведущей уже завершена')
    requireThat(!hasDelegation(store, taskId, digest), 'DELEGATION_EXISTS', 'Поручение уже сохранено в этой задаче. Сверь его исход перед повтором')
    const packet = pipelineDispatch(store, taskId, step)
    const delegationId = randomUUID(), attemptId = randomUUID()
    store.db.prepare('INSERT INTO delegations (delegation_id, task_id, brief_digest, goal, task_type) VALUES (?, ?, ?, ?, ?)')
      .run(delegationId, taskId, digest, goal, taskType)
    store.db.prepare(`INSERT INTO delegation_attempts (attempt_id, delegation_id, lead_attempt_id, executor, state, started_at)
      VALUES (?, ?, ?, ?, 'dispatched', ?)`).run(attemptId, delegationId, leadAttempt, executor, new Date().toISOString())
    if (packet) store.db.prepare('INSERT INTO pipeline_dispatches VALUES (?, ?, ?, ?)')
      .run(packet.pipelineId, step.packetId, step.role, attemptId)
    return { delegationId, attemptId, ...(packet ? { packet } : {}) }
  })
}

export function finishDelegation(store, { attemptId, outcome, model = null, answer = null,
  contract = outcome === 'contract_failed' ? 'failed' : null, formatRetries = 0 }) {
  text(attemptId, 'attemptId', 100)
  requireThat(terminalStates.has(outcome), 'INVALID_INPUT', 'Неверный исход поручения')
  requireThat((outcome === 'returned' ? [null, 'unchecked', 'passed'].includes(contract)
    : contract === (outcome === 'contract_failed' ? 'failed' : null)) &&
    Number.isSafeInteger(formatRetries) && formatRetries >= 0,
  'INVALID_INPUT', 'Неверное состояние проверки формата')
  if (model !== null) text(model, 'model', 300)
  requireThat(answer === null ? outcome === 'failed' : outcome !== 'failed' && typeof answer === 'string' && answer.length <= 32000,
    'INVALID_INPUT', 'Неверный ответ помощницы')
  return store.transaction(() => {
    const attempt = store.db.prepare('SELECT state, model, answer, contract, format_retries FROM delegation_attempts WHERE attempt_id=?').get(attemptId)
    requireThat(attempt, 'NOT_FOUND', 'Попытка помощницы не найдена')
    if (attempt.state !== 'dispatched') {
      requireThat(attempt.state === outcome && attempt.model === model && attempt.answer === answer &&
        (attempt.contract ?? (attempt.state === 'contract_failed' ? 'failed' : null)) === contract &&
        attempt.format_retries === formatRetries,
        'IDEMPOTENCY_CONFLICT', 'Исход попытки уже зафиксирован')
      return { replayed: true }
    }
    store.db.prepare('UPDATE delegation_attempts SET state=?, model=?, ended_at=?, answer=?, contract=?, format_retries=? WHERE attempt_id=?')
      .run(outcome, model, new Date().toISOString(), answer, contract, formatRetries, attemptId)
    return { replayed: false }
  })
}

export function reviewDelegation(store, { taskId, leadAttempt, attemptId, verdict, reason }) {
  text(attemptId, 'attemptId', 100)
  text(reason, 'reason', 600)
  reason = reason.trim()
  requireThat(verdicts.has(verdict), 'INVALID_INPUT', 'Неверное решение ведущей')
  return store.transaction(() => {
    const lead = store.attempt(taskId, leadAttempt)
    requireThat(['sending', 'running'].includes(lead.state), 'INVALID_STATE', 'Нужен активный ход ведущей')
    const attempt = store.db.prepare(`SELECT a.state, d.task_id AS taskId FROM delegation_attempts a JOIN delegations d USING (delegation_id)
      WHERE a.attempt_id=?`).get(attemptId)
    requireThat(attempt && (attempt.taskId === taskId || pipelineOwnsAttempt(store, taskId, attemptId)),
      'NOT_FOUND', 'Поручение не найдено в текущей задаче или конвейере')
    requireThat(attempt.state === 'returned' || (attempt.state === 'contract_failed' && verdict !== 'accepted'),
      'INVALID_STATE', 'Решение несовместимо с исходом поручения')
    const saved = store.db.prepare('SELECT verdict, reason FROM delegation_reviews WHERE attempt_id=?').get(attemptId)
    if (saved) {
      requireThat(saved.verdict === verdict && saved.reason === reason, 'IDEMPOTENCY_CONFLICT', 'Решение уже зафиксировано')
      return { replayed: true }
    }
    store.db.prepare('INSERT INTO delegation_reviews VALUES (?, ?, ?, ?, ?)')
      .run(attemptId, leadAttempt, verdict, reason, Date.now())
    return { replayed: false }
  })
}

export function reviewedDelegations(store, cutoff) {
  if (!store.hasDelegationReviews) return []
  return store.db.prepare(`SELECT d.task_type AS taskType, a.executor AS slotId, a.started_at AS startedAt,
    a.ended_at AS endedAt, r.reviewed_at AS timestamp, r.verdict
    FROM delegation_reviews r JOIN delegation_attempts a USING (attempt_id)
    JOIN delegations d USING (delegation_id) WHERE r.reviewed_at >= ?`).all(cutoff)
}

export function taskDelegations(store, taskId) {
  if (!store.hasDelegations) return []
  const reviewFields = store.hasDelegationReviews
    ? ', a.contract, a.format_retries AS formatRetries, r.verdict, r.reason AS reviewReason, r.reviewer_attempt_id AS reviewerAttempt'
    : ', NULL AS contract, 0 AS formatRetries, NULL AS verdict, NULL AS reviewReason, NULL AS reviewerAttempt'
  const reviewJoin = store.hasDelegationReviews ? 'LEFT JOIN delegation_reviews r USING (attempt_id)' : ''
  const rows = store.db.prepare(`SELECT d.delegation_id AS delegationId, d.goal, a.attempt_id AS attemptId,
    a.lead_attempt_id AS leadAttempt, a.executor, a.model, a.state, a.started_at AS startedAt,
    a.ended_at AS endedAt, a.answer IS NOT NULL AS hasAnswer ${reviewFields}
    FROM delegations d JOIN delegation_attempts a USING (delegation_id) ${reviewJoin}
    WHERE d.task_id=? ORDER BY d.rowid, a.rowid`).all(taskId)
  const byId = new Map()
  for (const { delegationId, goal, hasAnswer, ...attempt } of rows) {
    if (!byId.has(delegationId)) byId.set(delegationId, { delegationId, goal, attempts: [] })
    if (attempt.state === 'contract_failed') attempt.contract = 'failed'
    byId.get(delegationId).attempts.push({ ...attempt, delivery: deliveryStates[attempt.state], hasAnswer: Boolean(hasAnswer) })
  }
  return Array.from(byId.values())
}

export function delegationAnswer(store, taskId, attemptId) {
  if (!store.hasDelegations) return null
  return store.db.prepare(`SELECT a.state, a.answer FROM delegation_attempts a JOIN delegations d USING (delegation_id)
    WHERE d.task_id=? AND a.attempt_id=?`).get(taskId, attemptId) ?? null
}
