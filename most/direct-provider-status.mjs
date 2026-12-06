import { createHash } from 'node:crypto'
import { unknownContext } from './context-policy.mjs'
import { executorCatalog } from './executor-settings.mjs'
import { AGY_CONTEXT_LIMIT, antigravityWindowTokens } from './antigravity-cli.mjs'
import { isTokenator } from './tokenator.mjs'
import { tokenSpend } from './token-spend.mjs'
import { enrichDeepseekUsage } from './dsh-context.mjs'
import { evaluateCompactionLatch } from './compaction-latch.mjs'
import { configuredHelperRoster } from './helper-policy.mjs'
import { queuedMessage, claudeAutoCompactTokens } from './direct-provider-actions.mjs'
import { codexThreadId } from './live-resource.mjs'
import { pipelineSnapshot } from '../core/task-pipeline.mjs'
import { workMap } from './helper-activity.mjs'

export function providerStatus({
  core, ACTIVE, saved, executor, agyModel, busy, currentTokensFor, codexCompactionEligibility,
  codexCompactionWait, codexAccounts, activeTaskId, generation, storage, draining, dispatching,
  compacting, compactSaving, expediting, reordering, stopping, steering, codexSwitching,
  workspaceSwitching, quotaWait, paused, error, waiting, PARKED, compactStoreUnknown,
  canSteer, readOnly, writer, shift, helpers, workspaceStore,
}) {
  const rows = core.registry.list().filter(row => ACTIVE.includes(row.executor))
  const currentSession = saved.localSessions?.[executor + ':' + (saved.currentTask?.task_id || '')] || null
  // A measurement belongs only to the session that produced it.
  const claudeMeasured = saved.claudeContext?.sessionId && (!currentSession || saved.claudeContext.sessionId === currentSession)
    ? saved.claudeContext : null
  const agyTalk = saved.conversation?.sessions?.antigravity
  const agyHandoffPending = executor === 'antigravity' && !currentSession && agyTalk?.handoffRequested ? agyTalk.handoffRequested : null
  const agyExpectedSession = executor === 'antigravity' && currentSession ? currentSession : agyTalk?.id
  const agySameSession = !!agyExpectedSession && saved.antigravityContext?.sessionId === agyExpectedSession
  const agyCtx = agySameSession ? saved.antigravityContext : null
  const agyResolvedModel = agyCtx?.model || agyModel()
  const agyModelWin = antigravityWindowTokens(agyResolvedModel), agyWin = Math.min(agyModelWin, AGY_CONTEXT_LIMIT)
  const agyRawUsed = agyHandoffPending ? null : (agyCtx?.usedTokens > 0 ? agyCtx.usedTokens : (agyExpectedSession === agyTalk?.id && agyTalk?.context > 0 ? agyTalk.context : null))
  const agyUsed = Number.isFinite(agyRawUsed) && agyRawUsed > 0 && agyRawUsed <= agyModelWin ? agyRawUsed : null
  const antigravityMeasured = Number.isFinite(agyUsed) && agyUsed > 0
    ? { usedTokens: agyUsed, windowTokens: agyWin, percent: (agyUsed / agyWin) * 100, source: 'measured', windowSource: 'config',
        at: agyCtx?.at || null, model: agyResolvedModel, sessionId: agyCtx?.sessionId || agyTalk?.id || null, turns: agyTalk?.turns || 1 }
    : { usedTokens: null, windowTokens: agyWin, percent: null, source: 'unknown', windowSource: 'config', at: null, model: agyResolvedModel, turns: agyTalk?.turns || 0 }
  const compactSession = currentSession || (agyHandoffPending ? agyHandoffPending.fromSessionId : (!busy ? saved.conversation?.sessions?.[executor]?.id : null))
  const compactMode = executor === 'codex' || executor === 'deepseek' ? 'native' : executor === 'antigravity' ? 'handoff' : null
  const activeLatch = compactSession ? evaluateCompactionLatch({
    latch: saved.compactionLatches?.[executor],
    sessionId: compactSession,
    currentTokens: currentTokensFor(executor),
    policyCompactAt: saved.contextPolicy?.compactAt ?? null,
  }) : { blocked: false }
  const compaction = Object.entries(saved.contextCompactionRequests || {}).find(([key,row]) => row.mode === compactMode && key.startsWith(executor + ':') && row.sessionId === compactSession && (row.taskId === (saved.currentTask?.task_id || 'conversation') || ['scheduled','running','unknown'].includes(row.state) || (row.mode === 'handoff' && !!agyHandoffPending && row.state === 'completed')))?.[1] || null
  const compactWait = compaction?.executor === 'codex' && compaction.state === 'scheduled' && !busy && !codexCompactionEligibility().eligible
    ? codexCompactionWait() : null
  const hiddenChatIds = [...new Set([
    ...saved.queue.filter(item => item.state === 'prepared').map(item => item.id),
    ...Object.entries(saved.receipts || {}).filter(([, r]) => r?.state === 'cancelled').map(([id]) => id)
  ])]
  const codexSlots = codexAccounts.snapshot()
  const codexSample = codexSlots.accounts.find(account => account.active)
  const availability = rows.map(row => row.executor === 'codex' && row.observation &&
    Number.isFinite(codexSample?.observedAt) && codexSample.observedAt >= (row.observation.observedAt ?? 0)
    ? { ...row, observation: { ...row.observation, quota: codexSample.quota, observedAt: codexSample.observedAt } } : row)
  const activeInput = busy ? saved.queue.find(item => item.taskId === activeTaskId && item.state === 'sending' && !item.parentId) : null
  const activeRoute = activeInput?.route
  // Dispatch becomes busy before the runner installs the new attempt snapshot.
  // A previous attempt's accepted phase must not be shown for the new input.
  const task = activeInput?.ticket?.attemptId && activeInput.ticket.attemptId !== saved.currentTask?.attempt_id
    ? { task_id: activeInput.taskId, attempt_id: activeInput.ticket.attemptId,
        title: activeInput.content.slice(0, 180), status: 'running', inputPhase: 'starting' }
    : saved.currentTask
  const tokenatorLead = executor === 'claude' && isTokenator(activeRoute?.model || saved.executorSettings.claude?.model)
  const plan = task?.task_id ? workMap(pipelineSnapshot(core.store, task.task_id)) : null
  return { provider: 'direct', executor, serverPid: process.pid, bridgeGeneration: generation, core: core.status(), selection: core.selectionStatus(),
    workMap: plan,
    tokenSpend: tokenSpend(storage),
    busy, draining, dispatching: dispatching || compacting || !!compactSaving || expediting || reordering || stopping || !!steering || codexSwitching || workspaceSwitching,
    queued: saved.queue.filter(item => item.state === 'prepared').length,
    queueWaitReason: !busy && (compactWait || compacting) ? 'compaction' : quotaWait && !busy ? 'limits' : busy ? 'response' : 'availability',
    queuedItems: saved.queue.filter(item => item.state === 'prepared').map(queuedMessage),
    hiddenChatIds,
    parked: saved.queue.filter(item => item.state === 'parked').length,
    needsReview: saved.queue.filter(item => item.state === 'uncertain').length,
    paused, error, waiting: compacting ? (executor === 'antigravity' ? 'Готовлю новую сессию с переносом контекста' : 'Сжимаю контекст текущей сессии') : compactWait?.message || waiting, task,
    executorSettings: saved.executorSettings, executorCatalog: executorCatalog(saved.executorSettings, { codexEnv: codexAccounts.activeEnv() }).filter(row => !PARKED.has(row.id)),
    context: executor === 'claude' ? claudeMeasured ?? unknownContext() : executor === 'antigravity' ? antigravityMeasured : null,
    deepseekUsage: { ...enrichDeepseekUsage(saved.deepseekUsage || null), ...(saved.deepseekSession?.active && Number.isFinite(saved.deepseekSession.totalCny) ? { session_total_cny: saved.deepseekSession.totalCny, session_turns: saved.deepseekSession.turns } : {}) },
    antigravityContext: antigravityMeasured, antigravityContextLimit: AGY_CONTEXT_LIMIT, contextPolicy: saved.contextPolicy,
    claudeAutoCompactTokens: claudeAutoCompactTokens(claudeMeasured?.model || saved.executorSettings.claude?.model),
    contextCompaction: compactStoreUnknown ? {state:'unknown'} : compaction && !compactSaving ? { state: compaction.state, requestedAt: compaction.requestedAt, mode: compaction.mode, ...(compactWait ? { message: compactWait.message } : {}) } : null,
    compactionLatch: activeLatch.blocked ? { reason: activeLatch.reason, kind: activeLatch.kind, since: activeLatch.since, summary: activeLatch.summary } : null,
    canCompactContext: !!compactSession && !agyHandoffPending && ['codex', 'antigravity', 'deepseek'].includes(executor) && !compactStoreUnknown,
    contextCompactionMode: compactMode,
    compactTarget: compactSession ? createHash('sha256').update(executor + ':' + compactSession + ':' + (saved.currentTask?.task_id || 'conversation')).digest('hex').slice(0,24) : null,
    steerMode: canSteer() ? 'live' : 'same_session_next_step', steerLive: canSteer(), stopFlush: true,
    readOnly, writer, shift,
    installed: rows.some(row => row.observation?.service === 'available'),
    authenticated: rows.some(row => row.observation?.auth === 'authenticated'),
    threadId: executor === 'codex' ? codexThreadId(saved)
      : saved.localSessions?.[executor + ':' + (saved.currentTask?.task_id || '')] || saved.localSessions?.[executor] || null, model: saved.currentTask?.model || null,
    codexAccounts: codexSlots,
    helperRoster: configuredHelperRoster(helpers.snapshot(), codexSlots),
    ...(tokenatorLead ? { helperLead: 'tokenator' } : {}),
    workspace: workspaceStore.snapshot(),
    availability, permissions: 0, integrations: [], phoneURL: null, login: {} }
}
