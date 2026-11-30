// Main Jinny control plane. Only native subscription CLIs (Codex, Claude Code); no server/API of other engines.
import { mkdir, readFile, writeFile, rename, appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { runLocalTask, nativeLocalTurns } from './local-task-runner.mjs'
import { routeTask, DIRECT_EXECUTORS, ASSIGN_PREFIX, normalizeAssignedExecutor } from './task-router.mjs'
import { eligibility } from '../core/availability-policy.mjs'
import { taskBoardSnapshot, orderedQueue } from './task-board.mjs'
import { defaultContextPolicy, normalizeContextPolicy } from './context-policy.mjs'
import { defaultExecutorSettings, normalizeExecutorSettings, executorCatalog } from './executor-settings.mjs'
import { AGY_DEFAULT_MODEL, AGY_CONTEXT_LIMIT, antigravityWindowTokens, readAntigravitySessionContext, resolveAntigravityModel, closeAntigravity } from './antigravity-cli.mjs'
import { loadCachedModelCatalog, refreshModelCatalog } from './model-catalog.mjs'
import { claimBridgeGeneration } from './bridge-owner.mjs'
import { isTokenator, tokenatorKey } from './tokenator.mjs'
import { createNeuroTeam } from './neuro-team.mjs'
import { onLateClaude } from './claude-turn.mjs'
import { splitOcenka } from './ocenki.mjs'
import { quotaNotice, resetTime } from './turn-notice.mjs'
import { parseCommand, commandList } from './komandy-claude.mjs'
import { tekstHod } from './tekst-hod.mjs'
import { limitJustSaid } from './local-replies.mjs'
import { prune as pruneSverka } from './sverka-arhiv.mjs'
import { codexCompact } from './codex-compact.mjs'
import { dshCompact } from './dsh-compact.mjs'
import { enrichDeepseekUsage } from './dsh-context.mjs'
import { evaluateCompactionLatch, recordCompactionOutcome, withCompactionDeadline } from './compaction-latch.mjs'
import { createCodexAccounts } from './codex-accounts.mjs'
import { helperRoster } from './helper-policy.mjs'
import { quotaMetadata, consumeCodexReset } from './executor-probes.mjs'
import { createWorkspaceStore } from './workspace-store.mjs'
import { createProviderActions } from './direct-provider-actions.mjs'
import { chronicleBridge, chronicleOutbox } from './chronicle-bridge.mjs'

import { providerStatus } from './direct-provider-status.mjs'

export async function directProvider(options) {
  const { generation, release } = await claimBridgeGeneration(options.storage)
  let ownedCore = null
  const closeStorage = async () => {
    try { await options.closeReplies?.() } finally {
      try { ownedCore?.close() } finally { await release() }
    }
  }
  try {
    await options.recoverReplies?.()
    ownedCore = options.createCore?.() ?? null
    const provider = await createDirectProvider({ ...options, core: ownedCore ?? options.core, generation })
    let closing
    return { ...provider, close: () => closing ||= (async () => {
      try { await provider.close() } finally {
        await closeStorage()
      }
    })() }
  } catch (error) {
    await closeStorage()
    throw error
  }
}

async function createDirectProvider({ repo, storage, core, generation, workspace = null, parked = [], push = () => {}, say, hod = () => {},
  turns = nativeLocalTurns, compactTurn = codexCompact, dshCompactTurn = dshCompact, pollMs = 2000, quotaPollMs = 60000, reconnectMs = 5000, onReceived = null, stallProbe = null,
  recordChronicle = turns === nativeLocalTurns ? chronicleBridge({ root: repo, engine: 'dzhinni' }).record : null,
  accountQuota = turns === nativeLocalTurns ? quotaMetadata : null, liveQuotaPollMs = 30000 }) {
  if (!core) throw new Error('Прямым исполнителям требуется TaskCore')
  // Пауза исполнителя (механизм остался общим). Живой мост берёт
  // список из most/parked.json (server.mjs). Исполнитель на паузе не виден в окне, задачи не получает;
  // код, вход и настройки модели целы. Вернуть — убрать имя из parked.json и перезапустить мост.
  const PARKED = new Set(parked)
  const ACTIVE = DIRECT_EXECUTORS.filter(id => !PARKED.has(id))
  // a parked engine was still probed before turns (17 s per turn). It is not checked at all now.
  if (Array.isArray(core.enabledExecutors)) core.enabledExecutors = core.enabledExecutors.filter(id => !PARKED.has(id))
  // Ручной выбор исполнителя на паузе держал бы очередь вечно — переводим на «Авто».
  if (PARKED.has(core.selection?.options?.().preference)) await core.selection.save({ mode: 'auto' })
  await mkdir(storage, { recursive: true })
  const file = join(storage, 'engine.json')
  let saved = { queue: [], localSessions: {}, currentTask: null }
  try { saved = { ...saved, ...JSON.parse(await readFile(file, 'utf8')) } }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  if (!Array.isArray(saved.queue)) throw new Error('Повреждена очередь Джинни')
  saved.receipts ||= {}
  saved.chroniclePending ||= {}
  saved.compactionLatches ||= {}
  const currentTokensFor = exec => {
    if (exec === 'deepseek') return saved.deepseekUsage?.context_tokens ?? saved.conversation?.sessions?.deepseek?.context ?? null
    if (exec === 'antigravity') return saved.antigravityContext?.usedTokens ?? saved.conversation?.sessions?.antigravity?.context ?? null
    if (exec === 'claude') return saved.claudeContext?.usedTokens ?? null
    return null
  }
  // Older files have no policy: defaults reproduce the previous turn cap (3).
  let policyMissing = saved.contextPolicy === undefined
  try { saved.contextPolicy = normalizeContextPolicy(saved.contextPolicy) }
  catch { saved.contextPolicy = defaultContextPolicy(); policyMissing = true }
  // Load cached CLI model catalog before normalizing saved executor settings.
  if (turns === nativeLocalTurns) loadCachedModelCatalog(storage)
  let settingsMissing = saved.executorSettings === undefined
  try { saved.executorSettings = normalizeExecutorSettings(saved.executorSettings, defaultExecutorSettings()) }
  catch { saved.executorSettings = defaultExecutorSettings(); settingsMissing = true }
  const codexAccounts = createCodexAccounts({
    storage,
    repo,
    quotaFn: accountQuota,
    resetFn: turns === nativeLocalTurns ? consumeCodexReset : null,
    onUpdate: () => { if (!closed) emit() }
  })
  const helpers = helperRoster(storage)
  const workspaceStore = workspace || createWorkspaceStore({ home: repo, storage })
  let codexSwitching = false, workspaceSwitching = false
  const agyModel = () => resolveAntigravityModel(saved.executorSettings?.antigravity?.model || AGY_DEFAULT_MODEL, saved.executorSettings?.antigravity?.reasoning)
  const codexEnv = turns === nativeLocalTurns ? () => codexAccounts.activeEnv() : undefined
  if (core.probes && typeof core.probes === 'object') core.probes = { ...core.probes, agyModel, ...(codexEnv ? { codexEnv } : {}) }
  else if (core.probes === undefined) core.probes = { agyModel, ...(codexEnv ? { codexEnv } : {}) }
  let expediting = false, reordering = false, stopping = false, steering = null
  let writes = Promise.resolve(), refreshing = null, dispatching = false, busy = false, closed = false, child = null, job = null
  let dispatchDone = null, liveQuotaRefresh = null
  let draining = false, drainTimer = null
  let reconnectTimer = null, reconnectAttempts = 0
  function clearReconnect() { if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }; reconnectAttempts = 0 }
  function scheduleReconnect(resetAt = null) {
    if (closed || reconnectTimer) return
    const mult = [1, 3, 6, 12][Math.min(reconnectAttempts, 3)]
    const untilReset = resetAt > Date.now() ? resetAt - Date.now() : Infinity
    const delay = Math.max(20, Math.min(60000, reconnectMs * mult, untilReset))
    reconnectAttempts++
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null
      if (closed) return
      if (!busy && !draining && !dispatching && !compacting && !steering && !codexSwitching) {
        await refresh()
        if (!closed && !busy) void pump()
      }
    }, delay)
    reconnectTimer.unref?.()
  }
  const receiptPending = new Set()
  let activeTaskId = null
  // в лимит стрелка «отправить сейчас» мигала — признак зависел от короткой проверки очереди
  // (dispatching, раз в 2 с). Теперь: пока выбранный исполнитель стоит в лимите, стрелки нет вовсе (отправка
  // ничего не даст, очередь уйдёт сама после сброса); в остальное время проверка очереди стрелку не гасит.
  let quotaWait = false
  let compactSaving = null, compactStoreUnknown = false, compacting = false, compactJob = null
  const scheduledCompaction = () => Object.values(saved.contextCompactionRequests || {}).find(row =>
    ['native', 'handoff'].includes(row.mode) && row.state === 'scheduled')
  const isActive = () => busy || dispatching || compacting || !!compactSaving || expediting || reordering || stopping || !!steering || codexSwitching || workspaceSwitching || receiptPending.size > 0
  const codexCompactionEligibility = () => eligibility(core.registry.row('codex'), { preference: 'codex' })
  // Drain blocks new turns in pump. An existing turn may still accept follow-ups.
  const canSteer = () => busy && !paused && !stopping && !expediting && !closed &&
    executor !== 'antigravity' &&
    !Object.values(saved.contextCompactionRequests || {}).some(row => row.taskId === activeTaskId && row.state !== 'completed') && child?.canSteer === true && typeof child.steer === 'function'
  function attach(input, parent) {
    core.store.attachInput(input.taskId, parent.taskId, parent.ticket.attemptId, {
      commandId: `attach:${input.id}:${parent.ticket.attemptId}`, expectedRevision: core.store.get(input.taskId).revision })
    input.parentId = parent.id; input.state = 'sending'
  }
  function finishInput(input, outcome, notAccepted = false) {
    core.store.finishInput(input.taskId, { outcome, notAccepted,
      commandId: `input-finish:${input.id}:${core.store.get(input.taskId).revision}`,
      expectedRevision: core.store.get(input.taskId).revision })
    input.state = outcome === 'queued' ? 'prepared' : outcome
    if (outcome === 'queued') { delete input.parentId; input.liveRejected = true }
  }
  // error is what the window shows; paused is the only state that stops the queue.
  // An uncertain turn must never replay its own message, but later messages are independent.
  // Исполнитель ушедшего движка в старом engine.json не считается текущим.
  let executor = ACTIVE.includes(saved.directExecutor) ? saved.directExecutor : null, error = '', waiting = '', paused = false
  // What the current (or next) turn is allowed to do, and whose shift explains a read-only turn.
  let readOnly = false, writer = null, shift = null
  const persist = () => {
    saved.directExecutor = executor
    const text = JSON.stringify(saved, null, 2)
    writes = writes.catch(() => {}).then(async () => { await writeFile(file + '.tmp', text); await rename(file + '.tmp', file) })
    return writes
  }
  const chronicle = chronicleOutbox({ pending: saved.chroniclePending, record: recordChronicle, committed: () => writes, persist,
    onError: error => console.error('Летописец: запись будет повторена', error.message) })
  function stageChronicle(id, type, fields = {}) {
    chronicle.put({
      engine: 'dzhinni', event_type: type, message_id: id, session_id: 'dzhinni-chat',
      task_id: saved.receipts[id]?.taskId, occurred_at: new Date().toISOString(), ...fields,
    })
  }
  function stageDelivery(input, sessionId, model) {
    const at = saved.receipts[input.id].receivedAt
    stageChronicle(input.id, 'message', {
      engine: executor, role: 'user', source: 'dzhinni-chat', text: input.chronicleText ?? input.content,
      attachments: [...(input.files || []), ...(input.chronicleLocalFiles || [])],
      model, occurred_at: new Date(at).toISOString(), ...(sessionId && { session_id: sessionId }),
    })
  }
  if (policyMissing || settingsMissing) void persist()
  // Delivery may have reached an old or killed process. Never migrate it by replay.
  // Recovery stays in needsReview and the task journal, not in the conversation's global error.
  for (const item of [...saved.queue]) {
    const task = core.store.get(item.taskId)
    // SQLite is committed before engine.json. A stale "prepared" snapshot is not
    // permission to replay a delivery already claimed by a previous process.
    if (task.state === 'completed') {
      saved.queue = saved.queue.filter(value => value !== item)
      continue
    }
    const open = task.attempts.find(attempt => ['prepared', 'sending', 'running', 'uncertain'].includes(attempt.state))
    if (open) {
      if (open.state !== 'uncertain') await core.fail({ taskId: task.taskId,
        attemptId: open.attemptId, executor: open.executor }, { kind: 'transport_unknown',
        stoppedConfirmed: false, reason: 'direct_restart_requires_reconciliation' })
      if (item.state !== 'parked') item.state = 'uncertain'
      if (!saved.receipts[item.id]?.receivedAt) stageChronicle(item.id, 'message.delivery_unknown')
      continue
    }
    // SQLite commits before the queue snapshot; recover linked inputs from its durable record.
    if (!task.attempts.length && core.store.events(item.taskId).some(event => event.kind === 'input.attached')) {
      if (task.state === 'completed') { saved.queue = saved.queue.filter(value => value !== item); continue }
      if (task.state === 'queued') { item.state = 'prepared'; delete item.parentId; item.liveRejected = true; continue }
      if (task.state === 'running') finishInput(item, 'uncertain')
      if (item.state === 'parked') continue
      item.state = 'uncertain'
      continue
    }
    if (['prepared', 'parked', 'uncertain'].includes(item.state)) continue
    item.state = 'uncertain'
    if (item.ticket) await core.fail(item.ticket, { kind: 'transport_unknown', stoppedConfirmed: false,
      reason: 'direct_restart_requires_reconciliation' }).catch(() => {})
  }
  // старое «неизвестно» — в архив рядом, хвосты завершённых задач — прочь.
  for(const row of Object.values(saved.contextCompactionRequests || {})) {
    if((row.mode==='native' || row.mode==='handoff') && row.state==='running') row.state='unknown'
    if(row.mode!=='native' && row.mode!=='handoff') row.state='cancelled'
  }
  const pruned = pruneSverka(saved, { taskInfo: id => core.store.get(id) })
  if (pruned.archived.length) await appendFile(join(storage, 'engine-arhiv.jsonl'),
    pruned.archived.map(item => JSON.stringify(item) + '\n').join(''))
  const agySessionId = saved.conversation?.sessions?.antigravity?.id
  if (agySessionId) {
    const liveAgy = readAntigravitySessionContext(agySessionId, { model: agyModel() })
    if (liveAgy?.contextTokens > 0) {
      const agyWin = Math.min(antigravityWindowTokens(agyModel()), AGY_CONTEXT_LIMIT)
      saved.antigravityContext = { usedTokens: liveAgy.contextTokens, windowTokens: agyWin, percent: (liveAgy.contextTokens / agyWin) * 100,
        source: 'measured', windowSource: 'config', at: null, model: agyModel(),
        taskId: saved.antigravityContext?.taskId || null, sessionId: agySessionId }
      saved.conversation.sessions.antigravity.context = liveAgy.contextTokens
    } else if (saved.antigravityContext?.usedTokens > antigravityWindowTokens(agyModel())) {
      saved.antigravityContext = null
    }
  } else if (saved.antigravityContext?.usedTokens > antigravityWindowTokens(agyModel())) {
    saved.antigravityContext = null
  }
  await persist()
  // A successful Claude session may answer later when its background work finishes.
  if (say && turns === nativeLocalTurns) onLateClaude(({ text, session }) => {
    if (closed || !session || session !== saved.conversation?.sessions?.claude?.id) return
    const clean = splitOcenka(text).text
    if (clean) void Promise.resolve(say(clean, 'claude')).catch(() => {})
  })
  const status = () => providerStatus({
    core, ACTIVE, saved, executor, agyModel, busy, currentTokensFor, codexCompactionEligibility,
    codexCompactionWait, codexAccounts, activeTaskId, generation, storage, draining, dispatching,
    compacting, compactSaving, expediting, reordering, stopping, steering, codexSwitching,
    workspaceSwitching, quotaWait, paused, error, waiting, PARKED, compactStoreUnknown,
    canSteer, readOnly, writer, shift, helpers, workspaceStore,
  })
  const emit = () => { push('provider', status()); if (canSteer()) void steerPending() }
  function steerPending() {
    if (steering || !canSteer() || reordering) return steering
    const parent = saved.queue.find(value => value.state === 'sending' && !value.parentId)
    // an old message waiting since the limit (11:15, not tied to this turn) stood first in the queue,
    // and the live check looked only at the first one — пользователь's message to the running turn waited behind it.
    // Like the terminal: a message written to THIS turn goes into it, whatever older items wait for their own turn.
    // «/compact» и другие команды в идущий ход не подмешиваются: им нужен свой ход (komandy-claude.mjs).
    const input = saved.queue.find(value => value.state === 'prepared' && !receiptPending.has(value.id) && !value.liveRejected && !value.flushBatch &&
      !value.assigned && !value.command && value.continueOf === activeTaskId)
    if (!parent || !input || !['auto', executor].includes(core.selectionStatus().mode)) return null
    const control = child
    attach(input, parent)
    steering = (async () => {
      await persist()
      try {
        const result = await control.steer(input)
        if (result?.accepted === false) finishInput(input, 'queued', true)
        else if (result?.accepted === true) {
          saved.receipts[input.id].receivedAt = Date.now()
          saved.receipts[input.id].state = 'steered'; onReceived?.(input.id, saved.receipts[input.id].receivedAt)
          stageDelivery(input, saved.currentTask?.session_id, saved.currentTask?.model)
        } else throw new Error('Нет подтверждения приёма сообщения')
      } catch (failure) {
        finishInput(input, 'uncertain')
        stageChronicle(input.id, 'message.delivery_unknown')
        error = 'Не подтверждена доставка сообщения во время работы; повтор отключён. ' + failure.message
      }
      await persist()
    })().catch(failure => { paused = true; error = 'Не сохранена доставка: ' + failure.message })
      .finally(() => { steering = null; emit() })
    return steering
  }
  async function refresh(background = false) {
    if (!refreshing) refreshing = Promise.all([
      core.refresh(background),
      accountQuota ? Promise.resolve(liveQuotaRefresh).then(() => codexAccounts.probeAll()).catch(() => null) : null
    ]).catch(failure => { waiting = 'Не удалось проверить доступность: ' + failure.message })
      .finally(() => { refreshing = null; emit() })
    return refreshing
  }
  // модель агрегатора (OpenRouter) у Claude Code не зависит от подписки Anthropic —
  // её вход, лимиты и блоки по квоте к такому ходу не относятся (ключ и пакет свои).
  // reserveRoute: запасной ход через Агрегатор уже выбран — на время резерва ядро видит Claude Code доступным.
  let reserveRoute = false
  function viaTokenator(row) {
    // Исполнитель на паузе для ядра «без сведений» → не доступен, задачи ему не идут.
    if (PARKED.has(row.executor)) return { ...row, observation: null }
    if (row.executor !== 'claude' || !row.observation) return row
    if (!reserveRoute && !isTokenator(saved.executorSettings.claude?.model)) return row
    return { ...row, blocks: [], observation: { ...row.observation, observedAt: Date.now(), service: 'available',
      auth: 'authenticated', modelAvailable: true, quota: { state: 'unknown', windows: [] } } }
  }
  // One lens for both the bridge's own route and TaskCore's controller decision.
  core.registry.view = viaTokenator
  function paidAllowed(slot) {
    try { return createNeuroTeam({ storage, initialHelperRoster: helpers.snapshot() }).canLaunch(slot) } catch { return false }
  }
  // Первый круг: собственное решение по задаче на основе свежего статуса подчинённых.
  // Неизвестные возможности (например, глубина рассуждений) сюда не подаются.
  function routeFor(item) {
    const rows = core.registry.list().filter(row => ACTIVE.includes(row.executor))
    // Claude Code enters Auto only after a live check; an explicit owner choice is enough on its own.
    const { claudeVerified, preference: mode, order } = core.selection.options()
    const preference = item.assigned ?? mode
    const excludedPaid = new Set()
    const candidates = rows.map(row => {
      const verdict = eligibility(row, { images: (item.images ?? []).length > 0, now: Date.now(), preference, claudeVerified })
      const paidSlot = row.executor === 'claude' && isTokenator(saved.executorSettings.claude?.model) ? 'tokenator' : row.executor
      if (mode === 'auto' && ['deepseek', 'tokenator'].includes(paidSlot) && !paidAllowed(paidSlot)) excludedPaid.add(row.executor)
      const paidDisabled = preference === 'auto' && excludedPaid.has(row.executor)
      return { executor: row.executor, ...(paidDisabled ? { ...verdict, eligible: false, reason: 'paid_share_disabled' } : verdict),
        observation: row.observation ?? null }
    })
    const route = routeTask({ content: item.content, images: item.images ?? [], candidates,
      preference: mode, assigned: item.assigned ?? undefined, order: ACTIVE })
    if (route.executor) return route
    return reserveFor(item, route, candidates, preference) ??
      (excludedPaid.size ? { ...route, fallbackOrder: order.filter(id => !excludedPaid.has(id)) } : route)
  }
  // Запасной: в «Авто» нет ни одного доступного по ПОДТВЕРЖДЁННОЙ причине (лимиты, вход,
  // бюджет) → ход берёт Claude Code на модели агрегатора (OpenRouter). Устаревшие сведения — не повод: ядро их обновит.
  const UNKNOWN = ['status_stale', 'status_unknown', 'refresh_required']
  function reserveFor(item, route, candidates, preference) {
    if (preference !== 'auto' || route.source !== 'jinny' || !candidates.length) return null
    if (!paidAllowed('tokenator')) return null
    if (candidates.some(row => UNKNOWN.includes(row.reason))) return null
    if ((item.images ?? []).length) return null  // картинки через чужую модель не подтверждены
    const claude = core.registry.list().find(row => row.executor === 'claude')
    if (claude?.observation?.service !== 'available') return null  // нужен установленный Claude Code CLI
    const model = saved.executorSettings.tokenator?.model
    if (!isTokenator(model)) return null
    try { tokenatorKey({ repo }) } catch { return null }  // нет ключа агрегатора (OpenRouter) — запаса нет, очередь ждёт
    return { executor: 'claude', source: 'jinny', reserve: true, model, taskType: route.taskType,
      reason: 'запасной: Агрегатор · ' + model.slice('tokenator:'.length) + ' (' +
        candidates.map(row => `${row.executor} — ${row.reason}`).join('; ') + ')' }
  }
  // упёрлись в лимит, в переписку сразу приходит ответ, когда он
  // обновится; сообщения ждут на компьютере и после сброса уходят одним ходом (склейка в pump).
  // Одно уведомление на остановку очереди: ключ — первое ждущее сообщение.
  const QUOTA_REASONS = ['blocked_quota', 'quota_exhausted', 'budget_low']
  function quotaReset(row, now) {
    const times = [...(row.blocks ?? []).filter(block => block.kind === 'quota').map(block => block.until),
      ...(row.observation?.quota?.windows ?? []).filter(win => win.usedPercent >= 100).map(win => win.resetAt)]
      .filter(value => Number.isFinite(value) && value > now)
    return times.length ? Math.max(...times) : null
  }
  function codexCompactionWait() {
    const row = core.registry.row('codex')
    const resetAt = quotaReset(row, Date.now())
    const message = resetAt
      ? `Сжатие запланировано после сброса лимита ${resetTime(resetAt)}. Затем продолжу очередь.`
      : 'Сжатие запланировано. Жду подтверждения доступности Codex, затем продолжу очередь.'
    return { resetAt, message }
  }
  function quotaStall() {
    const now = Date.now(), { claudeVerified, preference } = core.selection?.options?.() || {}
    if (!core.registry?.list) return null
    const rows = core.registry.list().filter(row => ACTIVE.includes(row.executor))
    const checks = rows.map(row => ({ row, verdict: eligibility(row, { now, preference, claudeVerified }) }))
    const relevant = preference === 'auto' ? checks : checks.filter(({ row }) => row.executor === preference)
    if (!relevant.length || relevant.some(({ verdict }) => verdict.eligible)) return null
    const spent = relevant.filter(({ verdict }) => QUOTA_REASONS.includes(verdict.reason))
    if (!spent.length) return null
    return spent.map(({ row }) => ({ executor: row.executor, until: quotaReset(row, now), windows: row.observation?.quota?.windows }))
  }
  async function limitNotice(item) {
    if (saved.limitNotice?.itemId === item.id) return
    const stall = quotaStall()
    if (!stall) return
    saved.limitNotice = { itemId: item.id, at: Date.now() }
    await persist()
    if (limitJustSaid()) return
    try {
      await say(quotaNotice(stall))
    } catch (failure) { hod({ text: 'Уведомление о лимитах не доставлено: ' + failure.message, at: Date.now() }) }
  }
  async function pump() {
    if (closed || draining || busy || compacting || compactSaving || dispatching || paused || expediting || reordering || stopping || steering || codexSwitching || workspaceSwitching) return
    const pendingCompact = scheduledCompaction()
    if(pendingCompact) {
      if (pendingCompact.executor === 'codex' && !codexCompactionEligibility().eligible) {
        scheduleReconnect(codexCompactionWait().resetAt)
        return
      }
      clearReconnect()
      compacting=true
      compactJob=(async()=>{
      const compactExec = pendingCompact.executor
      const beforeTokens = currentTokensFor(compactExec)
      const policyCompactAt = saved.contextPolicy?.compactAt ?? null
      const deadlineMs = Number(process.env.DZHINNI_COMPACT_DEADLINE_MS) || 180000
      try {
        pendingCompact.state='running'; await persist(); emit()
        if(closed) { pendingCompact.state='cancelled'; return }
        if(pendingCompact.mode==='native') {
          if(compactExec==='deepseek') {
            const compactRes=await withCompactionDeadline(() => dshCompactTurn({cwd:workspaceStore.current(),threadId:pendingCompact.sessionId,model:saved.deepseekUsage?.model||saved.executorSettings?.deepseek?.model||null}), { deadlineMs })
            if(!compactRes?.noHistory) {
              const prevTokens=saved.deepseekUsage?.context_tokens??null
              saved.deepseekUsage=enrichDeepseekUsage({...(saved.deepseekUsage||{}),context_tokens:null,last_request:null,percent:null,cache_percent:null,compacted_at:Date.now(),compacted_from_tokens:prevTokens,in_progress:false})
              if(saved.conversation?.sessions?.deepseek?.id===pendingCompact.sessionId) saved.conversation.sessions.deepseek.context=0
              hod({text:'DeepSeek: контекст сжат'+(compactRes?.summaryText?' ('+compactRes.summaryText+')':''),at:Date.now()})
            } else {
              hod({text:'DeepSeek: сжимать пока нечего (история ещё короткая)',at:Date.now()})
            }
            const outcome = recordCompactionOutcome({ sessionId: pendingCompact.sessionId, beforeTokens, afterTokens: compactRes?.noHistory ? beforeTokens : (compactRes?.afterTokens ?? 0), noHistory: !!compactRes?.noHistory, policyCompactAt })
            if (outcome.latch) saved.compactionLatches[compactExec] = outcome.latch
            else delete saved.compactionLatches[compactExec]
          } else {
            const compactRes = await withCompactionDeadline(() => compactTurn({cwd:workspaceStore.current(),threadId:pendingCompact.sessionId,env:codexEnv?.()}), { deadlineMs })
            const outcome = recordCompactionOutcome({ sessionId: pendingCompact.sessionId, beforeTokens, afterTokens: compactRes?.afterTokens ?? null, noHistory: !!compactRes?.noHistory, policyCompactAt })
            if (outcome.latch) saved.compactionLatches[compactExec] = outcome.latch
            else delete saved.compactionLatches[compactExec]
          }
        } else {
          for(const [k, v] of Object.entries(saved.localSessions || {})) {
            if(k.startsWith('antigravity:') && v === pendingCompact.sessionId) delete saved.localSessions[k]
          }
          saved.conversation ||= { sessions: {} }
          saved.conversation.sessions ||= {}
          const prevAgy = saved.conversation.sessions.antigravity || {}
          saved.conversation.sessions.antigravity = {
            ...prevAgy,
            id: pendingCompact.sessionId,
            context: 0,
            handoffRequested: { fromSessionId: pendingCompact.sessionId, at: Date.now() },
          }
          saved.antigravityContext = null
          delete saved.compactionLatches.antigravity
          hod({ text: 'Antigravity: подготовлена новая сессия с переносом контекста текущей беседы', at: Date.now() })
        }
        pendingCompact.state='completed'; pendingCompact.completedAt=Date.now()
        if (compactExec === 'codex' && !closed && saved.queue.some(item => item.state === 'prepared') &&
            !codexCompactionEligibility().eligible) await refresh()
      } catch(failure) {
        pendingCompact.state='unknown'; pendingCompact.error=String(failure.message).slice(0,180)
        saved.compactionLatches[compactExec] = recordCompactionOutcome({ sessionId: pendingCompact.sessionId, beforeTokens, error: failure, timedOut: failure?.timedOut === true || failure?.code === 'COMPACTION_TIMEOUT', policyCompactAt }).latch
      }
      finally { try { await persist() } catch { compactStoreUnknown=true }; compacting=false; emit() }
      })()
      await compactJob; compactJob=null
      if(!closed) void pump()
      return
    }
    const prepared = saved.queue.filter(value => value.state === 'prepared' && !receiptPending.has(value.id))
    if (!prepared.length) { clearReconnect(); return }
    // Сообщение с картинкой при несовместимом исполнителе (images_unsupported) не должно вечно запирать
    // обычные текстовые сообщения за собой.
    const firstRoute = prepared[0].images?.length ? routeFor(prepared[0]) : null
    const imageBlockedHead = !!firstRoute && !firstRoute.executor && /images_unsupported|картинки/.test(firstRoute.reason || '')
    const item = (imageBlockedHead && prepared.find(value => !(value.images?.length) && routeFor(value).executor)) || prepared[0]
    // накопленное в очереди (лимиты кончились, ход шёл) уходит ОДНИМ ходом —
    // нейросеть читает всё, что он писал, и продолжает, как в терминале. Раньше склейка была только после «стоп».
    const inputs = [item]
    let length = item.content.length, images = item.images?.length || 0
    for (const next of prepared.slice(prepared.indexOf(item) + 1)) {
      const sameBatch = item.flushBatch ? next.flushBatch === item.flushBatch
        : !next.flushBatch && (next.continueOf ?? null) === (item.continueOf ?? null)
      if (!sameBatch || next.assigned !== item.assigned || item.command || next.command ||
          length + next.content.length > 100000 || images + (next.images?.length || 0) > 20) break
      // Не приклеивать сообщение с картинкой к текстовому, если картинки не поддерживает текущий исполнитель.
      if (next.images?.length && !images && !routeFor({ ...item, images: next.images }).executor) break
      inputs.push(next); length += next.content.length; images += next.images?.length || 0
    }
    dispatching = true
    let finishDispatch
    dispatchDone = new Promise(resolve => { finishDispatch = resolve })
    try {
      const route = routeFor({ ...item, content: inputs.map(value => value.content).join('\n\n'), images: inputs.flatMap(value => value.images || []) })
      // Старый маршрут (особенно запасной) не должен пережить новое решение: модель хода берётся из него.
      item.route = route.executor ? route : null
      if (route.executor) {
        hod({ text: 'Маршрут: ' + route.executor + ' — ' + route.reason, at: Date.now() })
      }
      reserveRoute = route.reserve === true
      let ticket
      const resumeAt = Date.now()
      try { ticket = await core.resume(item.taskId, route) } finally { reserveRoute = false }
      item.prepTrace = { routeAt: resumeAt, resumeMs: Date.now() - resumeAt,
        parts: (core.timing || []).slice(1).map((at, i) => at - core.timing[i]).join('/') }
      if (ticket.action !== 'dispatch') {
        readOnly = false; writer = null
        waiting = !route.executor && route.reason
          ? route.reason + (route.action ? ' ' + route.action : '')
          : ticket.reason === 'writer_busy'
          ? 'Рабочую папку держит ' + (ticket.writer?.agent || ticket.owner || 'другой исполнитель') + '. Сообщение сохранено.'
          : ticket.reason === 'manual_executor_unavailable' ? 'Выбранный исполнитель недоступен. Сообщение сохранено.'
          : ticket.reason === 'no_eligible_executor' ? 'Нет доступного исполнителя: все подключённые нейросети заняты или без лимитов. Сообщение сохранено.'
          : ticket.reason === 'reconcile_required' ? 'Предыдущий ход не подтверждён: нужна сверка, автоматического повтора нет.'
          : ticket.reason === 'active_attempt_elsewhere' ? 'Предыдущая попытка не закрыта в журнале: нужна сверка. Сообщение сохранено.'
          : 'Задача ожидает доступного исполнителя или сверки предыдущей попытки.'
        const stall = quotaStall()
        quotaWait = !!stall
        if (!/images_unsupported|картинки/.test(route.reason || '') && !['images_unsupported', 'reconcile_required', 'active_attempt_elsewhere', 'writer_busy'].includes(ticket.reason)) {
          const resets = (stall ?? []).map(row => row.until).filter(Number.isFinite)
          scheduleReconnect(resets.length ? Math.min(...resets) : null)
        }
        await limitNotice(item)
        emit(); return
      }
      clearReconnect()
      quotaWait = false
      if (!ACTIVE.includes(ticket.executor)) throw new Error('Выбран неподключённый исполнитель')
      item.ticket = ticket; item.state = 'sending'; executor = ticket.executor; busy = true; activeTaskId = ticket.taskId
      for (const input of inputs.slice(1)) attach(input, item)
      let dAt = Date.now(); for (const inp of inputs) onReceived?.(inp.id, dAt++, { provisional: true })
      // A previous uncertain task remains in needsReview, not in the active turn's error.
      error = ''
      readOnly = ticket.readOnly === true; writer = ticket.writer ?? null
      waiting = readOnly ? 'Рабочую папку держит ' + (writer?.agent || 'другая смена') + ': этот ход только чтением, без записи.'
        : ''
      // черновик оборванного хода лежал в engine.json и мелькал на телефоне в начале нового.
      if (saved.currentTask?.draft) delete saved.currentTask.draft
      await persist(); emit()
      const turnExecutor = executor
      let replyNo = 0
      const isCurrent = () => !closed && activeTaskId === ticket.taskId && item.ticket?.attemptId === ticket.attemptId
      job = runLocalTask({ repo, workspace: workspaceStore.current(), storage, core, item, saved, persist, inputs, codexEnv: turns === nativeLocalTurns ? () => codexAccounts.activeEnv() : null,
        say: text => {
          if (!isCurrent() || item.ownerInterrupted) throw new Error('Ход больше не активен')
          return say(text, turnExecutor, {
            responseId: `${generation}:${ticket.attemptId}:${++replyNo}`,
            replyTo: [...new Set([item.id, ...inputs.map(input => input.id), ...saved.queue.filter(input => input.parentId === item.id && input.state === 'sending').map(input => input.id)])],
          })
        }, hod, emit, turns, onReceived, onDelivery: stageDelivery, isCurrent, providerStatus: status,
        ...(stallProbe ? { stallProbe } : {}),
        onChild: value => { child = value } }).then(async result => {
        await steering
        for (const input of saved.queue.filter(value => value.parentId === item.id && value.state === 'sending')) {
          finishInput(input, result.ok ? 'completed' : result.handoff ? 'queued' : 'uncertain', !!result.handoff)
          if (result.ok) saved.queue = saved.queue.filter(value => value !== input)
        }
        error = result.ok || result.handoff ? '' : result.error
        // The turn is over: an old "folder is busy" line must not outlive it.
        readOnly = false; writer = null
        if (result.handoff) waiting = 'Исполнитель не начал работу — передаю сохранённую задачу другому.'
        else waiting = ''
      }).catch(failure => { item.state = 'uncertain'; error = 'Нужна сверка: ' + failure.message })
        .finally(async () => {
          for (const input of inputs) {
            if (input.state === 'uncertain' && !saved.receipts[input.id]?.receivedAt) stageChronicle(input.id, 'message.delivery_unknown')
          }
          busy = false; activeTaskId = null; child = null; job = null
          await persist().catch(failure => { error = 'Не сохранено состояние: ' + failure.message })
          emit(); if (!closed) void pump()
        })
    } catch (failure) {
      // Could not even reserve the dispatch: stop and let the owner clear it explicitly.
      paused = true; error = 'Задача сохранена; отправка требует проверки: ' + failure.message; emit()
    } finally { dispatching = false; finishDispatch(); dispatchDone = null }
  }
  function delivery(messageId) {
    const receipt = saved.receipts[messageId]
    if (!receipt) return null
    const item = saved.queue.find(value => value.id === messageId)
    return { state: receipt.receivedAt ? 'received' : 'computer', receivedAt: receipt.receivedAt || null,
      receivedEvidence: receipt.receivedEvidence || null,
      phase: item?.state || 'finished',
      canExpedite: item?.state === 'prepared' && !receipt.receivedAt && !quotaWait && !compacting && !scheduledCompaction() && !expediting && !stopping && !steering }
  }
  async function enqueue(content, images = [], context = {}) {
    if (typeof content !== 'string' || !content.trim()) throw new Error('Пустое сообщение')
    const clientMessageId = context?.clientMessageId
    if (clientMessageId !== undefined && (typeof clientMessageId !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(clientMessageId)))
      throw new Error('Неверный ID сообщения')
    if (context?.sentAt !== undefined && (!Number.isSafeInteger(context.sentAt) || context.sentAt <= 0 || context.sentAt > 8640000000000000))
      throw new Error('Неверное время отправки')
    const id = 'msg_' + (clientMessageId || randomUUID()).replaceAll('-', '')
    const fingerprint = createHash('sha256').update(JSON.stringify([content, images])).digest('hex')
    if (saved.receipts[id]) {
      if (saved.receipts[id].fingerprint !== fingerprint) throw new Error('ID уже принадлежит другому сообщению')
      await writes
      return { ...saved.receipts[id], duplicate: true }
    }
    // Прямое назначение «codex: …» / «claude: …» — директива маршрута, а не часть запроса исполнителю.
    const found = ASSIGN_PREFIX.exec(content)
    const assignedName = found ? normalizeAssignedExecutor(found[1]) : null
    const prefix = assignedName && !PARKED.has(assignedName) ? found : null  // «имя:» исполнителя на паузе — обычный текст
    const text = prefix ? content.replace(ASSIGN_PREFIX, '') : content
    if (!text.trim()) throw new Error('После назначения исполнителя пустой запрос')
    const { task } = core.controller.submit({ requestKey: 'msg:' + id, commandId: 'create:msg:' + id,
      userRequest: text, goal: text.slice(0, 500), acceptance: ['Ответ исполнителя получен'],
      rules: ['coordination/CORE.md', 'CLAUDE.md'], constraints: { paidApiBudget: 0, images: images.length > 0 } })
    // A message sent while a turn runs continues that task's session at its next step;
    // an explicit «codex:»/«claude:» assignment stays a separate task.
    const continueOf = !prefix && busy ? activeTaskId : null
    const command = !prefix && !!parseCommand(text)
    if (context?.deferDispatch) receiptPending.add(id)
    saved.queue.push({ id, taskId: task.taskId, content: text, assigned: prefix ? assignedName : null, images, files: context.files,
      ...(typeof context.chronicleText === 'string' && context.chronicleText !== text && { chronicleText: context.chronicleText }),
      ...(context.chronicleLocalFiles?.length && { chronicleLocalFiles: context.chronicleLocalFiles }),
      state: 'prepared', continueOf, ...(command ? { command: true } : {}) })
    const acceptedAt = Date.now()
    saved.receipts[id] = { messageId: id, clientMessageId: clientMessageId || null, taskId: task.taskId,
      sentAt: context?.sentAt ?? acceptedAt, acceptedAt,
      fingerprint, state: 'queued', receivedAt: null }
    stageChronicle(id, 'message.accepted', { occurred_at: new Date(acceptedAt).toISOString() })
    stageChronicle(id, 'message.stored', {
      role: 'user', source: 'dzhinni-chat', occurred_at: new Date(acceptedAt).toISOString(),
      text: context.chronicleText ?? text,
      attachments: [...(context.files || []), ...(context.chronicleLocalFiles || [])],
    })
    await persist()
    if (!context?.deferDispatch) { emit(); void pump() }
    return { ...saved.receipts[id] }
  }
  const taskBoard = () => ({ ...taskBoardSnapshot(saved, core.store, dispatching || expediting || reordering || stopping || !!steering), paused, waiting })
  async function reorderTasks(messageIds, revision) {
    if (dispatching || expediting || reordering || stopping || steering) throw new Error('Очередь сейчас меняется. Обнови список.')
    const previous = saved.queue.filter(item => item.state === 'prepared').map(item => item.id)
    const reordered = orderedQueue(saved.queue, messageIds, revision)
    reordering = true
    try {
      saved.queue = reordered
      await persist()
    } catch (failure) {
      const rank = new Map(previous.map((id, index) => [id, index]))
      const rest = saved.queue.filter(item => item.state === 'prepared' && rank.has(item.id))
        .sort((a, b) => rank.get(a.id) - rank.get(b.id))
      saved.queue = saved.queue.map(item => item.state === 'prepared' && rank.has(item.id) ? rest.shift() : item)
      paused = true; error = 'Порядок не сохранён. Очередь приостановлена; нужна сверка.'
      await persist().catch(() => {})
      throw new Error(error, { cause: failure })
    } finally { reordering = false; emit() }
    return taskBoard()
  }
  async function expedite(messageId, { interrupt = false } = {}) {
    if (draining) throw new Error('Мост перезапускается, сообщение уйдёт сразу после перезапуска')
    if (compacting || scheduledCompaction()) {
      throw new Error('Сообщение сохранено и уйдёт после сжатия контекста')
    }
    // The queue check (dispatching) and child attach (busy && !child) are short: wait them out instead of answering 409.
    for (let waited = 0; dispatching && waited < 10000; waited += 100) await new Promise(done => setTimeout(done, 100))
    for (let waited = 0; !closed && !draining && busy && !child && waited < 5000; waited += 100) await new Promise(done => setTimeout(done, 100))
    if (draining) throw new Error('Мост перезапускается, сообщение уйдёт сразу после перезапуска')
    if (quotaWait) throw new Error('Лимит выбранной нейросети ещё не обновился: сообщение уйдёт само сразу после сброса')
    if (dispatching || reordering || !delivery(messageId)?.canExpedite) throw new Error('Сообщение уже отправлено или сейчас недоступно')
    if (busy && !interrupt) throw new Error('Нужно подтвердить остановку текущего ответа')
    if (busy && !child) throw new Error('Исполнитель ещё запускается. Попробуй через несколько секунд')
    expediting = true
    try {
      const item = saved.queue.find(value => value.id === messageId)
      // Never overlap writers: the runner must finish and release its shift before pump can dispatch.
      if (busy) {
        const running = job
        const active = saved.queue.find(value => value.state === 'sending')
        if (active) active.ownerInterrupted = true
        if (child.kill() === false) {
          if (active) delete active.ownerInterrupted
          throw new Error('Не удалось остановить текущий ответ')
        }
        await running
      }
      saved.queue = [item, ...saved.queue.filter(value => value !== item)]
      paused = false
      await persist(); emit()
      return { ok: true, messageId }
    } finally { expediting = false; if (!closed) void pump() }
  }
  async function cancelTask(messageId) {
    if (dispatching || expediting || reordering || stopping || steering) throw new Error('Очередь сейчас меняется. Попробуй через секунду.')
    const item = saved.queue.find(value => value.id === messageId && value.state === 'prepared')
    if (!item) throw new Error('Сообщение уже выполняется или не найдено в очереди')
    saved.queue = saved.queue.filter(value => value !== item)
    receiptPending.delete(messageId)
    if (saved.receipts[messageId]) saved.receipts[messageId].state = 'cancelled'
    stageChronicle(messageId, 'message.cancelled')
    if (!saved.queue.some(value => value.state === 'prepared')) waiting = ''
    await persist(); emit(); if (!closed && !busy) void pump()
    return { ok: true, messageId }
  }
  async function settings(data) {
    const hasMode = data?.mode !== undefined, hasPolicy = data?.contextPolicy !== undefined
    const hasExecutors = data?.executorSettings !== undefined
    if ((hasMode || hasExecutors) && codexSwitching) throw new Error('Сначала дождись переключения аккаунта Codex')
    if (!hasMode && !hasPolicy && !hasExecutors) throw new Error('Нет изменений: Выбери исполнителя, модель или порог контекста')
    if (hasMode && !['auto', ...DIRECT_EXECUTORS].includes(data.mode)) throw new Error('Выбери Авто, Codex, Claude Code, DeepSeek Harness или Antigravity')
    // исполнитель на паузе (parked.json) вручную не выбирается — ход ушёл бы
    // в выключенный движок. Вернуть — убрать имя из parked.json, как и прежде.
    if (hasMode && PARKED.has(data.mode)) throw new Error(`Исполнитель ${data.mode} на паузе (parked.json) — выбери Авто или другого исполнителя`)
    // Validate every part before applying any of them: a rejected model must not keep a new threshold.
    const policy = hasPolicy ? normalizeContextPolicy(data.contextPolicy, saved.contextPolicy) : saved.contextPolicy
    const executors = hasExecutors ? normalizeExecutorSettings(data.executorSettings, saved.executorSettings) : saved.executorSettings
    const prevAgyModel = agyModel()
    if (hasMode) await core.setSelection(data.mode)
    saved.contextPolicy = policy; saved.executorSettings = executors
    await persist(); emit()
    if (prevAgyModel !== agyModel()) void refresh().then(() => { if (!busy && !closed) void pump() })
    else if (!busy) void pump()
    return status()
  }
  // Список для «/» в окне и на телефоне: свои команды Джинни + присланные Claude (komandy-claude.mjs).
  const commands = () => ({ at: saved.claudeCommands?.at || null,
    list: commandList(saved.claudeCommands?.list, { executor: core.selectionStatus?.()?.mode || 'auto' }) })
  // Тихий текстовый ход для летописца: та же маршрутизация, что у хода пользователя, без переписки.
  const tekst = turns === nativeLocalTurns ? tekstHod({ repo, storage, route: () => routeFor({ content: '', images: [] }),
    settings: () => saved.executorSettings }) : null
  async function checkLogin() { await refresh(); if (!busy) void pump(); return status() }
  async function retry() {
    // Explicit owner action: clear the pause and continue the queue. Unknown messages
    // are never re-sent; only the messages prepared after them are dispatched.
    if (!busy) { paused = false; error = '' }
    await refresh(); if (!busy) void pump(); return status()
  }
  async function stop() {
    if (stopping || expediting || reordering) throw new Error('Остановка уже выполняется или очередь меняется')
    if (!busy) throw new Error('Сейчас нечего останавливать')
    if (!child || !job) throw new Error('Исполнитель ещё запускается. Попробуй через несколько секунд')
    stopping = true
    const running = job, process = child
    const active = saved.queue.find(value => value.state === 'sending' && !value.parentId)
    try {
      if (active) active.ownerInterrupted = true
      if (process.kill() === false) {
        if (active) delete active.ownerInterrupted
        throw new Error('Не удалось остановить текущий ответ')
      }
      await running
      if (process.exitCode == null && process.signalCode == null) throw new Error('Остановка исполнителя не подтверждена')
      const batch = randomUUID()
      for (const input of saved.queue.filter(value => value.state === 'prepared')) input.flushBatch = batch
      paused = false
      await persist()
    } catch (failure) {
      paused = true; error = failure.message
      throw failure
    } finally { stopping = false; emit() }
    await pump()
    return status()
  }
  const actions = createProviderActions({
    repo, core, saved, ACTIVE, turns, nativeLocalTurns,
    codexAccounts, helpers, workspaceStore, agyModel,
    isClosed: () => closed,
    getBusy: () => busy, getDispatching: () => dispatching, getCompacting: () => compacting,
    getCompactSaving: () => compactSaving, setCompactSaving: v => { compactSaving = v },
    getCompactStoreUnknown: () => compactStoreUnknown, setCompactStoreUnknown: v => { compactStoreUnknown = v },
    getExpediting: () => expediting, getReordering: () => reordering, getStopping: () => stopping, getSteering: () => steering,
    getCodexSwitching: () => codexSwitching, setCodexSwitching: v => { codexSwitching = v },
    getWorkspaceSwitching: () => workspaceSwitching, setWorkspaceSwitching: v => { workspaceSwitching = v },
    getDraining: () => draining, setDraining: v => { draining = v },
    getDrainTimer: () => drainTimer, setDrainTimer: v => { drainTimer = v },
    getRefreshing: () => refreshing, getWrites: () => writes, getDispatchDone: () => dispatchDone,
    getActiveTaskId: () => activeTaskId, getExecutor: () => executor,
    setWaiting: v => { waiting = v }, setReadOnly: v => { readOnly = v }, setWriter: v => { writer = v },
    getShift: () => shift, setShift: v => { shift = v },
    currentTokensFor, isActive, clearReconnect, persist, emit, refresh, pump, hod, status,
  })
  // This interval runs ordinary code only. No task means no model invocation.
  const timer = setInterval(() => { if (!closed) { void chronicle.flush(); void pump() } }, pollMs); timer.unref()
  // Refresh subscription metadata, never invoke a model just to update the phone's limits.
  const quotaTimer = setInterval(() => {
    if (!closed && !busy && !liveQuotaRefresh && !dispatching && !compacting && !steering && !codexSwitching && !saved.queue.some(row => row.state === 'prepared')) void refresh(true)
  }, quotaPollMs); quotaTimer.unref()
  const liveQuotaTimer = accountQuota ? setInterval(() => {
    if (closed || !busy || executor !== 'codex' || refreshing || liveQuotaRefresh) return
    liveQuotaRefresh = codexAccounts.probeActive().catch(() => {}).finally(() => { liveQuotaRefresh = null })
  }, liveQuotaPollMs) : null
  liveQuotaTimer?.unref()
  if (turns === nativeLocalTurns && process.env.DZHINNI_NO_MODEL_DISCOVERY !== '1') {
    void refreshModelCatalog({ storage, onUpdate: () => { if (!closed) emit() } }).catch(() => {})
  }
  void refresh().then(() => { actions.warmStartup() })
  return { status, storage, enqueue, dispatchQueued: messageId => { receiptPending.delete(messageId); emit(); void pump() }, delivery, expedite, cancelTask, taskBoard, reorderTasks,
    compactContext: actions.compactContext, compactStatus: actions.compactStatus, drain: actions.drain, commands, tekst, settings, checkLogin, retry,
    feedback: actions.feedback, shiftState: actions.shiftInfo, releaseShift: actions.releaseShift, stop,
    codexAccountAction: actions.codexAccountAction, setHelper: actions.setHelper, setWorkspace: actions.setWorkspace, workspaceStore,
    permission: async () => { throw new Error('Разрешения определяются настройками native CLI') },
    login: () => ({ ...status(), error: 'Вход выполняется штатной командой Codex или Claude Code на ноутбуке.' }),
    close: async () => {
      closed = true
      clearTimeout(drainTimer); drainTimer = null; clearReconnect(); clearInterval(timer); clearInterval(quotaTimer); clearInterval(liveQuotaTimer)
      codexAccounts.close(); child?.kill()
      if (turns === nativeLocalTurns) closeAntigravity()
      await dispatchDone
      await job?.catch(() => {}); await compactJob?.catch(() => {}); await refreshing?.catch(() => {}); await liveQuotaRefresh
      await chronicle.wait(); await writes.catch(() => {})
    } }
}
