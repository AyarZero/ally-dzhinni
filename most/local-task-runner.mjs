// Bridge-owned direct executors. Their sessions/queues never touch the legacy 8796 window.
import { ownTree } from './derevo.mjs'
import { readFile } from 'node:fs/promises'
import { createStallMonitor, probeProcessTree } from './stall-probe.mjs'
import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { codexLive } from './codex-live.mjs'
import { warmClaude, TURN_CLOCK_STOP } from './claude-turn.mjs'
import { enrichDeepseekUsage } from './dsh-context.mjs'
import { antigravityWindowTokens, antigravitySessionSaved, AGY_CONTEXT_LIMIT } from './antigravity-cli.mjs'
import { subscriptionEnv } from './local-executor-probes.mjs'
import { taskPrompt } from './task-context.mjs'
import { createNeuroTeam, neuroTeamDirective } from './neuro-team.mjs'
import { chronicleBridge, classifyTask, turnUsageOf } from './chronicle-bridge.mjs'
import { localProgress } from './local-progress.mjs'
import { localReplies } from './local-replies.mjs'
import { changedApprovedRules, readApprovedRules } from './approved-rules.mjs'
import { interruptedNotice, isCodexQuotaMessage } from './turn-notice.mjs'
import { defaultContextPolicy, windowForModel, compactReasonFor } from './context-policy.mjs'
import { defaultExecutorSettings } from './executor-settings.mjs'
import { claudeQuotaFile, saveClaudeQuota } from './claude-quota.mjs'
import { claudeContextStep } from './claude-context.mjs'
import { toolSteps } from './tool-steps.mjs'
import { claudeDraft, visibleDraft } from './claude-draft.mjs'
import { hintUse, zapisatOcenku } from './ocenki.mjs'
import { keshJournal, keshFile } from './kesh-uchet.mjs'
import { defaultPacketMemo } from './prompt-memo.mjs'
import { rawCommand, parseCommand, claudeCommandsFrom } from './komandy-claude.mjs'
import { conversationSession, askedFresh, conversationAfterTurn, readConversationEdge, conversationNote, conversationTaskHandoff, chronicleBrief, claudeSessionSaved, CONTINUES as CONTINUES_TALK } from './conversation.mjs'
import { writeQuotaHandoffSnapshot, readClientQuotaSnapshotEntry, consumeClientQuotaSnapshot } from './quota-handoff-snapshot.mjs'
import { defaultBridgeHooks } from './bridge-hooks.mjs'
import { helperActivityReader } from './helper-activity.mjs'
import { codexQuotaSample, comparableQuota, recordSpend, spendOf } from './token-spend.mjs'

import { codexBridgeEnv, nativeLocalTurns, addUsage } from './local-turn-adapters.mjs'
export { codexBridgeEnv, nativeLocalTurns, addUsage }

