// Provider actions extracted from direct-provider.mjs: compaction, Codex accounts, workspace, drain, shift and warmup.
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

export function queuedMessage(item) {
  const content = String(item.content || '')
  const attachmentBlock = /(?:^|\n\n)Вложения из окна \(открой их Read\):\n/
  const [text, tail] = content.split(attachmentBlock, 2)
  // Prepared messages from older bridges only carry uploaded names in the prompt.
  const files = item.files ?? (tail || '').split('\n').slice(0, 20)
    .map(line => /[\\/](\d{8}-\d{6}-\d+-[^\\/]+)$/.exec(line)?.[1]).filter(Boolean)
  return { id: item.id, text: text.split('\n\nЛокальные файлы,')[0].slice(0, 280), files }
}

export function claudeAutoCompactTokens(model) {
  try {
    const table = JSON.parse(readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8')).modelSettings || {}
    const id = typeof model === 'string' ? model.replace(/\[.*\]$/, '') : model?.id
    const value = table[id]?.autoCompactWindow
    if (Number.isSafeInteger(value) && value > 0) return value
    const values = [...new Set(Object.values(table).map(row => row?.autoCompactWindow).filter(n => Number.isSafeInteger(n) && n > 0))]
    return values.length === 1 ? values[0] : null
  } catch { return null }
}
import { evaluateCompactionLatch } from './compaction-latch.mjs'
import { saveCompactRequest } from './manual-compact-store.mjs'
import { chronicleBridge } from './chronicle-bridge.mjs'
import { configuredHelperRoster } from './helper-policy.mjs'
import { switchWorkspaceSessions } from './workspace-store.mjs'
import { AGY_CONTEXT_LIMIT, antigravityWindowTokens, warmAntigravity, closeAntigravity, antigravitySessionSaved } from './antigravity-cli.mjs'
import { warmClaude } from './claude-turn.mjs'
import { conversationSession, claudeSessionSaved } from './conversation.mjs'
import { codexLive } from './codex-live.mjs'
import { claudeLive } from './claude-live.mjs'
import { eligibility } from '../core/availability-policy.mjs'
import { normalizeExecutorSettings } from './executor-settings.mjs'

export function createProviderActions(ctx) {
  const {
    repo, core, saved, ACTIVE, turns, nativeLocalTurns,
    codexAccounts, helpers, workspaceStore, agyModel,
    isClosed, getBusy, getDispatching, getCompacting,
    getCompactSaving, setCompactSaving, getCompactStoreUnknown, setCompactStoreUnknown,
    getExpediting, getReordering, getStopping, getSteering,
    getCodexSwitching, setCodexSwitching, getWorkspaceSwitching, setWorkspaceSwitching,
    getDraining, setDraining, getDrainTimer, setDrainTimer, getRefreshing, getWrites, getDispatchDone,
    getActiveTaskId, getExecutor, setWaiting, setReadOnly, setWriter, getShift, setShift,
    currentTokensFor, isActive, clearReconnect, persist, emit, refresh, pump, hod, status,
  } = ctx

  async function compactContext(data = {}) {
    if (isClosed()) throw new Error('Мост закрывается, запрос не принят')
    if (getDispatching() && !getBusy()) throw new Error('Сообщение уже начинает выполняться. Запрос сжатия не принят; открой контекст после начала ответа.')
    if (getCompactStoreUnknown()) { const error = new Error('Результат сохранения неизвестен. Нужна проверка хранилища.'); error.status = 503; throw error }
    if (getCompactSaving()) await getCompactSaving()
    const executor = getExecutor()
    if (data.executor && data.executor !== executor) throw new Error('Нейросеть уже сменилась. Открой окно контекста заново.')
    const compactMode = executor === 'codex' || executor === 'deepseek' ? 'native' : executor === 'antigravity' ? 'handoff' : null
    const taskId = getActiveTaskId() || saved.currentTask?.task_id || 'conversation'
    const sessionKey = executor + ':' + taskId
    const agyHandoffPending = executor === 'antigravity' && !saved.localSessions?.[sessionKey] && saved.conversation?.sessions?.antigravity?.handoffRequested
    const sessionId = saved.localSessions?.[sessionKey] || (agyHandoffPending ? agyHandoffPending.fromSessionId : (!getBusy() ? saved.conversation?.sessions?.[executor]?.id : null))
    if (!sessionId) throw new Error('Сессия ещё не началась. Сжатие станет доступно после начала первого ответа.')
    if (!compactMode) throw new Error('Штатное сжатие для этой нейросети пока не подключено. Новая сессия не создаётся.')
    if (data.target && data.target !== createHash('sha256').update(executor + ':' + sessionId + ':' + taskId).digest('hex').slice(0, 24)) {
      throw new Error('Сессия уже сменилась. Открой окно контекста заново.')
    }
    saved.contextCompactionRequests ||= {}
    if (Object.values(saved.contextCompactionRequests).some(row => row.mode === compactMode && row.sessionId === sessionId && row.state === 'unknown')) {
      throw new Error('Исход прежнего сжатия неизвестен. Автоматического повтора нет.')
    }
    if (!data.force) {
      const latchCheck = evaluateCompactionLatch({
        latch: saved.compactionLatches?.[executor],
        sessionId,
        currentTokens: currentTokensFor(executor),
        policyCompactAt: saved.contextPolicy?.compactAt ?? null,
      })
      if (latchCheck.cleared) { delete saved.compactionLatches[executor]; void persist().catch(() => {}) }
      else if (latchCheck.blocked) throw new Error(latchCheck.summary)
    }
    const existingReq = saved.contextCompactionRequests[sessionKey]
    if (!existingReq || existingReq.mode !== compactMode || existingReq.sessionId !== sessionId) {
      const request = { taskId, sessionId, executor, mode: compactMode, state: 'scheduled', requestedAt: Date.now() }
      const saving = saveCompactRequest(saved.contextCompactionRequests, sessionKey, request, persist)
      setCompactSaving(saving)
      try { await saving }
      catch (error) { if (error.status === 503) setCompactStoreUnknown(true); throw error }
      finally { setCompactSaving(null) }
      emit()
    }
    const result = { ok: true, provider: status() }
    if (!getBusy()) void pump()
    return result
  }

  async function compactStatus() {
    while (getCompactSaving()) { try { await getCompactSaving() } catch (error) { if (error.status === 503) throw error } }
    if (getCompactStoreUnknown()) { const error = new Error('Результат сохранения неизвестен. Нужна проверка хранилища.'); error.status = 503; throw error }
    return { ok: true, provider: status() }
  }

  async function feedback(data) {
    const task = saved.currentTask
    if (!['accepted', 'rework'].includes(data.feedback) || !task || task.task_id !== data.taskId || task.status === 'running') {
      throw new Error('Нет завершённой задачи для оценки')
    }
    const journal = chronicleBridge({ root: repo, engine: getExecutor() })
    const result = await journal.record({
      ...task, event_type: 'task.feedback', message_id: task.task_id + ':' + data.feedback,
      feedback: data.feedback, text: data.feedback === 'accepted' ? 'Результат принят владельцем' : 'владелец запросил переделку',
    })
    await journal.flush()
    return { ok: true, status: result.status }
  }

  async function shiftInfo() {
    try { setShift(await core.shiftState()) } catch (failure) { setShift({ status: 'unknown', error: failure.message }) }
    emit()
    return { ...getShift(), provider: status() }
  }

  async function releaseShift() {
    if (getBusy()) throw new Error('Сначала дождись конца текущего ответа, потом снимай смену')
    const result = await core.releaseForeign()
    setShift(null); setWaiting(''); setReadOnly(false); setWriter(null)
    emit()
    if (!isClosed()) void pump()
    return { ...result, provider: status() }
  }

  async function drain({ cancel = false, ttlMs = 120000 } = {}) {
    clearTimeout(getDrainTimer()); setDrainTimer(null)
    const dispatchBusy = () => getDispatching() || getCompacting() || !!getCompactSaving() || getExpediting() || getReordering() || getStopping() || !!getSteering() || getCodexSwitching() || getWorkspaceSwitching()
    if (cancel === true) {
      const changed = getDraining()
      setDraining(false)
      if (changed) emit()
      if (!isClosed()) void pump()
      return {
        ok: true, draining: false, safeToRestart: false, serverPid: process.pid, busy: getBusy(),
        dispatching: dispatchBusy(), compacting: getCompacting(),
        queued: saved.queue.filter(item => item.state === 'prepared').length, active: isActive(),
      }
    }
    const changed = !getDraining()
    setDraining(true)
    clearReconnect()
    const ttl = Math.min(Math.max(Number(ttlMs) || 120000, 5000), 600000)
    const timer = setTimeout(() => {
      setDrainTimer(null)
      if (!getDraining()) return
      setDraining(false)
      emit()
      if (!isClosed()) void pump()
    }, ttl)
    timer.unref?.()
    setDrainTimer(timer)
    await getWrites().catch(() => {})
    if (changed) emit()
    return {
      ok: true, draining: true, safeToRestart: !isActive(), serverPid: process.pid, busy: getBusy(),
      dispatching: dispatchBusy(), compacting: getCompacting(),
      queued: saved.queue.filter(item => item.state === 'prepared').length, active: isActive(),
    }
  }

  function warmStartup() {
    if (isClosed()) return
    const selection = core.selection?.options?.() || {}
    const activeWorkspace = workspaceStore.current()
    if (turns === nativeLocalTurns && ACTIVE.includes('antigravity') && selection.preference === 'antigravity') {
      const row = core.registry.list().find(record => record.executor === 'antigravity')
      if (eligibility(row, selection).eligible) {
        const talk = conversationSession(saved.conversation, {
          executor: 'antigravity',
          contextWindow: Math.min(AGY_CONTEXT_LIMIT, antigravityWindowTokens(agyModel())),
          exists: process.env.DZHINNI_SESSION_CHECK === '0' ? null : id => antigravitySessionSaved(id),
        })
        try { warmAntigravity({ cwd: activeWorkspace, ...saved.executorSettings.antigravity, thread: talk.session || null }) }
        catch (error) { hod({ text: 'Прогрев Antigravity не выполнен: ' + error.message, at: Date.now() }) }
      }
    }
    if (turns === nativeLocalTurns && ACTIVE.includes('claude') && ['auto', 'claude'].includes(selection.preference)) {
      const row = core.registry.list().find(record => record.executor === 'claude')
      if (eligibility(row, selection).eligible) {
        try {
          warmClaude({ cwd: activeWorkspace, homeRepo: repo, ...saved.executorSettings.claude })
          const talk = conversationSession(saved.conversation, { executor: 'claude', exists: id => claudeSessionSaved(activeWorkspace, id) })
          if (talk.session) warmClaude({ cwd: activeWorkspace, homeRepo: repo, ...saved.executorSettings.claude, thread: talk.session })
        } catch (error) { hod({ text: 'Прогрев Claude не выполнен: ' + error.message, at: Date.now() }) }
      }
    }
    void pump()
  }

  async function codexAccountAction(data = {}) {
    const action = String(data?.action || 'status')
    if (action === 'reset-limits') {
      if (data.confirmed !== true || typeof data.creditId !== 'string') throw new Error('Сначала подтверди сброс лимитов')
      const reset = await codexAccounts.redeemReset(data.id, data.creditId)
      await refresh()
      return { ok: true, outcome: reset.outcome, provider: status() }
    }
    if (action === 'add') {
      codexAccounts.addSecondary()
      if (turns === nativeLocalTurns) void codexAccounts.probeAll().catch(() => {})
    } else if (['select', 'select-lead', 'select-model', 'disconnect'].includes(action)) {
      const accounts = codexAccounts.snapshot()
      const prevActive = accounts.active
      const disconnecting = action === 'disconnect'
      const selectingModel = action === 'select-model'
      const selectingLead = action === 'select-lead' || selectingModel
      const pinCodex = selectingLead && core.selectionStatus().mode !== 'codex'
      const previousSettings = saved.executorSettings
      let nextSettings = previousSettings
      if (selectingModel) {
        const edit = data.executorSettings?.codex
        if (Object.keys(data.executorSettings || {}).length !== 1 || !edit ||
            typeof edit.model !== 'string' || !edit.model.trim() ||
            Object.keys(edit).some(key => !['model', 'reasoning'].includes(key))) {
          throw new Error('Выбери модель Codex')
        }
        nextSettings = normalizeExecutorSettings({ codex: edit }, previousSettings)
      }
      const account = accounts.accounts.find(row => row.id === data.id)
      if (disconnecting ? !account : account && prevActive === data.id && !pinCodex && !selectingModel) {
        return { ok: true, codexAccounts: accounts, provider: status() }
      }
      if (!account) throw new Error('Этот аккаунт Codex ещё не подключён')
      const next = disconnecting ? accounts.accounts.find(row => row.id !== data.id) : account
      if (!next) throw new Error('Сначала подключи второй аккаунт Codex')
      if (disconnecting && data.id !== prevActive) {
        codexAccounts.disconnect(data.id)
        return { ok: true, codexAccounts: codexAccounts.snapshot(), provider: status() }
      }
      const changingAccount = prevActive !== next.id
      // An admission check can finish without starting a turn, for example while the queue waits for quota.
      if ((changingAccount || pinCodex) && !getBusy() && !getCodexSwitching()) {
        const admission = getDispatchDone()
        if (admission) await admission
      }
      if (getCodexSwitching() || ((changingAccount || pinCodex) &&
          (isActive() || getDraining() ||
           Object.values(saved.contextCompactionRequests || {}).some(row => row.state === 'scheduled')))) {
        throw new Error('Дождись окончания текущей операции, чтобы переключить аккаунт Codex')
      }
      if (turns === nativeLocalTurns && next.authenticated !== true) {
        throw new Error('Сначала заверши вход в другой аккаунт Codex')
      }
      setCodexSwitching(true)
      try {
        // Let the old account's metadata refresh finish before changing its home.
        if (changingAccount || pinCodex) {
          await getRefreshing()
          if (getDraining() || isClosed()) throw new Error('Мост обновляется. Повтори выбор после подключения.')
        }
        const previous = { conversation: saved.conversation, localSessions: saved.localSessions, executorSettings: previousSettings }
        try {
          if (changingAccount) {
            if (disconnecting) codexAccounts.disconnect(data.id)
            else codexAccounts.select(next.id)
            if (turns === nativeLocalTurns) codexLive.closeAll()
            const sessions = { ...saved.conversation?.sessions }
            delete sessions.codex
            saved.conversation = { ...saved.conversation, sessions, codexAccountChanged: true }
            saved.localSessions = Object.fromEntries(Object.entries(saved.localSessions || {}).filter(([key]) => key !== 'codex' && !key.startsWith('codex:')))
          }
          saved.executorSettings = nextSettings
          if (changingAccount || selectingModel) await persist()
          if (pinCodex) await core.setSelection('codex')
        } catch (error) {
          if (changingAccount || selectingModel) {
            Object.assign(saved, previous)
            try {
              if (changingAccount) codexAccounts.select(prevActive)
              await persist()
            } catch { throw new Error('Не удалось подтвердить выбор Codex. Открой настройки снова и проверь выбор.') }
          }
          throw error
        }
        if (changingAccount && turns === nativeLocalTurns) await refresh()
      } finally {
        setCodexSwitching(false)
        emit()
        if (!getBusy() && !isClosed()) void pump()
      }
    } else if (action === 'rename') {
      codexAccounts.rename(String(data.id || ''), data.nick)
    } else if (action === 'login') {
      codexAccounts.startLogin(String(data.id || ''), data.device === true, { fresh: data.fresh === true })
    } else if (action === 'probe') {
      await codexAccounts.probeAll()
      await refresh()
    }
    return { ok: true, codexAccounts: codexAccounts.snapshot(), provider: status() }
  }

  function setHelper(id, enabled) {
    const helperRoster = configuredHelperRoster(helpers.set(id, enabled), codexAccounts.snapshot())
    emit()
    return { ok: true, helperRoster }
  }

  async function setWorkspace(data = {}, { signal } = {}) {
    const action = String(data?.action || 'set')
    if (action === 'remove-recent') {
      const result = await workspaceStore.removeRecent(data?.path)
      emit()
      return { ok: true, workspace: result.workspace, provider: status() }
    }
    if (!['pick', 'set', 'home'].includes(action)) {
      throw Object.assign(new Error('Неизвестное действие с рабочей папкой'), { status: 400 })
    }
    if (getBusy() || getDispatching() || getCompacting() || !!getCompactSaving() ||
        Object.values(saved.contextCompactionRequests || {}).some(row => row.state === 'scheduled') || getExpediting() || getReordering() ||
        getStopping() || !!getSteering() || getCodexSwitching() || getWorkspaceSwitching()) {
      throw Object.assign(new Error('Дождись окончания текущего ответа, чтобы сменить рабочую папку'), { status: 409 })
    }
    setWorkspaceSwitching(true)
    try {
      const prev = workspaceStore.current()
      const res = action === 'pick'
        ? await workspaceStore.pick({ signal })
        : action === 'home'
          ? await workspaceStore.resetHome()
          : await workspaceStore.set(data?.path)
      if (res.cancelled) {
        return { ok: true, cancelled: true, changed: false, workspace: res.workspace, provider: status() }
      }
      if (res.changed) {
        if (turns === nativeLocalTurns) {
          codexLive.closeAll()
          closeAntigravity()
          claudeLive.closeAll()
        }
        switchWorkspaceSessions(saved, prev, res.workspace.current)
        await persist()
        emit()
      }
      return { ok: true, changed: res.changed, workspace: res.workspace, provider: status() }
    } finally {
      setWorkspaceSwitching(false)
      if (!getBusy() && !isClosed()) void pump()
    }
  }

  return {
    compactContext, compactStatus, feedback, shiftInfo, releaseShift,
    drain, warmStartup, codexAccountAction, setHelper, setWorkspace,
  }
}
