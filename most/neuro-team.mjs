import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

export const TEAM_SLOTS = Object.freeze([
  ['codex', 'codex', 'primary', 'Codex · Аккаунт 1', false, 'codex', true],
  ['codex-secondary', 'codex', 'secondary', 'Codex · Аккаунт 2', false, 'codex-secondary', true],
  ['antigravity', 'antigravity', null, 'Antigravity', false, 'antigravity', true],
  ['deepseek', 'deepseek', null, 'DeepSeek API', true, 'deepseek', false],
  ['claude', 'claude', null, 'Claude', false, 'claude', false],
  ['qoder', 'qoder', null, 'Qoder', false, 'qoder', false],
  ['tokenator', 'tokenator', null, 'Агрегатор', true, null, true],
].map(([id, executor, accountId, title, paid, helperId, defaultEnabled]) => Object.freeze({
  id, executor, accountId, title, paid, helperId, defaultEnabled, defaultShare: 0,
})));
export const TASK_TYPES = Object.freeze(['search', 'review', 'code', 'architecture']);
export const WORK_WEIGHTS = Object.freeze({ small: 1, medium: 3, large: 8 });

// One writer per storage directory. Reservations survive process restarts.
export function createNeuroTeam({ storage, initialHelperRoster = null, maxAbsDeficit = 16,
  now = () => Date.now(), getReviews = () => [] } = {}) {
  if (typeof storage !== 'string' || !storage) throw new Error('Не указан каталог хранения');
  if (!Number.isFinite(maxAbsDeficit) || maxAbsDeficit <= 0) throw new Error('Неверный предел дефицита');
  mkdirSync(storage, { recursive: true });
  const profilePath = join(storage, 'neuro-team.json');
  const logPath = join(storage, 'neuro-team-log.jsonl');
  const findSlot = id => TEAM_SLOTS.find(slot => slot.id === id);
  const clone = value => JSON.parse(JSON.stringify(value));
  const clamp = value => Math.max(-maxAbsDeficit, Math.min(maxAbsDeficit, value));
  const persist = next => {
    writeFileSync(`${profilePath}.tmp`, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    renameSync(`${profilePath}.tmp`, profilePath);
    state = next;
  };
  let state;
  if (existsSync(profilePath)) {
    state = JSON.parse(readFileSync(profilePath, 'utf8'));
    if (![1, 2].includes(state.version) || !state.slots || !state.deficits || !state.reservations) {
      throw new Error('Неподдерживаемый профиль нейрокоманды');
    }
    if (state.version === 1) {
      const next = clone(state);
      if (next.epoch === 0) {
        for (const id of ['codex-secondary', 'tokenator']) {
          if (next.slots[id]?.share === 0) next.slots[id].enabled = true;
        }
      }
      persist({ ...next, version: 2 });
    }
  } else {
    const roster = new Map((initialHelperRoster ?? []).map(item => [item.id, item.enabled]));
    persist({ version: 2, epoch: 0, deficits: {}, reservations: {},
      slots: Object.fromEntries(TEAM_SLOTS.map(slot => [slot.id, {
        enabled: slot.helperId !== null && typeof roster.get(slot.helperId) === 'boolean'
          ? roster.get(slot.helperId) : slot.defaultEnabled,
        share: slot.defaultShare,
      }])) });
  }

  function snapshot({ leadSlot = null, unavailable = [] } = {}) {
    const blocked = new Set(unavailable);
    const slots = TEAM_SLOTS.map(slot => {
      const saved = state.slots[slot.id];
      const isLead = slot.id === leadSlot;
      return { id: slot.id, executor: slot.executor, accountId: slot.accountId,
        title: slot.title, paid: slot.paid, helperId: slot.helperId,
        enabled: saved.enabled, share: saved.share,
        sleepingShare: isLead ? saved.share : 0, isLead, unavailable: blocked.has(slot.id),
        effectiveShare: !isLead && saved.enabled && !blocked.has(slot.id) && canLaunch(slot.id)
          ? saved.share : 0 };
    });
    const total = slots.reduce((sum, slot) => sum + slot.effectiveShare, 0);
    // A former lead may return with a sleeping share after other shares changed.
    // Preserve the profile and scale only the effective allocation to stay within 100%.
    if (total > 100) for (const slot of slots) slot.effectiveShare *= 100 / total;
    const activeShareSum = Math.min(100, total);
    return { version: 1, epoch: state.epoch, leadSlot, activeShareSum,
      leadRemainder: Math.max(0, 100 - activeShareSum), slots, deficits: clone(state.deficits) };
  }

  function update({ slots = {}, leadSlot = null } = {}) {
    const next = clone(state);
    const entries = Array.isArray(slots) ? slots.map(slot => [slot.id, slot]) : Object.entries(slots);
    for (const [id, patch] of entries) {
      if (!findSlot(id)) throw new Error(`Неизвестный слот: ${id}`);
      if (!patch || typeof patch !== 'object') throw new Error(`Неверные настройки: ${id}`);
      if ('enabled' in patch && typeof patch.enabled !== 'boolean') throw new Error('enabled должен быть boolean');
      if ('share' in patch && (!Number.isInteger(patch.share) || patch.share < 0 || patch.share > 100)) {
        throw new Error('Доля должна быть целым числом от 0 до 100');
      }
      const saved = next.slots[id];
      if ('enabled' in patch) saved.enabled = patch.enabled;
      if ('share' in patch) saved.share = patch.share;
      if (!saved.enabled) saved.share = 0;
    }
    const total = profile => TEAM_SLOTS.reduce((sum, { id }) => sum +
      (id !== leadSlot && profile.slots[id].enabled ? profile.slots[id].share : 0), 0);
    // Restoring a sleeping share can temporarily put saved shares above 100%.
    // Allow reductions in that state while the effective allocation stays scaled.
    if (total(next) > Math.max(100, total(state))) throw new Error('Сумма долей включённых помощников превышает 100%');
    if (JSON.stringify(next.slots) !== JSON.stringify(state.slots)) {
      next.epoch += 1;
      next.deficits = {};
    }
    persist(next);
    return snapshot({ leadSlot });
  }

  function canLaunch(slotId) {
    const slot = findSlot(slotId);
    if (!slot) return false;
    return !slot.paid || (state.slots[slotId].enabled && state.slots[slotId].share > 0);
  }

  function qualitySummary({ windowDays = 30 } = {}) {
    if (!Number.isFinite(windowDays) || windowDays <= 0) throw new Error('Неверное окно статистики');
    const summary = Object.fromEntries(TASK_TYPES.map(type => [type, {}]));
    const cutoff = now() - windowDays * 86400000;
    for (const review of getReviews(cutoff)) {
      if (!Number.isFinite(review.timestamp) || review.timestamp < cutoff || review.timestamp > now() ||
          !TASK_TYPES.includes(review.taskType) || !findSlot(review.slotId)) continue;
      const group = summary[review.taskType];
      const row = group[review.slotId] ??= { count: 0, acceptedFirstTry: 0, totalReworks: 0, totalDurationMs: 0 };
      row.count += 1;
      row.acceptedFirstTry += review.verdict === 'accepted' ? 1 : 0;
      row.totalReworks += review.verdict === 'needs_changes' ? 1 : 0;
      row.totalDurationMs += Math.max(0, Date.parse(review.endedAt) - Date.parse(review.startedAt));
    }
    for (const group of Object.values(summary)) for (const row of Object.values(group)) {
      row.firstTryRate = row.acceptedFirstTry / row.count;
      row.averageReworks = row.totalReworks / row.count;
      row.averageDurationMs = row.totalDurationMs / row.count;
      row.score = (row.acceptedFirstTry + 1) / (row.count + 2);
    }
    return summary;
  }

  function validateWork(taskType, weight) {
    if (!TASK_TYPES.includes(taskType)) throw new Error('Неизвестный тип задачи');
    if (!Number.isFinite(weight) || weight <= 0) throw new Error('Вес должен быть положительным числом');
  }

  function plan({ leadSlot = null, taskType = 'search', weight = 3, unavailable = [], helperOnly = false } = {}, forced = null) {
    validateWork(taskType, weight);
    const view = snapshot({ leadSlot, unavailable });
    const candidates = view.slots.filter(slot => slot.effectiveShare > 0 && canLaunch(slot.id))
      .map(slot => ({ slotId: slot.id, share: slot.effectiveShare }));
    if (helperOnly && view.activeShareSum > 0) {
      for (const item of candidates) item.share *= 100 / view.activeShareSum;
    } else if (!helperOnly && view.leadRemainder > 0) candidates.push({ slotId: 'lead', share: view.leadRemainder });
    const deficits = clone(state.deficits);
    for (const item of candidates) deficits[item.slotId] = clamp((deficits[item.slotId] ?? 0) + weight * item.share / 100);
    const quality = qualitySummary()[taskType];
    const maximum = Math.max(...candidates.map(item => deficits[item.slotId]));
    const tied = candidates.filter(item => maximum - deficits[item.slotId] <= 0.5);
    tied.sort((a, b) => (quality[b.slotId]?.score ?? 0.5) - (quality[a.slotId]?.score ?? 0.5) ||
      deficits[b.slotId] - deficits[a.slotId]);
    const slotId = forced ?? tied[0]?.slotId;
    if (!slotId) throw new Error('Нет доступного исполнителя');
    deficits[slotId] = clamp((deficits[slotId] ?? 0) - weight);
    return { slotId, epoch: state.epoch, taskType, weight, deficits };
  }

  function peek(options = {}) { return plan(options); }

  function reserve({ packageId, slotId = null, unique = false, ...options } = {}) {
    if (typeof packageId !== 'string' || !packageId.trim()) throw new Error('Нужен непустой packageId');
    if (Object.hasOwn(state.reservations, packageId)) {
      if (unique) throw new Error('Пакет уже поручен. Проверь результат перед повтором.');
      return clone(state.reservations[packageId]);
    }
    if (slotId !== null && slotId !== 'lead') {
      if (!findSlot(slotId)) throw new Error(`Неизвестный слот: ${slotId}`);
      if (!canLaunch(slotId)) throw new Error(`Платный слот ${slotId} выключен или имеет долю 0%`);
      if ((options.unavailable ?? []).includes(slotId)) throw new Error(`Слот ${slotId} недоступен по квоте`);
    }
    const result = { ...plan(options, slotId), packageId };
    const next = clone(state);
    next.deficits = result.deficits;
    Object.defineProperty(next.reservations, packageId, { value: result, enumerable: true, writable: true, configurable: true });
    persist(next);
    return clone(result);
  }

  function recordOutcome({ packageId = null, slotId, model = null, taskType = 'search', weight = 3,
    formatRetries = 0, durationMs = 0, quotaError = false, transportOutcome, leadAttempt = null } = {}) {
    validateWork(taskType, weight);
    if (!findSlot(slotId)) throw new Error(`Неизвестный слот: ${slotId}`);
    if (!Number.isSafeInteger(formatRetries) || formatRetries < 0 ||
        !Number.isFinite(durationMs) || durationMs < 0 ||
        typeof quotaError !== 'boolean') throw new Error('Неверный результат задачи');
    if (!['returned', 'contract_failed', 'failed'].includes(transportOutcome) ||
        (leadAttempt !== null && (typeof leadAttempt !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(leadAttempt)))) {
      throw new Error('Неверная связь с ходом ведущей');
    }
    const event = { timestamp: now(), epoch: state.epoch, packageId, slotId, model, taskType,
      weight, durationMs, quotaError, transportOutcome, formatRetries, ...(leadAttempt ? { leadAttempt } : {}) };
    appendFileSync(logPath, `${JSON.stringify(event)}\n`, 'utf8');
    return event;
  }

  function promptDirective(options = {}) {
    const view = snapshot(options);
    const active = view.slots.filter(slot => slot.effectiveShare > 0);
    if (!active.length) return '';
    const helper = process.env.ALLY_CLIENT === '1' ? 'most/pomoshchnik.mjs' : 'projects/dzhinni/most/pomoshchnik.mjs';
    const zeroLeadGuard = view.leadRemainder === 0
      ? 'При доле ведущей 0% НЕ выполняй многопунктовую задачу целиком сама: сначала разбей работу на пакеты (чтение/анализ/проверку — через pipeline plan + team, независимые правки кода — через worktree-writers.mjs batch), а себе оставь план, интеграцию и приёмку. Не обходи team прямым вызовом codex/deepseek, иначе поручение не попадёт в карту хода и приёмку.\n'
      : '';
    return 'Нейрокоманда: каждую часть задачи, которую можно выполнить отдельно, обязательно поручай через pomoshchnik.mjs team с --lead-attempt текущего хода. ' +
      'Мост выбирает помощницу по долям. Включённый платный слот с долей выше 0% уже разрешён. Ведущая формулирует бриф и принимает результат.\n' +
      zeroLeadGuard +
      'После проверки ответа запиши решение: node ' + helper + ' review <ID-попытки-помощницы> accepted|needs_changes|rejected "причина" --lead-attempt=<ID-текущего-хода>. ID помощницы — delegationAttemptId из файла результата.\n' +
      'Для 2–6 параллельных пакетов доступен конвейер: тем же скриптом pipeline plan <JSON-файл массива {id,goal,acceptance}>, pipeline status, pipeline resume <ID плана>, pipeline accept "итог". Каждой команде передай --lead-attempt. К team добавь --step=ID:execute или --step=ID:verify. Запускай проверку по готовности каждого пакета, затем зафиксируй приёмку.\n' +
      `Активные доли: ${active.map(slot => `${slot.id} ${Number(slot.effectiveShare.toFixed(2))}%`).join(', ')}; ведущая ${Number(view.leadRemainder.toFixed(2))}%.\n` +
      `Квоты и недоступность: ${(options.unavailable ?? []).join(', ') || 'ограничений нет'}.`;
  }

  return { snapshot, update, canLaunch, peek, reserve, recordOutcome, qualitySummary, promptDirective };
}

export function resolveLeadSlot(providerStatus) {
  if (!providerStatus) return null;
  const raw = typeof providerStatus.executor === 'string' ? providerStatus.executor : providerStatus.executor?.engine;
  const mode = providerStatus.selection?.mode || 'auto';
  const active = (mode !== 'auto' ? mode : raw) || null;
  const claudeModel = String(providerStatus.executorSettings?.claude?.model || '');
  if (active === 'tokenator' || (active === 'claude' && (providerStatus.helperLead === 'tokenator' || claudeModel.startsWith('tokenator:')))) {
    return 'tokenator';
  }
  if (active === 'codex') {
    return providerStatus.codexAccounts?.active === 'secondary' ? 'codex-secondary' : 'codex';
  }
  return TEAM_SLOTS.some(slot => slot.id === active) ? active : null;
}

function slotAvailability(slot, providerStatus, qoderProbe) {
  if (!providerStatus) return { unavailable: false, connected: true, reason: '' };
  if (slot.executor === 'codex') {
    const accounts = providerStatus.codexAccounts?.accounts || [];
    const acc = accounts.find(item => item.id === slot.accountId);
    if (providerStatus.codexAccounts && !acc) return { unavailable: true, connected: false, reason: 'аккаунт не подключён' };
    if (acc?.authenticated === false) return { unavailable: true, connected: false, reason: 'нужен вход' };
    if (acc?.quota?.state === 'exhausted') return { unavailable: true, connected: true, reason: 'квота' };
    return { unavailable: false, connected: true, reason: '' };
  }
  if (slot.executor === 'qoder') {
    if (qoderProbe && !qoderProbe.installed) return { unavailable: true, connected: false, reason: 'не установлена' };
    if (qoderProbe && qoderProbe.authenticated === false) return { unavailable: true, connected: false, reason: 'нужен вход' };
    return { unavailable: false, connected: true, reason: '' };
  }
  if (slot.executor === 'tokenator') {
    if (providerStatus.aggregatorConfigured === false) return { unavailable: true, connected: false, reason: 'нужен ключ шлюза' };
    return { unavailable: false, connected: true, reason: '' };
  }
  const row = (providerStatus.availability || []).find(item => item.executor === slot.executor);
  const sample = row?.observation;
  if (sample?.service === 'unavailable' || sample?.service === 'missing') {
    return { unavailable: true, connected: false, reason: 'не установлена' };
  }
  if (sample?.auth === 'required') return { unavailable: true, connected: false, reason: 'нужен вход' };
  if (sample?.service !== 'available' || sample?.auth !== 'authenticated') {
    return { unavailable: false, connected: false, reason: 'подключение не проверено' };
  }
  const blocked = (row.blocks || []).some(block => block.kind === 'quota' && block.until > Date.now());
  if (blocked || sample.quota?.state === 'exhausted') return { unavailable: true, connected: true, reason: 'квота' };
  return { unavailable: false, connected: true, reason: '' };
}

export function neuroTeamDirective(team, providerStatus, qoderProbe) {
  const unavailable = TEAM_SLOTS.filter(slot => slotAvailability(slot, providerStatus, qoderProbe).unavailable)
    .map(slot => slot.id);
  return team.promptDirective({ leadSlot: resolveLeadSlot(providerStatus), unavailable });
}

export function reserveTeamHelper(team, providerStatus, { packageId, qoderProbe, taskType, weight } = {}) {
  const unavailable = TEAM_SLOTS.filter(slot => slotAvailability(slot, providerStatus, qoderProbe).unavailable ||
    providerStatus?.helperRoster?.some(row => row.id === slot.helperId && row.enabled === false)).map(slot => slot.id);
  // The selected mode may be Auto or may have changed while this turn is running.
  const leadSlot = resolveLeadSlot({ ...providerStatus, selection: { mode: 'auto' } });
  return team.reserve({ packageId, unavailable, leadSlot, taskType, weight, helperOnly: true, unique: true });
}

export function enrichNeuroTeamSnapshot(team, providerStatus = null, qoderProbe = null) {
  const leadSlot = resolveLeadSlot(providerStatus);
  const unavailable = [];
  const availMap = new Map();
  for (const slot of TEAM_SLOTS) {
    const status = slotAvailability(slot, providerStatus, qoderProbe);
    availMap.set(slot.id, status);
    if (status.unavailable) unavailable.push(slot.id);
  }
  const view = team.snapshot({ leadSlot, unavailable });
  const catalog = Array.isArray(providerStatus?.executorCatalog) ? providerStatus.executorCatalog : [];
  const codexAccounts = providerStatus?.codexAccounts?.accounts || [];
  const enrichedSlots = view.slots.map(slot => {
    const avail = availMap.get(slot.id) || { unavailable: false, connected: true, reason: '' };
    const acc = slot.executor === 'codex' ? codexAccounts.find(item => item.id === slot.accountId) : null;
    const cat = catalog.find(item => item.id === slot.executor) || null;
    const claudeCat = slot.id === 'tokenator' ? catalog.find(item => item.id === 'claude') : null;
    const rawModels = slot.id === 'tokenator'
      ? [...(cat?.models || []), ...(claudeCat?.models || [])].filter(item => String(item.value).startsWith('tokenator:'))
      : (cat?.models || []).filter(item => !String(item.value).startsWith('tokenator:'));
    const configured = cat?.model || providerStatus?.executorSettings?.[slot.executor]?.model || '';
    const currentModel = slot.id !== 'tokenator' && String(configured).startsWith('tokenator:') ? '' : configured;
    const modelLabel = (rawModels.find(item => item.value === currentModel)?.label || currentModel)
      .replace(/^Агрегатор · /, '');
    const title = acc?.nick ? acc.nick : slot.title;
    const note = [modelLabel || null, slot.paid && !/· платно$/.test(modelLabel) ? 'платная' : null].filter(Boolean).join(' · ');
    return {
      ...slot,
      title,
      note,
      model: currentModel,
      reasoning: cat?.reasoning || null,
      modelOptions: rawModels,
      reasoningOptions: slot.id === 'tokenator' ? [] : (cat?.reasoningOptions || []),
      connected: avail.connected,
      physicallyConnected: avail.connected,
      unavailableReason: avail.reason,
      ...(slot.executor === 'codex' ? { accountNick: acc?.nick || '' } : {}),
    };
  });
  const leadItem = enrichedSlots.find(slot => slot.id === leadSlot) || null;
  return {
    ...view,
    slots: enrichedSlots,
    lead: {
      id: leadSlot,
      title: leadItem?.title || 'Ведущая',
      model: leadItem?.model || '',
    },
  };
}