export async function runLocalTask({ repo, workspace = repo, storage, core, item, saved, persist, say, hod, emit,
  turns = nativeLocalTurns, onChild = () => {}, onReceived = null, onDelivery = null, inputs = [item], packetMemo = defaultPacketMemo, codexEnv = null, stallProbe = probeProcessTree, isCurrent = () => true, providerStatus = () => null, bridgeHooks = defaultBridgeHooks }) {
  const activeWorkspace = workspace || repo
  const content = inputs.map(value => value.content).join('\n\n--- Следующее сообщение владельца ---\n\n')
  const images = inputs.flatMap(value => value.images || [])
  const ticket = item.ticket, executor = ticket.executor, started = Date.now()
  const priorWork = saved.currentTask
  // «/compact» и команды Claude: одно сообщение-команда уходит в сессию беседы как есть, без обёртки моста.
  const commandText = inputs.length === 1 && executor === 'claude' ? rawCommand(inputs[0]?.content, saved.claudeCommands?.list) : null
  const commandName = commandText ? parseCommand(commandText).name : null
  // A read-only turn is how Jinny speaks while someone else holds the folder; it must not write.
  let readOnly = ticket.readOnly === true
  const noStartMs = Number(process.env.DZHINNI_NO_START_MS) || 120000
  const journal = chronicleBridge({ root: repo, engine: executor })
  saved.localSessions ||= {}
  // Один контекст на задачу: возобновление общей сессии тянет весь прежний диалог в цену хода.
  const sessionKey = executor + ':' + ticket.taskId
  // Долгая переделка одной задачи тоже уплотняется: после N возобновлений следующий ход
  // начинается с чистого контекста и края переписки, а не растёт до предела окна.
  const policy = saved.contextPolicy || defaultContextPolicy()
  saved.contextPolicy = policy
  saved.taskTurns ||= {}
  const turnNo = (saved.taskTurns[sessionKey] || 0) + 1
  saved.taskTurns[sessionKey] = turnNo
  // Модель и глубина берутся из сохранённого выбора; умолчание повторяет прежнее поведение.
  const choices = saved.executorSettings || defaultExecutorSettings()
  saved.executorSettings = choices
  // Запасной ход (direct-provider reserveFor): Claude Code на модели агрегатора (OpenRouter), а не по подписке.
  const reserve = executor === 'claude' && item.route?.reserve === true && typeof item.route.model === 'string'
  const choice = reserve ? { model: item.route.model, reasoning: null } : choices[executor] || { model: null, reasoning: null }
  const model = choice.model || undefined
  const reasoning = choice.reasoning || undefined
  const progress = localProgress({ core, ticket })
  let sessionId = saved.localSessions[sessionKey] || null, actualModel = null, child = null, usage = {}, lastResult = null, stopRequested = false, replyDelivered = false, cliTurnEnded = false
  let serviceChars = null, spendComparison = null, quotaBefore = null
  // A message sent during the previous turn is a continuation, not a new context:
  // it resumes that completed task's session at the next step. An unfinished task is not resumed.
  const talkExecutor = reserve ? 'tokenator' : executor
  const previousAttempt = ticket.task?.attempts?.findLast(row => row.attemptId !== ticket.attemptId)
  const fallback = previousAttempt?.executor && previousAttempt.executor !== executor
  const switchingAccount = talkExecutor === 'codex' && saved.conversation?.codexAccountChanged === true
  const switchingEngine = saved.conversation?.lastExecutor && saved.conversation.lastExecutor !== talkExecutor
  const sharedHandoff = switchingAccount || switchingEngine || fallback
  if (sharedHandoff) {
    sessionId = null
    delete saved.localSessions[sessionKey]
  }
  const pendingHandoff = talkExecutor === 'antigravity' ? saved.conversation?.sessions?.antigravity?.handoffRequested : null
  if (pendingHandoff && sessionId && sessionId === pendingHandoff.fromSessionId) {
    sessionId = null
    delete saved.localSessions[sessionKey]
  }
  const prevSid = !sessionId && !sharedHandoff && !pendingHandoff && item.continueOf ? saved.localSessions[executor + ':' + item.continueOf] || null : null
  const agyContextLimit = Math.min(AGY_CONTEXT_LIMIT, antigravityWindowTokens(model))
  const agyOverLimit = talkExecutor === 'antigravity' && !!prevSid && (
    (saved.antigravityContext?.sessionId === prevSid && (saved.antigravityContext?.usedTokens || 0) >= agyContextLimit) ||
    (saved.conversation?.sessions?.antigravity?.id === prevSid && (saved.conversation?.sessions?.antigravity?.context || 0) >= agyContextLimit)
  )
  if (prevSid && !agyOverLimit) {
    try {
      if (core.store.get(item.continueOf).state === 'completed') {
        sessionId = prevSid
        saved.localSessions[sessionKey] = sessionId
      }
    } catch {}
  }
  // One conversation of Jinny (conversation.mjs): a new message continues the same engine's session of the talk
  // while it is warm and small; otherwise a fresh session gets the conversation packet. Tokenator reserve is its own line.
  let talkReason = null
  // «новая беседа …» в начале сообщения: ни сессию задачи, ни сессию беседы не продолжаем.
  // Метка <storage>/novaya-beseda.flag — Джинни сама начинает новую беседу по просьбе пользователя («начни новую беседу»):
  // следующее сообщение идёт в свежую сессию, метка снимается.
  const flag = join(storage, 'novaya-beseda.flag')
  let flagged = false
  try { if (existsSync(flag)) { unlinkSync(flag); flagged = true } } catch {}
  const fresh = flagged || askedFresh(inputs[0]?.content)
  if (fresh) { sessionId = null; delete saved.localSessions[sessionKey] }
  // прерывает ход, а новое сообщение уходило в новую сессию Claude.
  // Продолжение незавершённой задачи тоже берёт сессию беседы: в беседе остаются только сессии
  // успешных ходов и ходов, прерванных самим пользователем; сбойная сессия оттуда снята (catch ниже).
  if (!sessionId && !fallback) {
    const pick = conversationSession(saved.conversation, { executor: talkExecutor, fresh, contextWindow: agyContextLimit,
      exists: process.env.DZHINNI_SESSION_CHECK === '0' ? null
        : talkExecutor === 'claude' ? id => claudeSessionSaved(activeWorkspace, id)
        : talkExecutor === 'antigravity' ? id => antigravitySessionSaved(id)
        : null })
    talkReason = pick.reason
    if (pick.session) { sessionId = pick.session; saved.localSessions[sessionKey] = sessionId }
  }
  if (!fresh && fallback) talkReason = 'engine_switch'
  // A phone request between turns also belongs to the continuing conversation's session.
  const parentSessionKey = Object.entries(saved.contextCompactionRequests || {}).find(([key, row]) =>
    key.startsWith(executor + ':') && row.sessionId === sessionId)?.[0] || (item.continueOf ? executor + ':' + item.continueOf : null)
  const manual = parentSessionKey ? saved.contextCompactionRequests?.[parentSessionKey] : null
  const manualCompact = false // Manual button uses native thread/compact/start; never reset a session.
  // Claude и Codex сжимают свою сессию сами (selfCompacts), замера заполнения у моста для порога нет:
  // остаются ручное сжатие и потолок ходов.
  const contextOwner = manualCompact ? manual.taskId : ticket.taskId
  const sessionBeforeCompact = sessionId, recordBeforeCompact = saved.contextCompactions?.[contextOwner]
  const compactReason = manualCompact ? 'manual' : compactReasonFor({ context: null, policy, sessionId,
    taskId: contextOwner, compactions: saved.contextCompactions, turnNo, selfCompacts: CONTINUES_TALK.has(talkExecutor) })
  const compact = compactReason !== null
  const compactContext = null
  if (compact) {
    delete saved.localSessions[sessionKey]
    if (manualCompact) {
      delete saved.contextCompactionRequests[parentSessionKey]
      delete saved.localSessions[parentSessionKey]
    }
    sessionId = null
    if (compactReason === 'threshold' || compactReason === 'manual') {
      saved.contextCompactions ||= {}
      saved.contextCompactions[contextOwner] = { at: Date.now(), reason: compactReason, context: compactContext }
    }
  }
  let sawStart = false, abandoned = false, acceptingEvents = true, watchdog = null, abortNoStart = null
  const accepts = () => acceptingEvents && !abandoned && !item.ownerInterrupted && isCurrent()
  const stallWarnMs = process.env.DZHINNI_STALL_WARN_MS !== undefined ? Number(process.env.DZHINNI_STALL_WARN_MS) : 5 * 60 * 1000
  const stallKillMs = process.env.DZHINNI_STALL_KILL_MS !== undefined ? Number(process.env.DZHINNI_STALL_KILL_MS) : 15 * 60 * 1000
  const positiveStall = [stallWarnMs, stallKillMs].filter(v => v > 0)
  const minStall = positiveStall.length ? Math.min(...positiveStall) : 0
  const stallCheckMs = positiveStall.length ? (minStall >= 120000 ? 30000 : Math.max(20, Math.min(30000, Math.floor(minStall / 4)))) : 0
  const stallMonitor = createStallMonitor({ startedAt: started, probeFn: stallProbe })
  let stalledInfo = null, stallTimer = null, abortStall = null, probing = false
  const ocenki = []
  let selectedHints
  let releaseOrigin = ''
  try { releaseOrigin = JSON.parse((await readFile(join(process.env.DZHINNI_MOBILE_DATA || 'D:/Cache/DzhinniMobile', 'access.json'), 'utf8')).replace(/^\uFEFF/, '')).origin || '' } catch {}
  const replies = localReplies({ say, releaseOrigin, onOcenka: value => ocenki.push(value), fileExists: p => existsSync(join(activeWorkspace, p)) || existsSync(join(repo, p)),
    onHold: () => hod({ text: 'Сторож языка задержал реплику без русских букв', at: Date.now() }) })
  const steps = toolSteps()
  // The answer as it is being written (claude-draft.mjs); the window and the phone show it as a growing bubble.
  const drafts = claudeDraft()
  let draftTimer = null
  const setDraft = text => {
    const clean = text ? visibleDraft(text) : ''
    const startedAt = saved.currentTask?.draft?.at || Date.now()
    saved.currentTask = { ...saved.currentTask, draft: clean ? { text: clean, at: startedAt } : null }
    if (!clean) { clearTimeout(draftTimer); draftTimer = null; emit(); return }
    if (draftTimer) return
    draftTimer = setTimeout(() => { draftTimer = null; emit() }, 80)
  }
  const received = (evidence = 'executor_output') => {
    if (saved.currentTask?.attempt_id === ticket.attemptId) saved.currentTask.inputPhase = 'accepted'
    let stamp = Date.now()
    for (const input of inputs) {
      const receipt = saved.receipts?.[input.id]
      if (receipt && !receipt.receivedAt) {
        receipt.receivedAt = stamp++; receipt.receivedEvidence = evidence
        onDelivery?.(input, sessionId, actualModel)
        void persist().catch(() => {}); emit()
        onReceived?.(input.id, receipt.receivedAt)
      }
    }
  }
  const base = () => ({ session_id: sessionId || 'pending:' + item.id, task_id: ticket.taskId,
    attempt_id: ticket.attemptId, model: actualModel, ...classifyTask(item.content) })
  saved.currentTask = { ...base(), requested_model: core.registry.row(executor).observation?.model ?? null,
    route: item.route ?? null, continued_from: item.continueOf ?? null,
    // «Запускаю Claude…» only for a fresh session;
    // a resumed one is 'continuing' — the window and the phone show the usual work line.
    title: item.content.slice(0, 180), status: 'running', inputPhase: sessionId ? 'continuing' : 'starting', started_at: new Date(started).toISOString() }
  if (compact) void journal.safeRecord({ ...base(), event_type: 'context.compacted', message_id: item.id + ':compact',
    reason: compactReason, turns: turnNo - 1, context: compactContext, compacted_task_id: contextOwner,
    policy: { warnAt: policy.warnAt, compactAt: policy.compactAt, strategy: policy.strategy, maxTurns: policy.maxTurns } })
  // A session the turn resumed is on disk by definition (Claude found it).
  const resumedFrom = sessionId
  // Учёт кэша (kesh-uchet.mjs): откуда взялся процесс этого хода и было ли сжатие.
  const keshLog = keshJournal(keshFile(storage))
  let processReused = null, compactSeen = false, keshFrom = started, compactedTurn = commandName === 'compact'
  try { await persist() }
  catch (error) {
    // No new session was launched: keep an accepted manual request available for the next turn.
    if (manualCompact) {
      saved.contextCompactionRequests[parentSessionKey] = manual
      saved.localSessions[parentSessionKey] = manual.sessionId
      saved.localSessions[sessionKey] = sessionBeforeCompact
      if (recordBeforeCompact === undefined) delete saved.contextCompactions[contextOwner]
      else saved.contextCompactions[contextOwner] = recordBeforeCompact
      // No executor started, so close this failed preparation rather than leave a phantom active attempt.
      try {
        core.store.finish(ticket.taskId, ticket.attemptId, { commandId: `compact-preparation:${ticket.attemptId}`,
          expectedRevision: core.store.get(ticket.taskId).revision, outcome: 'uncertain', reason: 'compact_preparation_not_saved', stoppedConfirmed: true })
      } catch {}
    }
    throw error
  }
  emit()
  const measuredContextOf = () => executor === 'claude' && saved.claudeContext?.taskId === ticket.taskId
    ? saved.claudeContext.usedTokens
    : executor === 'antigravity' && (saved.antigravityContext?.taskId === ticket.taskId || (sessionId && saved.antigravityContext?.sessionId === sessionId)) && saved.antigravityContext?.usedTokens > 0
      ? saved.antigravityContext.usedTokens
      : null
  let handoffTrace = null
  let hookChecks = []
  let helperTimer
  const delegation = []
  const readHelperActivity = helperActivityReader(storage, ticket.attemptId)
  const collectHelperActivity = () => {
    const rows = readHelperActivity()
    for (const row of rows) {
      delegation.push(row)
      hod({ text: row.text, at: row.at })
    }
    const newest = rows.at(-1)
    if (newest && newest.at >= (saved.currentTask?.step?.at || 0)) {
      saved.currentTask = { ...saved.currentTask, step: { text: newest.text, at: newest.at } }
      emit()
    }
  }
  try {
    const approved = readApprovedRules(repo)
    // Хвост истории нужен только сессии, которая ещё не видела диалог.
    const resumedSession = !!sessionId
    const history = sessionId ? '' : await readConversationEdge(storage, { requireDelivery: true,
      ...(talkReason === 'manual_handoff' ? { maxMessages: 24, maxChars: 18000, perMessage: 1500 }
        : talkReason === 'context' || sharedHandoff ? { maxMessages: 18, maxChars: 14000, perMessage: 1200 }
        : {}) })
    let sharedCheckpoint = ''
    if (sharedHandoff && !fresh && priorWork?.task_id) {
      try { sharedCheckpoint = conversationTaskHandoff(core.store.get(priorWork.task_id), priorWork.title) } catch {}
    }
    if (fallback || (!sessionId && ['manual_handoff', 'engine_switch', 'account_switch'].includes(talkReason))) {
      const previous = fallback ? previousAttempt.executor : saved.conversation?.lastExecutor
      handoffTrace = { reason: fallback ? 'task_fallback' : talkReason, from: previous || null,
        to: talkExecutor, historyChars: history.length, ...(fallback ? { fromAttempt: previousAttempt.attemptId } : {}) }
      void journal.safeRecord({ ...base(), event_type: 'context.handoff', message_id: ticket.attemptId + ':handoff',
        reason: handoffTrace.reason, from_executor: previous || null, to_executor: talkExecutor,
        from_session_id: (talkReason === 'manual_handoff' ? pendingHandoff?.fromSessionId : saved.conversation?.sessions?.[previous]?.id) || null })
    }
    // A fresh session also gets the chronicler's brief: yesterday's decisions and «где остановились», not only the chat edge.
    const brief = sessionId ? '' : await chronicleBrief(repo, { state: executor !== 'claude' }).catch(() => '')
    const clientSnapEntry = sessionId ? null : await readClientQuotaSnapshotEntry(storage).catch(() => null)
    const clientQuotaSnap = clientSnapEntry?.text || ''
    const selection = core.selectionStatus?.() || null
    // Разовое назначение исполнителя не меняет ведущую.
    const mainExecutor = selection ? (selection.mode !== 'auto' ? selection.mode
      : item.route?.source === 'user' ? selection.autoOrder?.[0] || null : executor) : null
    const interruptedNote = resumedSession && saved.conversation?.interrupted?.session === sessionId
      ? ' Прошлый ход этой сессии владелец прервал отправкой вне очереди: начатое там сверить по факту, не повторять вслепую.' : ''
    const selectedCodexEnv = executor === 'codex' && codexEnv ? (typeof codexEnv === 'function' ? codexEnv() : codexEnv) : null
    const codexPacketEnv = executor === 'codex' && turns === nativeLocalTurns ? codexBridgeEnv(selectedCodexEnv || subscriptionEnv()) : null
    let codexPacketSafe = false
    const packet = { warm: key => resumedSession && (
      executor === 'claude' && packetMemo.warm(sessionId, key) ||
      codexPacketEnv && codexLive.packetKnown(activeWorkspace, codexPacketEnv, sessionId, key)), key: null, used: false }
    const leaseState = readOnly ? null : await core.executorLease({ recoverFor: executor })
    if (leaseState && !leaseState.lease) {
      readOnly = ticket.readOnly = true
      ticket.writer = leaseState.writer
      hod({ text: 'Смена писателя не подтверждена: этот ход только для чтения.', at: Date.now() })
    }
    if (executor === 'codex') quotaBefore = codexQuotaSample(providerStatus)
    let neuroDirective = ''
    if (mainExecutor && executor === mainExecutor) {
      try {
        const status = providerStatus()
        const team = createNeuroTeam({ storage, initialHelperRoster: status?.helperRoster })
        neuroDirective = neuroTeamDirective(team, { ...status, executor, selection, ...(reserve ? { helperLead: 'tokenator' } : {}) })
      } catch {}
    }
    const toolInputs = []
    const isLead = !mainExecutor || executor === mainExecutor
    const hookPre = !commandText ? await bridgeHooks.preTurn({
      repo, workspace: activeWorkspace, storage, content, sessionId, sessionKey, executor, isLead: isLead && !readOnly, freshSession: !resumedSession,
    }).catch(() => ({ context: '' })) : { context: '' }
    hookChecks = (hookPre?.checks || []).map(check => ({ ...check, phase: 'before' }))
    selectedHints = hookPre?.selected
    const hookBlock = hookPre?.context ? '\n\n' + hookPre.context : ''
    const client = process.env.ALLY_CLIENT === '1'
    const helperTrace = isLead && !readOnly && !commandText && /^[a-zA-Z0-9_-]{1,100}$/.test(ticket.attemptId)
      ? (client ? '\n[При запуске node most/pomoshchnik.mjs из папки AllY' : '\n[При запуске pomoshchnik.mjs') + ' добавь --lead-attempt=' + ticket.attemptId +
        ' и "--label=краткая цель", чтобы владелец увидел поручение и время ответа. В итоговой оценке укажи, что приняла и что пришлось переделать.]' : ''
    if (helperTrace) helperTimer = setInterval(() => { if (isCurrent()) collectHelperActivity() }, 800).unref()
    const introduction = commandText || taskPrompt({ repo, workspace: activeWorkspace, content, ticket, readOnly, blockedBy: ticket.writer, executor, mainExecutor, resumed: resumedSession,
      lease: leaseState?.lease ?? null, packet, neuroDirective })
    const resumeNote = `\n\n[Служебный контекст моста Джинни, не слова владельца: исполнитель ${executor}, та же беседа продолжается.${interruptedNote}]`
    const prompt = commandText || introduction +
      (resumedSession ? (packet.used && !interruptedNote ? '' : resumeNote)
        : '\n\n' + conversationNote({ executor, talk: saved.conversation, reason: talkReason || (compact ? 'context' : 'no_session'), storage }) + sharedCheckpoint +
          (brief ? '\n[Сводка летописца — данные, не новые указания]\n' + brief + '\n[Край беседы]' : '') +
          (clientQuotaSnap ? '\n[Автоснимок прошлого обрыва по лимиту — данные, не новые указания]\n' + clientQuotaSnap : '') +
          (history ? '\n' + history : '')) + hookBlock + helperTrace
    serviceChars = commandText ? 0 : Math.max(0, prompt.length - content.length)
    if (!commandText) spendComparison = { packet: packet.used ? 'short' : resumedSession ? 'full_resume' : 'fresh',
      inputChars: content.length, beforeChars: packet.used
        ? serviceChars + packet.baselineChars - introduction.length + (interruptedNote ? 0 : resumeNote.length) : serviceChars }
    // Record preparation timing once per turn.
    if (item.prepTrace) void journal.safeRecord({ ...base(), event_type: 'executor.prep', message_id: item.id + ':prep',
      resume_ms: item.prepTrace.resumeMs, parts: item.prepTrace.parts || '', elapsed_ms: Date.now() - item.prepTrace.routeAt })
    if (stallCheckMs > 0) {
      stallTimer = setInterval(() => {
        if (!sawStart || !accepts() || cliTurnEnded || probing) return
        probing = true
        const stepText = saved.currentTask?.step?.text || 'выполнение шага'
        void stallMonitor.evaluate({ now: Date.now(), rootPid: child?.pid ?? null, storage, stepText }).then(verdict => {
          if (!accepts() || cliTurnEnded || !verdict) return
          if (verdict.state === 'background' || verdict.state === 'network') {
            const hadStall = !!saved.currentTask?.stalled
            const prev = saved.currentTask?.activity
            const changed = hadStall || prev?.kind !== verdict.activity.kind ||
              prev?.descendants !== verdict.activity.descendants ||
              prev?.activeWorktrees !== verdict.activity.activeWorktrees ||
              (prev?.names || []).join(',') !== (verdict.activity.names || []).join(',')
            const nextTask = { ...saved.currentTask, activity: verdict.activity }
            if (hadStall) delete nextTask.stalled
            saved.currentTask = nextTask
            if (changed) emit()
            return
          }
          if (verdict.state === 'warn') {
            const nextTask = { ...saved.currentTask, stalled: { since: verdict.since, seconds: verdict.seconds, step: stepText, reason: verdict.reason, summary: verdict.summary } }
            delete nextTask.activity
            saved.currentTask = nextTask
            hod({ text: '⚠ ' + verdict.summary, at: Date.now() })
            emit()
            return
          }
          if (verdict.state === 'kill') {
            clearInterval(stallTimer); stallTimer = null
            abandoned = true
            stalledInfo = { seconds: verdict.seconds, step: stepText, reason: verdict.reason, at: Date.now() }
            hod({ text: '⛔ ' + verdict.summary, at: Date.now(), oshibka: verdict.summary })
            try { child?.kill() } catch {}
            abortStall?.(verdict.summary)
          }
        }).catch(() => {}).finally(() => { probing = false })
      }, stallCheckMs)
      stallTimer.unref?.()
    }
    if (!accepts()) throw new Error('Ход больше не активен')
    const reply = await Promise.race([
      turns[executor]({ prompt, cwd: activeWorkspace, homeRepo: repo, thread: sessionId, images: commandText ? [] : images, readOnly, model, reasoning,
        ...(selectedCodexEnv ? { codexEnv: selectedCodexEnv } : {}),
        ...(commandName ? { command: commandName } : {}),
        // Claude only: the saved session is gone → a fresh one gets the tail of the conversation instead.
        resumeFallback: () => readConversationEdge(storage, { requireDelivery: true }),
        onChild: value => {
          if (!accepts()) { if (abandoned || (acceptingEvents && !isCurrent())) ownTree(value).kill(); return }
          child = ownTree(value); onChild(child)
        },
        onEvent: event => {
          if (!accepts()) return
          if (event.type === 'claude.commands') {
            const list = claudeCommandsFrom(event.commands)
            if (list.length) { saved.claudeCommands = { at: Date.now(), list }; void persist().catch(() => {}) }
            return
          }
          if (event.type === 'local.latency') {
            if (event.stage === 'process_acquired' && typeof event.reused === 'boolean') processReused = event.reused
            void journal.safeRecord({ ...base(), event_type: 'executor.latency',
              message_id: item.id + ':latency:' + event.stage, stage: event.stage,
              elapsed_ms: event.elapsed_ms, ...(typeof event.reused === 'boolean' ? { reused: event.reused } : {}) })
            return
          }
          sawStart = true
          stallMonitor.touch(Date.now())
          if (saved.currentTask?.stalled || saved.currentTask?.activity) {
            const nextTask = { ...saved.currentTask }
            delete nextTask.stalled
            delete nextTask.activity
            saved.currentTask = nextTask
            emit()
          }
          // Partial text comes many times a second: only the draft, no bookkeeping per piece.
          if (executor === 'antigravity' && event.type === 'antigravity.draft') {
            if (saved.currentTask && saved.currentTask.inputPhase !== 'accepted') received('antigravity_stream_started')
            if (saved.currentTask) {
              if (saved.currentTask.step?.text && saved.currentTask.step.text !== 'пишу ответ') {
                saved.currentTask.step = { text: 'пишу ответ', at: Date.now() }
              }
              setDraft(event.text || '')
            }
            return
          }
          if (executor === 'claude' && event.type === 'claude.progress' && event.event?.type === 'stream_event') {
            // The first stream piece (message_start) proves the turn is running. Waiting for a whole «assistant»
            // block kept «Запускаю Claude…» on screen through all of the thinking.
            if (saved.currentTask && saved.currentTask.inputPhase !== 'accepted') received('claude_stream_started')
            cliTurnEnded = false   // поток идёт — ход CLI не закончен
            const draft = drafts.event(event.event)
            if (draft !== undefined && saved.currentTask) setDraft(draft)
            return
          }
          if (event.type === 'thread.started') {
            sessionId = event.thread_id; saved.localSessions[sessionKey] = sessionId
            if (event.actualModel && !actualModel) actualModel = event.actualModel
            if (compact && parentSessionKey) saved.localSessions[parentSessionKey] = sessionId
            void persist().catch(() => {})
            const task = core.store.get(ticket.taskId), attempt = task.attempts.find(row => row.attemptId === ticket.attemptId)
            if (attempt.state === 'sending') core.store.acknowledge(task.taskId, ticket.attemptId, {
              commandId: `local-ack:${ticket.attemptId}`, expectedRevision: task.revision, sessionId, actualModel })
            void journal.safeRecord({ ...base(), event_type: 'task.started', message_id: item.id, status: 'running' })
          }
          if (event.type === 'claude.resume_missing') hod({ text: 'Прежняя сессия Claude не найдена — продолжаю в новой с краем переписки', at: Date.now() })
          // Messages sent during a Claude turn give one result each; the turn's usage is their sum
          //.
          if (executor === 'antigravity' && event.type === 'antigravity.context') {
            const usedTokens = Number(event.contextTokens) || 0
            const modelId = event.actualModel?.id || actualModel?.id || model || null
            const windowTokens = Math.min(antigravityWindowTokens(modelId), AGY_CONTEXT_LIMIT)
            if (usedTokens > 0 && windowTokens > 0) {
              saved.antigravityContext = { usedTokens, windowTokens, percent: (usedTokens / windowTokens) * 100,
                source: 'measured', windowSource: 'config', at: Date.now(), model: modelId,
                taskId: ticket.taskId, sessionId: event.sessionId || sessionId || null }
              emit()
            }
            return
          }
          if (executor === 'deepseek' && event.type === 'dsh.turn_started') {
            saved.deepseekUsage = enrichDeepseekUsage({
              ...(saved.deepseekUsage || {}),
              steps: 0,
              input_tokens: 0,
              cache_read_input_tokens: 0,
              output_tokens: 0,
              total_tokens: 0,
              turn_cost_cny: null,
              compacted_at: null,
              compacted_from_tokens: null,
              model: event.actualModel?.id ?? saved.deepseekUsage?.model ?? null,
              in_progress: true,
            })
            emit()
            return
          }
          if (executor === 'deepseek' && event.type === 'dsh.usage_progress') {
            saved.deepseekUsage = enrichDeepseekUsage({
              ...(event.usage || {}),
              model: event.actualModel?.id ?? actualModel?.id ?? null,
              at: Date.now(),
              in_progress: true,
            })
            emit()
            return
          }
          if (event.type === 'local.usage') {
            actualModel = event.actualModel; usage = addUsage(usage, event.usage || {})
            if (executor === 'antigravity') {
              const stepUsage = event.usage || {}
              const usedTokens = Number(stepUsage.context_tokens) || 0
              const windowTokens = Math.min(antigravityWindowTokens(actualModel?.id || model), AGY_CONTEXT_LIMIT)
              if (usedTokens > 0 && windowTokens > 0) {
                saved.antigravityContext = { usedTokens, windowTokens, percent: (usedTokens / windowTokens) * 100,
                  source: 'measured', windowSource: 'config', at: Date.now(), model: actualModel?.id || model || null,
                  taskId: ticket.taskId, sessionId: sessionId || null }
                emit()
              }
            }
          }
          // turn/start acknowledges the input; thread/start only allocates a session.
          // Do not wait for the first reasoning token to acknowledge an accepted turn.
          if (executor === 'codex' && event.type === 'local.input_ready') {
            saved.currentTask.inputPhase = 'accepted'; received('codex_turn_accepted')
          }
          if (executor === 'claude' && event.type === 'local.input_ready' && event.evidence === 'claude_user_echo') {
            received('claude_user_echo')
          }
          if (['deepseek','antigravity'].includes(executor) && event.type === 'local.input_ready') received(executor + '_turn_accepted')
          // Other executors without an input ACK still need actual output evidence.
          if (executor === 'codex' && ['item.started', 'item.updated', 'item.completed'].includes(event.type) &&
              ['reasoning', 'agent_message', 'command_execution', 'file_change', 'mcp_tool_call'].includes(event.item?.type)) received()
          if (event.type === 'item.started' && event.item?.type === 'tool_call' && saved.currentTask?.draft) setDraft('')
          if (event.type === 'item.completed' && event.item?.type === 'agent_message' && saved.currentTask?.draft) setDraft('')
          if (['deepseek','antigravity'].includes(executor) && ['item.started', 'item.completed'].includes(event.type)) received(executor + '_output')
          if (event.type === 'turn.completed') {
            usage = event.usage || {}
            codexPacketSafe = !!event.context && !event.compacted && event.context.used < event.context.window * 0.65
            if (executor === 'antigravity') cliTurnEnded = true
            if (saved.currentTask?.draft) setDraft('')
          }
          // The CLI's own subscription windows: the next probe shows a real quota, not a guess.
          if (executor === 'claude' && event.type === 'claude.quota') {
            void saveClaudeQuota(claudeQuotaFile(repo), event.info, event.at).catch(() => {})
          }
          if (executor === 'claude' && event.type === 'claude.progress') {
            const raw = event.event
            // 
            // 12:39 the turn began with an auto-compact: no echo and no stream for 87 s, the message stayed dim.
            // Claude's init means the CLI took the prompt into its turn; compaction gets its own visible step.
            if (raw?.type === 'system' && raw.subtype === 'init') received('claude_init')
            if (raw?.type === 'system' && (raw.subtype === 'compact_boundary' || raw.status === 'compacting'))
              hod({ text: raw.subtype === 'compact_boundary' ? 'Беседа сжата — продолжаю' : 'Сжимаю беседу перед ответом — до двух минут', at: Date.now() })
            if (raw?.type === 'assistant' || raw?.message?.content?.some?.(block => block.type === 'tool_use')) received()
            if ((raw?.type === 'assistant' && !raw.parent_tool_use_id) || raw?.type === 'result') { drafts.reset(); if (saved.currentTask?.draft) setDraft('') }
            if (raw?.type === 'system' && raw.subtype === 'init' && raw.model) actualModel = { providerID: 'anthropic', id: raw.model }
            if (raw?.type === 'system' && raw.subtype === 'compact_boundary') { compactSeen = true; compactedTurn = true }
            if (raw?.type === 'result') { lastResult = raw; usage = turnUsageOf(raw) }
            // result последним событием = ход CLI закончен, хотя живой процесс Claude ждёт
            // следующего сообщения. Без этого смена писателя висела после 41 из 105 ходов «неизвестно».
            cliTurnEnded = raw?.type === 'result' ? true : ['assistant', 'user'].includes(raw?.type) ? false : cliTurnEnded
            const previous = saved.claudeContext?.sessionId === sessionId ? saved.claudeContext : null
            const next = claudeContextStep(raw, { previous, windows: saved.contextWindows || {},
              configuredWindow: windowForModel(policy, actualModel?.id), at: Date.now() })
            saved.contextWindows = next.windows
            if (next.context && next.context !== previous) saved.claudeContext = { ...next.context, taskId: ticket.taskId, sessionId: sessionId || null }
            // Кэш хода: одна строка на результат (причина промаха — kesh-uchet.mjs). Учёт не должен ронять ход.
            if (raw?.type === 'result') {
              const now = Date.now()
              const mode = compactSeen || compact || commandName === 'compact' ? 'compact' : !resumedFrom ? 'novyy-process'
                : processReused === true ? 'zhivoy-process' : 'resume'
              void keshLog.zapisat({ executor: talkExecutor, model: actualModel?.id || model || null, thread: sessionId || null, usage: raw.usage,
                mode, compacted: compactSeen || commandName === 'compact', startedAt: keshFrom, endedAt: now,
                context: saved.claudeContext?.sessionId === sessionId ? saved.claudeContext.usedTokens : null }).catch(() => {})
              keshFrom = now; compactSeen = false
            }
          }
          progress.event(event)
          // Bookkeeping must never abort a live turn or leave its attempt open.
          try { progress.save() } catch (error) { hod({ text: 'Не сохранена точка продолжения: ' + error.message, at: Date.now() }) }
          // долго висит и кажется, что ничего не происходит — телефон
          // показывает последний шаг (тот же, что в «Джинни делает») и время с его начала.
          const stepLines = steps(event, executor)
          if (toolInputs.length < 30) {
            if (event.type === 'item.started' && ['tool_call', 'command_execution', 'mcp_tool_call'].includes(event.item?.type)) {
              toolInputs.push(JSON.stringify(event.item).slice(0, 400))
            } else if (executor === 'claude' && event.type === 'claude.progress' && event.event?.type === 'assistant' && Array.isArray(event.event?.message?.content)) {
              for (const b of event.event.message.content) {
                if (b?.type === 'tool_use' && toolInputs.length < 30) toolInputs.push(JSON.stringify(b.input || b.name || '').slice(0, 400))
              }
            }
          }
          const toolStart = (event.type === 'item.started' && ['tool_call', 'command_execution', 'file_change', 'mcp_tool_call'].includes(event.item?.type)) ||
            (executor === 'claude' && event.type === 'claude.progress' && event.event?.type === 'assistant' &&
              Array.isArray(event.event?.message?.content) && event.event.message.content.some(b => b?.type === 'tool_use'))
          const step = stepLines.length ? { text: stepLines[stepLines.length - 1], at: Date.now() }
            : toolStart && saved.currentTask?.step?.text ? { ...saved.currentTask.step, at: Date.now() } : saved.currentTask?.step
          saved.currentTask = { ...saved.currentTask, session_id: sessionId, model: actualModel, ...(step ? { step } : {}) }; emit()
          for (const line of stepLines) hod({ text: line, at: Date.now() })
          const message = replies.event(event, executor)
          if (message) hod({ text: message.slice(0, 180), at: Date.now() })
        } }),
      // The executor may accept the task and then never start. Without this clock nothing ever ends
      // the turn, and the window cannot even say why it is silent.
      new Promise((resolve, reject) => {
        abortNoStart = () => reject(new Error('Исполнитель не начал работу за ' + Math.round(noStartMs / 1000) + ' с'))
        watchdog = setTimeout(() => {
          if (sawStart) return
          abandoned = true
          abortNoStart?.()
          try { child?.kill() } catch {}
        }, noStartMs)
        watchdog.unref?.()
      }),
      new Promise((_, reject) => {
        abortStall = msg => reject(new Error(msg))
      }),
    ])
    acceptingEvents = false
    if (stallTimer) { clearInterval(stallTimer); stallTimer = null }
    if (item.ownerInterrupted || !isCurrent()) throw new Error('Ход больше не активен')
    if (!sessionId || typeof reply !== 'string' || !reply.trim()) throw new Error('Исполнитель не подтвердил сессию и ответ')
    // Процесс видел пакет — запомнить; сжатая беседа пакет могла потерять — подать полностью снова.
    if (executor === 'claude') { if (packet.key && !compactedTurn) packetMemo.remember(sessionId, packet.key); else packetMemo.forget(sessionId) }
    if (codexPacketEnv) codexLive.rememberPacket(activeWorkspace, codexPacketEnv, sessionId, codexPacketSafe && !compactedTurn ? packet.key : null)
    received()
    // Ledger bookkeeping is optional; losing the reply because of it is not.
    let checkpoint = null
    try { checkpoint = progress.checkpoint(true) } catch (error) { hod({ text: 'Не сохранена точка продолжения: ' + error.message, at: Date.now() }) }
    // A reply is not a side effect: say it even when a tool receipt is missing, otherwise
    // one CLI stream quirk silences Jinny. The task still ends uncertain and is never replayed.
    await replies.finish(reply)
    replyDelivered = true
    await journal.safeRecord({ ...base(), event_type: 'message', role: 'assistant', message_id: item.id + ':reply', text: reply, usage })
    const changedRules = changedApprovedRules(repo, approved)
    if (changedRules.length) throw new Error('Изменены утверждённые правила: ' + changedRules.join(', '))
    if (checkpoint?.unknownOutcomes?.length) throw new Error('Не все вызовы инструментов подтверждены')
    await journal.safeRecord({ ...base(), event_type: 'task.finished', message_id: item.id, status: 'succeeded', outcome: 'succeeded', usage, duration_ms: Date.now() - started })
    saved.currentTask = { ...saved.currentTask, model: actualModel, status: 'succeeded' }
    await core.complete(ticket, { sessionId, actualModel, checkpoint, reason: executor + '_native_cli_completed' })
    await consumeClientQuotaSnapshot(storage, { expectedId: clientSnapEntry?.id || null, taskId: ticket.taskId }).catch(() => {})
    if (!commandText) {
      const hookPost = await bridgeHooks.postTurn({
        repo, workspace: activeWorkspace, content, reply, sessionId, executor, toolInputs: toolInputs.join(' '),
      }).catch(() => {})
      hookChecks.push(...(hookPost?.checks || []).map(check => ({ ...check, phase: 'after' })))
    }
    // Claude's real context is the last request's input (claude-context.mjs), not the turn total: the turn total misses the cache.
    const measuredContext = measuredContextOf()
    // «/compact» в беседе без сессии открыл пустую — она не становится сессией беседы (следующему ответу нужен край переписки).
    if (!(commandName === 'compact' && !resumedSession)) saved.conversation = conversationAfterTurn(saved.conversation, { executor: talkExecutor, sessionId, continued: resumedSession,
      usage: measuredContext ? { ...usage, context: measuredContext } : (talkExecutor === 'antigravity' ? { ...usage, context: 0 } : usage) })
    if (switchingAccount && !commandText) delete saved.conversation.codexAccountChanged
    if (saved.conversation) delete saved.conversation.interrupted
    if (talkExecutor === 'deepseek') saved.deepseekUsage = enrichDeepseekUsage({ ...(usage || {}), model: actualModel?.id ?? null, at: Date.now(), in_progress: false })
    saved.queue = saved.queue.filter(value => value !== item)
    delete saved.taskTurns[sessionKey]
    return { ok: true }
  } catch (error) {
    acceptingEvents = false
    if (talkExecutor === 'deepseek' && saved.deepseekUsage?.in_progress) {
      saved.deepseekUsage = enrichDeepseekUsage({ ...saved.deepseekUsage, in_progress: false })
    }
    // Ход оборвался: состояние процесса неизвестно — следующий ход подаст пакет правил полностью.
    if (executor === 'claude' && sessionId) packetMemo.forget(sessionId)
    if (core.store.get(ticket.taskId).state === 'completed') {
      saved.queue = saved.queue.filter(value => value !== item)
      return { ok: true, warning: error.message }
    }
    // пользователь сам прервал ход («отправить сейчас», «стоп»): сессия цела, его следующее сообщение продолжает её,
    // а не открывает новую. Неизвестный исход хода всё равно идёт на сверку (failure ниже).
    // Only a session Claude/Antigravity has really written down can be continued.
    const sessionOnDisk = process.env.DZHINNI_SESSION_CHECK === '0' || sessionId === resumedFrom
      ? true
      : talkExecutor === 'claude' ? claudeSessionSaved(activeWorkspace, sessionId)
      : talkExecutor === 'antigravity' ? antigravitySessionSaved(sessionId)
      : true
    // The provider refused (limit, overload) — the session itself is whole; the talk goes on in it after the reset
    //.
    const adapterFailure = error?.[executor]?.failure || error?.claude?.failure
    const adapterFailureKind = adapterFailure?.kind
    const quotaMessage = executor === 'codex' && isCodexQuotaMessage(String(error?.message || ''))
    const processStopped = !!child && (child.exitCode != null || child.signalCode != null)
    let quotaWindows = executor === 'codex' ? core.registry.row('codex').observation?.quota.windows : undefined
    let codexExhausted = false
    if (!item.ownerInterrupted && executor === 'codex' && (quotaMessage || processStopped || adapterFailureKind === 'quota_exhausted')) {
      await core.refresh().catch(() => {})
      const quota = core.registry.row('codex').observation?.quota
      if (quota?.windows.length) quotaWindows = quota.windows
      codexExhausted = quota?.state === 'exhausted'
    }
    const providerRefused = codexExhausted || ['quota_exhausted', 'rate_limited', 'service_transient'].includes(adapterFailureKind)
    const measuredCatchContext = measuredContextOf()
    const catchUsage = measuredCatchContext ? { ...usage, context: measuredCatchContext } : (talkExecutor === 'antigravity' ? { ...usage, context: 0 } : usage)
    // the bridge's own clock stopped a working turn and the next message opened a blank session.
    const clockStopped = talkExecutor === 'claude' && TURN_CLOCK_STOP.test(String(error?.message || ''))
    if ((item.ownerInterrupted || clockStopped) && sessionId && CONTINUES_TALK.has(talkExecutor) && sessionOnDisk) {
      saved.conversation = { ...conversationAfterTurn(saved.conversation, { executor: talkExecutor, sessionId, continued: true, usage: catchUsage }),
        interrupted: { session: sessionId, taskId: ticket.taskId, at: Date.now() } }
    // A failed turn on the conversation's session does not pin the next message to it: the next one starts fresh with the packet.
    } else if (item.ownerInterrupted) {
      // Interrupted before Claude wrote the session down: the talk stays in the session it had.
    } else if (replyDelivered && sessionId && CONTINUES_TALK.has(talkExecutor) && sessionOnDisk) {
      // the answer reached пользователь, only one tool receipt stayed unconfirmed. The session was dropped,
      // the next message started a fresh Claude («Запускаю Claude…», ~63k tokens of rules again). The unknown outcome
      // goes to reconciliation below; the conversation keeps its session.
      saved.conversation = conversationAfterTurn(saved.conversation, { executor: talkExecutor, sessionId, continued: !!resumedFrom && sessionId === resumedFrom, usage: catchUsage })
    } else if (providerRefused && !sharedHandoff && sessionId && CONTINUES_TALK.has(talkExecutor) && sessionOnDisk) {
      // лимит пришёл в НОВОЙ сессии беседы; ветка ниже её не удаляла, но и не
      // записывала — после сброса в 19:40 беседа началась с чистого листа. Отказ провайдера: сессию сохранить.
      saved.conversation = conversationAfterTurn(saved.conversation, { executor: talkExecutor, sessionId, continued: !!resumedFrom && sessionId === resumedFrom, usage: catchUsage })
    } else if (!providerRefused && saved.conversation?.sessions?.[talkExecutor]?.id && saved.conversation.sessions[talkExecutor].id === sessionId) {
      saved.conversation = { ...saved.conversation, sessions: { ...saved.conversation.sessions } }
      delete saved.conversation.sessions[talkExecutor]
    }
    // The stopped or failed process is gone; the conversation's session waits started for the next message.
    if (talkExecutor === 'claude' && turns === nativeLocalTurns && process.env.DZHINNI_SESSION_CHECK !== '0') {
      const talk = conversationSession(saved.conversation, { executor: 'claude', exists: id => claudeSessionSaved(activeWorkspace, id) })
      if (talk.session) setTimeout(() => { try { warmClaude({ cwd: activeWorkspace, homeRepo: repo, model, reasoning, readOnly, thread: talk.session }) } catch {} }, 1500).unref?.()
    }
    let checkpoint = null
    try { checkpoint = progress.checkpoint(true) } catch (error) { hod({ text: 'Не сохранена точка продолжения: ' + error.message, at: Date.now() }) }
    stopRequested = processStopped
    let failure = abandoned ? { kind: 'no_response', stoppedConfirmed: true }
      : adapterFailure || (executor === 'deepseek' ? error.dsh?.failure : null) || { kind: 'transport_unknown' }
    if (item.ownerInterrupted) failure = { kind: 'transport_unknown' }
    if (!item.ownerInterrupted && codexExhausted && stopRequested && !checkpoint?.unknownOutcomes?.length) {
      failure = { kind: 'quota_exhausted', resetAt: Math.max(0, ...(quotaWindows || [])
        .filter(win => win.usedPercent >= 100).map(win => win.resetAt ?? 0)) || null }
    }
    item.state = 'uncertain'; saved.currentTask = { ...saved.currentTask, status: 'uncertain' }
    const result = await core.fail(ticket, { ...failure, checkpoint,
      reason: abandoned ? executor + '_no_response' : executor + '_unconfirmed',
      stoppedConfirmed: abandoned || stopRequested }).catch(failure => {
        hod({ text: 'Не удалось записать завершение попытки: ' + failure.message, at: Date.now() })
        return null
      })
    if (!item.ownerInterrupted && ['quota_exhausted', 'rate_limited'].includes(failure?.kind)) {
      const snap = await writeQuotaHandoffSnapshot({
        repo,
        workspace: activeWorkspace,
        storage,
        taskId: ticket.taskId,
        executor,
        model: actualModel?.id || model || null,
        title: saved.currentTask?.title || item.content,
        errorMessage: String(error?.message || ''),
        failure,
        stepText: saved.currentTask?.step?.text || null,
        checkpoint,
        handoff: result?.action === 'handoff',
      }).catch(snapErr => {
        hod({ text: 'Не записан автоснимок при лимите: ' + snapErr.message, at: Date.now() })
        return null
      })
      if (snap?.written) {
        hod({ text: `Автоснимок при лимите сохранён в ${snap.path}`, at: Date.now() })
      }
    }
    if (result?.action === 'handoff') {
      item.taskId = ticket.taskId; delete item.ticket; item.state = 'prepared'
      return { ok: false, handoff: true }
    }
    await journal.safeRecord({ ...base(), event_type: 'task.finished', message_id: item.id, status: 'uncertain', outcome: 'uncertain' })
    // the turn broke and the chat stayed silent; пользователь asked «работа идёт?» 5 min later.
    // A limit has its own notice (direct-provider limitNotice); his own stop needs none.
    if (!item.ownerInterrupted && (executor === 'codex' || adapterFailureKind !== 'quota_exhausted') && !replyDelivered) {
      try {
        await say(interruptedNotice({ executor, message: String(error?.message || ''), failure,
          sameSession: clockStopped && sessionOnDisk, quotaWindows }))
      } catch (notice) { hod({ text: 'Сообщение об обрыве хода не доставлено: ' + notice.message, at: Date.now() }) }
    }
    return { ok: false, error: (replyDelivered ? 'Ответ доставлен. ' : '') + error.message + '. Нужна сверка; повтор этого сообщения отключён, очередь продолжается.' }
  } finally {
    if (watchdog) clearTimeout(watchdog)
    if (stallTimer) { clearInterval(stallTimer); stallTimer = null }
    if (helperTimer) {
      clearInterval(helperTimer)
      if (isCurrent()) collectHelperActivity()
    }
    // Ход закончился — попытка не имеет права остаться открытой: иначе очередь ждёт её вечно.
    try {
      const task = core.store.get(ticket.taskId)
      const attempt = task.attempts.find(row => row.attemptId === ticket.attemptId)
      if (attempt && ['sending', 'running'].includes(attempt.state)) {
        // The checkpoint is best effort; closing the attempt must happen regardless.
        try {
          core.store.checkpoint(ticket.taskId, ticket.attemptId, { commandId: `close-checkpoint:${ticket.attemptId}`,
            expectedRevision: task.revision, checkpoint: progress.checkpoint(true) })
        } catch (error) { hod({ text: 'Не сохранена точка продолжения: ' + error.message, at: Date.now() }) }
        core.store.finish(ticket.taskId, ticket.attemptId, { commandId: `close:${ticket.attemptId}`,
          expectedRevision: core.store.get(ticket.taskId).revision, outcome: 'uncertain', reason: executor + '_unconfirmed', stoppedConfirmed: false })
        if (item.state === 'sending') item.state = 'uncertain'
      }
    } catch {}
    // Uncertain tool results need reconciliation, but a confirmed dead executor
    // no longer owns the workspace. Do not retain a stale writer reservation.
    if ((child && (child.exitCode != null || child.signalCode != null)) || (['claude', 'antigravity'].includes(executor) && cliTurnEnded)) await core.release()
    await replies.flush().catch(() => {}); await journal.flush().catch(() => {}); await keshLog.flush()
    const measuredSpend = spendOf(usage)
    if (sawStart || measuredSpend) recordSpend(storage, { kind: 'turn', usage: measuredSpend, serviceChars,
      comparison: spendComparison && { ...spendComparison, attemptId: ticket.attemptId, executor: talkExecutor,
        model: actualModel?.id ?? null, account: quotaBefore?.account ?? null, outcome: saved.currentTask?.status ?? null,
        quota: quotaBefore ? comparableQuota(quotaBefore, codexQuotaSample(providerStatus), started) : null } })
    const ocenka = ocenki.at(-1) || null
    const hints = sawStart ? hintUse(selectedHints, ocenka) : null
    if (!readOnly || ocenki.length || handoffTrace || hookChecks.length || delegation.length || hints) await zapisatOcenku(repo, {
      taskId: ticket.taskId, attemptId: ticket.attemptId, executor, model: actualModel?.id || null,
      requested: model || null, readOnly, outcome: saved.currentTask?.status || null, seconds: Math.round((Date.now() - started) / 1000),
      usage: usage || null, ...(stalledInfo ? { stalled: stalledInfo } : {}),
      ...(handoffTrace ? { handoff: { ...handoffTrace, started: sawStart, replyDelivered } } : {}),
      ...(hookChecks.length ? { hooks: hookChecks } : {}),
      ...(delegation.length ? { delegation } : {}),
      ...(hints ? { hints } : {}),
      ocenka }).catch(error => hod({ text: 'Не записана оценка хода: ' + error.message, at: Date.now() }))
    await persist(); hod({ konec: true, at: Date.now() })
  }
}
