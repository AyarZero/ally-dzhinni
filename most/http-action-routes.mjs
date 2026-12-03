import { publicCodexAccounts } from './codex-account-view.mjs'
// Action POST routes extracted from http-routes.mjs for modularity.
import { mkdir, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'




import { engineLogin, engineLoginStatus } from './engine-login.mjs'
import { validateFeedbackFile, validateFeedbackFiles, safeFeedbackName } from './otzyvy-files.mjs'

import { saveAggregatorConfig, testAggregatorConnection, TOKENATOR_PREFIX } from './tokenator.mjs'

import { enrichNeuroTeamSnapshot, reserveTeamHelper, resolveLeadSlot } from './neuro-team.mjs'
import { probeQoderInstalled } from './engine-login.mjs'

const loopbackAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const localTeamRoutes = new Set(['dispatch', 'result', 'review', 'pipeline'].map(route => '/api/neuro-team/' + route))

export async function handleActionPost(ctx) {
  const {
    req, res, url, HERE, REPO, CODEX, FILES, OTZ_FILES, MAX_FILE, body, json,
    provider, otz, vid, references, activeWorkspaceStore, getChatSearch, neuroTeam,
    state, doki, sohranitDoki, dokSpisok, sohranitVoprosy, pravkaZadachi, nazhat, push, mcp,
    clip, safeName, stamp, saveTo, saveFeedbackTo,
  } = ctx

  if (localTeamRoutes.has(url.pathname) &&
      !loopbackAddresses.has(req.socket.remoteAddress)) {
    return json(res, 403, { ok: false, error: 'Нужен локальный исполнитель' }), true
  }

  if (url.pathname === '/api/neuro-team/dispatch') {
    try {
      const { leadAttempt, digest, taskType, weight, goal, step = null } = JSON.parse((await body(req)) || '{}')
      const status = provider?.status?.()
      if (!neuroTeam || !status?.busy || status.readOnly || status.task?.attempt_id !== leadAttempt ||
          typeof leadAttempt !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(leadAttempt) ||
          typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) {
        return json(res, 409, { ok: false, error: 'Нет действующего хода ведущей для этого поручения' }), true
      }
      if (goal !== undefined) {
        if (typeof goal !== 'string' || !goal.trim() || goal.length > 240) throw new Error('Неверная цель поручения')
        if (provider.hasDelegation(status.task.task_id, digest)) {
          throw new Error('Поручение уже сохранено в этой задаче. Сверь его исход перед повтором')
        }
      }
      if (step !== null) {
        if (goal === undefined) throw new Error('Нужна цель поручения')
        provider.pipelineDispatch(status.task.task_id, step)
      }
      const reserved = reserveTeamHelper(neuroTeam, status, {
        packageId: `${leadAttempt}:${digest}`, taskType: step?.role === 'verify' ? 'review' : taskType,
        weight, qoderProbe: probeQoderInstalled(),
      })
      const delegation = goal === undefined ? null : provider.claimDelegation({
        taskId: status.task.task_id, leadAttempt, digest, goal, executor: reserved.slotId, taskType: reserved.taskType, step,
      })
      json(res, 200, { ok: true, slotId: reserved.slotId, packageId: reserved.packageId, ...delegation })
    } catch (error) { json(res, 409, { ok: false, error: error.message }) }
    return true
  }

  if (url.pathname === '/api/neuro-team/result') {
    try {
      const payload = JSON.parse((await body(req)) || '{}')
      json(res, 200, { ok: true, ...provider.finishDelegation(payload) })
    } catch (error) { json(res, 409, { ok: false, error: error.message }) }
    return true
  }

  if (url.pathname === '/api/neuro-team/review') {
    try {
      const { leadAttempt, attemptId, verdict, reason } = JSON.parse((await body(req)) || '{}')
      const status = provider?.status?.()
      if (!status?.busy || status.readOnly || !leadAttempt || status.task?.attempt_id !== leadAttempt) {
        return json(res, 409, { ok: false, error: 'Нужен активный ход ведущей' }), true
      }
      json(res, 200, { ok: true, ...provider.reviewDelegation({
        taskId: status.task.task_id, leadAttempt, attemptId, verdict, reason,
      }) })
    } catch (error) { json(res, 409, { ok: false, error: error.message }) }
    return true
  }

  if (url.pathname === '/api/neuro-team/pipeline') {
    try {
      const { action, leadAttempt, packets, summary, pipelineId } = JSON.parse((await body(req)) || '{}')
      const status = provider?.status?.()
      if (!['plan', 'status', 'accept', 'resume'].includes(action) || !status?.busy || status.readOnly ||
          !leadAttempt || status.task?.attempt_id !== leadAttempt) {
        return json(res, 409, { ok: false, error: 'Команда конвейера требует активного хода ведущей' }), true
      }
      const pipeline = provider.pipeline(action, { taskId: status.task.task_id, leadAttempt, packets, summary, pipelineId })
      json(res, 200, { ok: true, pipeline })
    } catch (error) { json(res, 409, { ok: false, error: error.message }) }
    return true
  }

  if (url.pathname === '/api/neuro-team') {
    if (!neuroTeam) { json(res, 503, { ok: false, error: 'Профиль команды недоступен' }); return true }
    try {
      const payload = JSON.parse((await body(req)) || '{}')
      const status = provider?.status?.() || null
      if (!Array.isArray(payload?.slots)) throw new Error('Нужен список изменений команды')
      const updated = neuroTeam.update({ slots: payload.slots, leadSlot: resolveLeadSlot(status) })
      for (const patch of payload.slots) {
        if (typeof patch?.enabled !== 'boolean' || !provider?.setHelper) continue
        const slot = updated.slots.find(item => item.id === patch.id)
        if (slot?.helperId) provider.setHelper(slot.helperId, slot.enabled)
      }
      json(res, 200, { ok: true, ...enrichNeuroTeamSnapshot(neuroTeam, provider?.status?.() || null, probeQoderInstalled()) })
    } catch (error) {
      json(res, 400, { ok: false, error: error.message })
    }
    return true
  }



  if (url.pathname === '/api/aggregator/test') {
    try {
      const payload = JSON.parse((await body(req)) || '{}')
      json(res, 200, await testAggregatorConnection({ ...payload, repo: REPO }))
    } catch (error) {
      json(res, 400, { ok: false, error: error.message })
    }
    return true
  }
  if (url.pathname === '/api/aggregator') {
    try {
      const payload = JSON.parse((await body(req)) || '{}')
      const status = saveAggregatorConfig(payload, { repo: REPO })
      if (payload.defaultModel && provider?.settings) {
        const raw = String(payload.defaultModel).trim()
        const modelId = raw.startsWith(TOKENATOR_PREFIX) ? raw : TOKENATOR_PREFIX + raw
        const executorSettings = { tokenator: { model: modelId } }
        if (process.env.ALLY_CLIENT !== '1') executorSettings.claude = { model: modelId }
        await provider.settings({ executorSettings }).catch(() => {})
      }
      json(res, 200, { ok: true, aggregator: status, provider: provider?.status?.() || null })
    } catch (error) {
      json(res, 400, { ok: false, error: error.message })
    }
    return true
  }


  if (url.pathname === '/api/chat/search/rebuild') {
    json(res, 200, { ok: true, ...getChatSearch().rebuild() })
    return true
  }
  if (CODEX && provider && url.pathname === '/codex/login') { json(res, 200, provider.login()); return true }
  if (CODEX && provider && url.pathname === '/codex/login-device') { json(res, 200, provider.login(true)); return true }
  if (provider && url.pathname === '/codex/status') { json(res, 200, await provider.checkLogin()); return true }
  if (provider && url.pathname === '/codex/retry') { json(res, 200, await provider.retry()); return true }
  if (url.pathname === '/codex/accounts') {
    if (!provider?.codexAccountAction) { json(res, 409, { error: 'Аккаунты Codex доступны только в прямом режиме' }); return true }
    try { json(res, 200, await provider.codexAccountAction(JSON.parse(await body(req) || '{}'))) }
    catch (error) { json(res, 400, { ok: false, error: error.message }) }
    return true
  }
  if (url.pathname === '/engine/login' || url.pathname === '/engine/login-status') {
    const data = JSON.parse(await body(req))
    json(res, 200, url.pathname.endsWith('login-status') ? engineLoginStatus(data.engine) : engineLogin(data.engine, REPO))
    return true
  }
  if (url.pathname === '/engine/settings') {
    const data = JSON.parse(await body(req))
    if (Object.hasOwn(data, 'helperId')) {
      if (!provider?.setHelper || Object.keys(data).some(key => !['helperId', 'enabled'].includes(key))) {
        json(res, 400, { ok: false, error: 'Некорректная настройка помощников' }); return true
      }
      try {
        const changed = provider.setHelper(data.helperId, data.enabled)
        const status = provider.status?.() || null
        const slot = neuroTeam?.snapshot().slots.find(item => item.helperId === data.helperId)
        if (slot) neuroTeam.update({ slots: { [slot.id]: { enabled: data.enabled } }, leadSlot: resolveLeadSlot(status) })
        json(res, 200, changed)
      }
      catch (error) { json(res, 400, { ok: false, error: error.message }) }
      return true
    }
    if (Object.hasOwn(data, 'codexAction')) {
      if (['select-lead', 'select-model'].includes(data.codexAction)) {
        const selectingModel = data.codexAction === 'select-model'
        const allowed = selectingModel ? ['codexAction', 'id', 'executorSettings'] : ['codexAction', 'id']
        if (!['primary', 'secondary'].includes(data.id) || (selectingModel && !data.executorSettings) ||
            Object.keys(data).some(key => !allowed.includes(key))) {
          json(res, 400, { ok: false, error: 'Некорректный выбор ведущего аккаунта Codex' }); return true
        }
        if (!provider?.codexAccountAction) {
          json(res, 409, { ok: false, error: 'Выбор аккаунта Codex доступен только в прямом режиме' }); return true
        }
        try {
          const payload = { action: data.codexAction, id: data.id }
          if (selectingModel) payload.executorSettings = data.executorSettings
          const result = await provider.codexAccountAction(payload)
          json(res, 200, { ok: result?.ok === true, mode: result?.provider?.selection?.mode, codexAccounts: publicCodexAccounts(result?.provider?.codexAccounts) })
        } catch (error) { json(res, 400, { ok: false, error: error.message }) }
        return true
      }
      if (data.codexAction === 'rename') {
        if (!provider?.codexAccountAction || !['primary', 'secondary'].includes(data.id) ||
          typeof data.nick !== 'string' || data.nick.length > 80 ||
          Object.keys(data).some(key => !['codexAction', 'id', 'nick'].includes(key))) {
          json(res, 400, { ok: false, error: 'Некорректный ник аккаунта Codex' }); return true
        }
        try {
          const result = await provider.codexAccountAction({ action: 'rename', id: data.id, nick: data.nick })
          json(res, 200, { ok: result?.ok !== false, codexAccounts: publicCodexAccounts(result?.provider?.codexAccounts) })
        } catch (error) { json(res, 400, { ok: false, error: error.message }) }
        return true
      }
      if (data.codexAction !== 'reset-limits' || Object.keys(data).some(key => !['codexAction', 'id', 'creditId', 'confirmed'].includes(key))) {
        json(res, 400, { ok: false, error: 'Некорректный запрос сброса лимитов' }); return true
      }
      if (!provider?.codexAccountAction) { json(res, 409, { ok: false, error: 'Сброс лимитов Codex доступен только в прямом режиме' }); return true }
      if (data.confirmed !== true || typeof data.id !== 'string' || !data.id || typeof data.creditId !== 'string' || !data.creditId) {
        json(res, 400, { ok: false, error: 'Сначала подтверди сброс лимитов' }); return true
      }
      try {
        const result = await provider.codexAccountAction({ action: 'reset-limits', id: data.id, creditId: data.creditId, confirmed: true })
        json(res, 200, { ok: result?.ok !== false, outcome: result?.outcome ?? null, codexAccounts: publicCodexAccounts(result?.provider?.codexAccounts) })
      } catch (error) {
        json(res, 400, { ok: false, error: error.message })
      }
      return true
    }

    // Compatibility with paired phone gateways whose allowlist predates /engine/compact.
    if (['compact', 'compact-status'].includes(data.contextAction)) {
      if (Object.keys(data).some(key => !['contextAction', 'executor', 'target'].includes(key))) {
        json(res, 400, { error: 'Некорректный запрос сжатия' }); return true
      }
      if (!provider?.compactContext) { json(res, 409, { error: 'Этот режим не умеет сжимать контекст' }); return true }
      try {
        json(res, 200, data.contextAction === 'compact-status'
          ? await (provider.compactStatus?.() || { ok: true, provider: provider.status() }) : await provider.compactContext(data))
      } catch (error) {
        json(res, error.status || 409, { ok: false, error: error.message })
      }
      return true
    }
    if (data.queueAction === 'cancel') {
      if (Object.keys(data).some(key => !['queueAction', 'messageId'].includes(key))) {
        json(res, 400, { error: 'Некорректный запрос отмены очереди' }); return true
      }
      if (!provider?.cancelTask) { json(res, 409, { error: 'Удаление из очереди недоступно' }); return true }
      if (typeof data.messageId !== 'string' || !/^msg_[a-f0-9]{32}$/.test(data.messageId)) {
        json(res, 400, { error: 'Неверный ID сообщения' }); return true
      }
      try { json(res, 200, await provider.cancelTask(data.messageId)) }
      catch (error) { json(res, 409, { error: error.message }) }
      return true
    }
    json(res, 200, await provider.settings(data))
    return true
  }
  if (url.pathname === '/engine/compact') {
    if (!provider?.compactContext) { json(res, 409, { error: 'Этот режим не умеет сжимать контекст' }); return true }
    try { json(res, 200, await provider.compactContext(JSON.parse(await body(req) || '{}'))) }
    catch (error) { json(res, error.status || 409, { ok: false, error: error.message }) }
    return true
  }
  if (url.pathname === '/engine/shift') {
    if (!provider?.shiftState) { json(res, 409, { error: 'Этот режим не ведёт смену писателя' }); return true }
    json(res, 200, await provider.shiftState())
    return true
  }
  if (url.pathname === '/engine/shift/release') {
    if (!provider?.releaseShift) { json(res, 409, { error: 'Этот режим не ведёт смену писателя' }); return true }
    json(res, 200, await provider.releaseShift())
    return true
  }
  if (url.pathname === '/engine/stop') {
    if (!provider?.stop) { json(res, 409, { error: 'Этот режим не умеет останавливать ход' }); return true }
    try { json(res, 200, await provider.stop()) }
    catch (error) { json(res, 409, { ok: false, error: error.message }) }
    return true
  }
  if (url.pathname === '/engine/drain') {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
      json(res, 403, { ok: false, error: 'Перезапуск моста доступен только с этого компьютера' }); return true
    }
    if (!provider?.drain) { json(res, 409, { ok: false, error: 'Этот режим не поддерживает остановку очереди перед перезапуском' }); return true }
    try { json(res, 200, await provider.drain(JSON.parse((await body(req)) || '{}'))) }
    catch (error) { json(res, error.status || 409, { ok: false, error: error.message }) }
    return true
  }
  if (url.pathname === '/engine/open') {
    const { openEngine } = await import('./engine-launch.mjs')
    json(res, 200, await openEngine(JSON.parse(await body(req))))
    return true
  }
  if (url.pathname === '/upload') {
    if (Number(req.headers['content-length'] || 0) > MAX_FILE) { json(res, 413, { ok: false, error: 'файл больше 50 МБ' }); return true }
    const name = `${stamp()}-${safeName(decodeURIComponent(req.headers['x-name'] || '')) || 'file'}`
    await mkdir(FILES, { recursive: true })
    const size = await saveTo(req, join(FILES, name))
    json(res, 200, { ok: true, name, size })
    return true
  }
  if (url.pathname === '/otzyvy/upload') {
    if (!otz.vkl) { json(res, 503, { ok: false, error: 'Обратная связь в этой копии не настроена' }); return true }
    let rawName = ''
    try { rawName = decodeURIComponent(req.headers['x-name'] || '') } catch {}
    const cl = req.headers['content-length'] != null ? Number(req.headers['content-length']) : undefined
    const check = validateFeedbackFile({ name: rawName, size: Number.isFinite(cl) ? cl : undefined })
    if (!check.ok) { json(res, check.status || 400, { ok: false, error: check.error }); return true }
    const id = `${stamp()}-${check.safeName}`
    if (safeFeedbackName(id, 200) !== id) { json(res, 400, { ok: false, error: 'Некорректное имя файла' }); return true }
    await mkdir(OTZ_FILES, { recursive: true })
    const dest = join(OTZ_FILES, id)
    const written = await saveFeedbackTo(req, dest, check.limitBytes, `Файл «${check.safeName}» больше лимита ${check.mb} МБ для ${check.label}`)
    if (written <= 0) {
      await unlink(dest).catch(() => {})
      json(res, 400, { ok: false, error: `Файл «${check.safeName}» пустой` }); return true
    }
    json(res, 200, { ok: true, id, name: check.safeName, size: written, kind: check.kind })
    return true
  }
  if (url.pathname === '/attachments/reference') {
    if (req.headers.origin !== `http://${req.headers.host}` || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
      json(res, 403, { ok: false, error: 'Прикрепить по пути можно из окна AllY на этом компьютере' }); return true
    }
    const controller = new AbortController()
    const disconnect = () => { if (!res.writableEnded) controller.abort() }
    res.once('close', disconnect)
    try { json(res, 200, await references.create(JSON.parse(await body(req)), { signal: controller.signal })) }
    finally { res.off('close', disconnect) }
    return true
  }
  if (url.pathname === '/api/workspace') {
    if (req.headers.origin !== `http://${req.headers.host}` || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
      json(res, 403, { ok: false, error: 'Выбрать рабочую папку можно только из окна AllY на этом компьютере' }); return true
    }
    const controller = new AbortController()
    const disconnect = () => { if (!res.writableEnded) controller.abort() }
    res.once('close', disconnect)
    try {
      const payload = JSON.parse((await body(req)) || '{}')
      if (provider?.setWorkspace) { json(res, 200, await provider.setWorkspace(payload, { signal: controller.signal })); return true }
      const action = String(payload?.action || 'set')
      if (action === 'remove-recent') { json(res, 200, { ok: true, ...(await activeWorkspaceStore.removeRecent(payload?.path)) }); return true }
      if (action === 'pick') { json(res, 200, { ok: true, ...(await activeWorkspaceStore.pick({ signal: controller.signal })) }); return true }
      if (action === 'home') { json(res, 200, { ok: true, ...(await activeWorkspaceStore.resetHome()) }); return true }
      if (action === 'set') { json(res, 200, { ok: true, ...(await activeWorkspaceStore.set(payload?.path)) }); return true }
      json(res, 400, { ok: false, error: 'Неизвестное действие с рабочей папкой' })
    } catch (error) {
      json(res, error.status || 400, { ok: false, error: error.message })
    } finally {
      res.off('close', disconnect)
    }
    return true
  }

  const SIMPLE_ROUTES = new Set([
    '/task/feedback', '/tasks/reorder', '/messages/expedite', '/messages/cancel',
    '/vidzhet',
    '/otzyvy/report', '/otzyvy/soglasie', '/press', '/dokument', '/vopros-snyat', '/verdict',
  ])
  if (!SIMPLE_ROUTES.has(url.pathname)) return false

  const data = JSON.parse((await body(req)) || '{}')
  if (url.pathname === '/task/feedback') {
    if (!provider?.feedback) { json(res, 409, { error: 'Этот режим пока не передаёт оценки задач' }); return true }
    json(res, 200, await provider.feedback(data)); return true
  }

  if (url.pathname === '/tasks/reorder') {
    if (!provider?.reorderTasks) { json(res, 409, { error: 'Порядок поручений недоступен в этом режиме.' }); return true }
    if (!Array.isArray(data?.messageIds) || data.messageIds.some(id => typeof id !== 'string' || !/^msg_[a-f0-9]{32}$/.test(id)) ||
        typeof data.revision !== 'string' || !/^[a-f0-9]{64}$/.test(data.revision)) {
      json(res, 400, { error: 'Неверный список поручений или версия очереди.' }); return true
    }
    try { json(res, 200, await provider.reorderTasks(data.messageIds, data.revision)) }
    catch (error) { json(res, 409, { error: error.message }) }
    return true
  }
  if (url.pathname === '/messages/expedite') {
    if (!provider?.expedite) { json(res, 409, { error: 'Отправка вне очереди недоступна' }); return true }
    if (typeof data.messageId !== 'string' || !/^msg_[a-f0-9]{32}$/.test(data.messageId)) {
      json(res, 400, { error: 'Неверный ID сообщения' }); return true
    }
    try { json(res, 200, await provider.expedite(data.messageId, { interrupt: data.interrupt === true })) }
    catch (error) { json(res, 409, { error: error.message }) }
    return true
  }
  if (url.pathname === '/messages/cancel') {
    if (!provider?.cancelTask) { json(res, 409, { error: 'Удаление из очереди недоступно' }); return true }
    if (typeof data.messageId !== 'string' || !/^msg_[a-f0-9]{32}$/.test(data.messageId)) {
      json(res, 400, { error: 'Неверный ID сообщения' }); return true
    }
    try { json(res, 200, await provider.cancelTask(data.messageId)) }
    catch (error) { json(res, 409, { error: error.message }) }
    return true
  }




  if (url.pathname === '/vidzhet') {
    const imya = String(data.imya || '')
    const r = data.deystvie === 'ostavit' ? await vid.ostavit(imya)
      : data.deystvie === 'otkat' ? await vid.otkat(imya)
      : data.deystvie === 'ubrat' ? await vid.ubrat(imya)
      : data.deystvie === 'razreshit' ? await vid.razreshit(imya, String(data.host || ''), data.da === true)
      : { ok: false }
    json(res, r.ok ? 200 : 400, r); return true
  }
  if (url.pathname === '/otzyvy/report') {
    if (!otz.vkl) { json(res, 503, { error: 'Обратная связь в этой копии не настроена' }); return true }
    const text = String(data.text || '').trim(), kind = String(data.kind || '')
    if (!text || text.length > 7000 || !['idea', 'bug', 'improvement'].includes(kind)) {
      json(res, 400, { error: 'Выбери тип и напиши сообщение до 7000 символов' }); return true
    }
    const rawFiles = Array.isArray(data.files) ? data.files : []
    const resolved = []
    for (const item of rawFiles) {
      const fid = String(item?.id || '')
      if (!fid || safeFeedbackName(fid, 200) !== fid) { json(res, 400, { error: 'Некорректное имя вложения' }); return true }
      const p = join(OTZ_FILES, fid)
      let st
      try { st = await stat(p) } catch { json(res, 400, { error: 'Загруженное вложение не найдено' }); return true }
      if (!st.isFile()) { json(res, 400, { error: 'Загруженное вложение не найдено' }); return true }
      resolved.push({ path: p, name: safeFeedbackName(item?.name || fid) || fid, size: st.size })
    }
    if (resolved.length) {
      const filesCheck = validateFeedbackFiles(resolved)
      if (!filesCheck.ok) { json(res, filesCheck.status || 400, { error: filesCheck.error }); return true }
    }
    const label = { idea: 'Пожелание', bug: 'Ошибка', improvement: 'Моя доработка' }[kind]
    try {
      await otz.otchet(label + '\n\n' + text, '', resolved)
      await Promise.all(resolved.map(f => unlink(f.path).catch(() => {})))
      json(res, 200, { ok: true })
    } catch (error) {
      json(res, 502, { error: error?.userMessage || 'Не удалось подтвердить отправку. Автоматического повтора нет.' })
    }
    return true
  }
  if (url.pathname === '/otzyvy/soglasie') {
    await otz.soglasie(data.da === true)
    json(res, 200, await otz.sostoyanie())
    return true
  }
  if (url.pathname === '/press') {
    const r = await nazhat(String(data.cmd || ''))
    json(res, r.ok ? 200 : r.code, r)
    return true
  }
  if (url.pathname === '/dokument') {
    const d = doki[String(data.put || '')]
    if (!d) { json(res, 404, { oshibka: 'нет такого документа' }); return true }
    d.arhiv = !!data.arhiv
    await sohranitDoki(); push('doki', dokSpisok())
    json(res, 200, { ok: true })
    return true
  }
  if (url.pathname === '/vopros-snyat') {
    state.voprosy = state.voprosy.filter(v => v.id !== String(data.id || ''))
    sohranitVoprosy()
    json(res, 200, { ok: true })
    return true
  }
  if (url.pathname === '/verdict') {
    const id = String(data.id || '')
    const ask = state.asks[id]
    if (!ask) { json(res, 404, { ok: false }); return true }
    delete state.asks[id]
    if (id.startsWith('otchet-')) {
      push('asked', { id })
      let text = data.allow ? 'отчёт ушёл разработчикам' : 'владелец не стал отправлять отчёт'
      if (data.allow) try { text = await otz.otchet(ask.preview) } catch (e) { text = 'отчёт не ушёл: ' + e.message }
      push('say', { text })
      json(res, 200, { ok: true })
      return true
    }
    if (provider?.permission) await provider.permission(id, !!data.allow)
    else await mcp.notification({ method: 'notifications/claude/channel/permission', params: { request_id: id, behavior: data.allow ? 'allow' : 'deny' } })
    push('asked', { id })
    json(res, 200, { ok: true })
    return true
  }
  return false
}
