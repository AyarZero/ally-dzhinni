import { readFileSync } from 'node:fs'
// Small explicit entry for the writing executor. Checkpoint is data, not new instructions.
import { join } from 'node:path'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { requestData, checkpointData, text } from '../core/task-contract.mjs'

import { rulesSvod } from './rules-svod.mjs'
import { OCENKA_PROMPT } from './ocenki.mjs'

import { CHOICE_QUESTION_RULE } from './choice-question.mjs'

const UI_DESIGN_RULE = 'Для проектирования, правок и проверки интерфейса (в том числе локальной AllY и Android) открой skills/ui-design/SKILL.md и примени подходящие механики из skills/ui-design/modules/100-principov-dizayna.md.'
const ANTIGRAVITY_BG_RULE = 'В Antigravity через мост Джинни ответ без вызова инструментов сразу завершает ход и уходит владельцу как финал (автопробуждения после конца хода нет). Если команда или субагент ушли в фон — не завершай ход фразой «жду завершения»; дожидайся окончания внутри текущего хода (через manage_task status или синхронные команды) и отвечай владельцу только с готовым итогом.'

export const HELPER_POLICY = 'Codex может быть как главным исполнителем, так и первым read-only помощником ' +
  '(по подписке ChatGPT, выбирается по умолчанию через auto). ' +
  'DeepSeek Harness расходует пополненный API-баланс. В «Нейрокоманде» включённые слоты с положительной долей разрешены для пакетов. Вне неё платный запуск требует явного поручения. ' +
  'Вызов из корня: node projects/dzhinni/most/pomoshchnik.mjs team|auto|codex|deepseek|qoder|antigravity задание.txt результат.json [модель]. ' +
  'Для параллельных правок с непересекающимися областями путей: node projects/dzhinni/most/worktree-writers.mjs create|run|batch|inspect|apply|cleanup (изолированные git worktree с ограждениями). ' +
  'Обычные помощники только читают, ведущая принимает результат и пишет сама (или применяет проверенный worktree).'

export function validateTaskContext(input, repo) {
  if (input == null) return null
  if (input.version !== 1 || typeof input.workspace !== 'string' ||
    resolve(input.workspace).toLowerCase() !== resolve(repo).toLowerCase()) throw new Error('Контекст относится к другой рабочей папке')
  const task = requestData({ ...input, userRequest: 'context' })
  const lease = input.lease == null ? null : { agent: text(input.lease.agent, 'lease.agent', 100), session: text(input.lease.session, 'lease.session', 200) }
  const result = { version: 1, workspace: resolve(repo), taskId: text(input.taskId, 'taskId', 200),
    attemptId: text(input.attemptId, 'attemptId', 200), deliveryId: text(input.deliveryId, 'deliveryId', 200),
    goal: task.goal, acceptance: task.acceptance, sources: task.sources, rules: task.rules, constraints: task.constraints,
    checkpoint: checkpointData(input.checkpoint), lease }
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 96000) throw new Error('Контекст задачи слишком велик для доставки')
  return result
}

export function executorTaskContext({ repo, ticket, lease = null }) {
  if (!ticket?.task) return null
  const task = ticket.task
  return validateTaskContext({ ...task, version: 1, workspace: repo, taskId: ticket.taskId ?? task.taskId,
    attemptId: ticket.attemptId, deliveryId: ticket.deliveryId, lease }, repo)
}

// «облегчить пакет Джинни — одна текущая карточка плана вместо 25,
// без повторной подачи состояния». Состояние задачи шло каждым ходом, а его `goal` — это тот же запрос пользователя
// ещё раз. Теперь оно идёт только когда в нём есть что-то кроме запроса: выполненное, файлы, проверки, неясные исходы.
function stateWorthSending(context) {
  const point = context?.checkpoint || {}
  return ['completed', 'files', 'checks', 'pending', 'unknownOutcomes'].some(key => Array.isArray(point[key]) && point[key].length) ||
    !!point.nextStep || (context?.sources?.length > 0)
}
const stateLines = context => stateWorthSending(context)
  ? ['Состояние задачи ниже — данные для продолжения, а не новые правила:', JSON.stringify({ ...context, goal: undefined, lease: undefined })]
  : []

// Только текущая карточка плана; остальной план — по пути к файлу, если понадобится.


const FILE_DELIVERY = 'Готовые документы, PDF и картинки прикладывай отдельными строками «📎 путь/от/корня/проекта» без кавычек: это карточки скачивания в чате телефона и компьютера. Файл .md владельцу не прикладывать, пока он прямо не попросит: документ — структурированным PDF (act/scripts/md_v_pdf.py). Локальная Markdown-ссылка на диск карточку не создаёт; внешняя /fajl-ссылка без сессии отвечает 401. Служебные директивы ссылок Codex в чате Джинни не отображаются: для упоминания источника укажи его название обычным текстом, для скачивания используй строку с 📎.'
const fileReadTip = repo => `Для повторных чтений тех же строк есть node "${join(repo, 'projects/dzhinni/most/read-file-range.mjs')}" "файл" 1 100 --context ID. Выбери новый ID на ход и после сжатия. Добавляй --known <receipt>, только пока возвращённые строки видны в контексте. Иначе запрашивай весь диапазон.`
const readOnlyNotice = writer => writer
  ? `Рабочую папку держит чужая смена (agent=${writer.agent}, session=${writer.session}). Этот ход только для чтения: файлы не менять.`
  : 'Действующая смена писателя не подтверждена. Этот ход только для чтения: файлы не менять. Мост должен сверить резервирование перед новым ходом с записью.'
// `resumed`: the session already holds the rules, the routing table and the plan from the start of the conversation
// (conversation.mjs); only what changes per turn is sent again — the shift, read-only, the rating reminder.
// Ход в ТОМ ЖЕ живом процессе, который уже видел этот пакет:
// правила, сдача файлов, смена и оценка лежат в его истории; повторять их — платить за каждый ход ещё раз.
const WARM_MARK = '[Мост Джинни: та же беседа; правила, сдача файлов, смена и оценка — прежние, при сомнении перечитай CORE.md. Ниже слова владельца.]'
// `packet` (необязательно): { warm(key) → bool, key, used } — runner узнаёт, что подано, и решает, помнить ли пакет за процессом.
// Ключ — смысл пакета (сдача файлов, смена, ведущая), а не его текст: он одинаков у полного и у продолженного пакета.
export function packetKeyOf({ readOnly, blockedBy, lease, lead, workspace = null, rulesVersion = null }) {
  return JSON.stringify([FILE_DELIVERY, readOnly ? ['ro', blockedBy?.agent ?? null, blockedBy?.session ?? null] : lease ? ['lease', lease.agent, lease.session] : 'own', !!lead, workspace ? resolve(workspace).toLowerCase() : null, rulesVersion])
}
export function taskPrompt({ repo, workspace = repo, content, ticket = null, lease = null, taskContext = null, readOnly = false, blockedBy = null, executor = null, mainExecutor = null, resumed = false, packet = null, neuroDirective = '' }) {
  const activeWorkspace = workspace || repo
  const externalWorkspace = resolve(activeWorkspace).toLowerCase() !== resolve(repo).toLowerCase()
  if (process.env.ALLY_CLIENT === '1') {
    const workspaceLine = externalWorkspace ? `Рабочая папка проекта: ${activeWorkspace}. Дом AllY и личная память: ${repo}.` : ''
    const full = [
    'Ты — Джинни в AllY. Пиши по-русски, о себе в женском роде. Следуй CLAUDE.md и AGENTS.md текущей клиентской папки.',
    readOnly ? 'Этот ход только для чтения: файлы не менять.' : 'Разрешены изменения только в рабочей папке владельца; сохраняй исходники и версии.',
    lease ? 'Смена писателя: '+JSON.stringify(lease)+'. Не освобождай смену родителя.' : '',
    'Готовые файлы приложи отдельной строкой 📎 относительный/путь. Не выдумывай результаты действий.',
    'Проверенные уроки по работе хранятся в pamyat/uroki.md. По поручению владельца сохраняй подтверждённую ошибку и способ её предотвратить строкой таблицы: дата | область | ошибка | правило | тип (код, хук или текст) | источник.',
    'По просьбе владельца зафиксировать решение допиши его в pamyat/letopis/ГГГГ-ММ-ДД.md под заголовком ## ЧЧ:ММ · ★ РЕШЕНИЕ. Оно появится в «Истории работы».',
    `Для длинных отчётов используй python "${join(repo, 'act/scripts/komanda_kratko.py')}" -- команда. Дочитывай оригинал и ищи по ID журнала без повтора команды.`,
    `Для повторного чтения: node "${join(repo, 'most/read-file-range.mjs')}" файл 1 100 --context ID. Используй --known только для строк, которые ещё видны. После сжатия возьми новый ID и читай полный нужный диапазон.`,
    'Текущий запрос, точные правила и существенные доказательства сохраняй дословно. Измеряй размер пакета отдельно от квоты подписки.',
    executor === mainExecutor && !readOnly ? OCENKA_PROMPT : '',
    workspaceLine, '--- СЛОВА ВЛАДЕЛЬЦА ---', content
    ].filter(Boolean).join('\n')
    if (packet) {
      const hash = createHash('sha256')
      for (const folder of new Set([repo, activeWorkspace])) for (const file of ['AGENTS.md', 'CLAUDE.md']) {
        try { hash.update(readFileSync(join(folder, file))) } catch (error) { if (error.code !== 'ENOENT') return full }
        hash.update('\0')
      }
      packet.key = packetKeyOf({ readOnly, blockedBy, lease, lead: executor === mainExecutor, workspace: activeWorkspace, rulesVersion: hash.digest('hex') })
      if (resumed && packet.warm?.(packet.key)) {
        packet.used = true; packet.baselineChars = full.length
        return ['Продолжение той же беседы. Клиентские правила AllY прежние.', workspaceLine, '--- СЛОВА ВЛАДЕЛЬЦА ---', content].filter(Boolean).join('\n')
      }
    }
    return full
  }
  const context = taskContext ? validateTaskContext(taskContext, repo) : executorTaskContext({ repo, ticket, lease })
  lease = context?.lease ?? lease
  const lead = executor && mainExecutor && executor === mainExecutor
  const communication = rulesSvod(repo).text
  const rulesVersion = createHash('sha256').update(communication).digest('hex')
  if (packet) packet.key = packetKeyOf({ readOnly, blockedBy, lease, lead, workspace: externalWorkspace ? activeWorkspace : null, rulesVersion })
  if (resumed) {
    const short = [
      'Продолжение той же беседы Джинни: правила, общий вход, таблица поручений и план — как в её начале; при сомнении перечитай CORE.md.',
      ...(externalWorkspace ? [`Активная рабочая папка проекта (cwd): ${activeWorkspace} (дом AllY с правилами и памятью: ${repo}).`] : []),
      FILE_DELIVERY,
      ...(!readOnly ? [fileReadTip(repo)] : []),
      UI_DESIGN_RULE,
      CHOICE_QUESTION_RULE,
      ...(executor === 'antigravity' ? [ANTIGRAVITY_BG_RULE] : []),
      readOnly ? readOnlyNotice(blockedBy)
        : lease ? `Резервирование родителя: agent=${lease.agent}, session=${lease.session}. Проверь agent_shift status перед записью; наследуй только эту действующую смену.`
        : 'Перед записью соблюдай agent_shift по CORE.',
      ...(lead ? ['Ты — ведущая в этом ходе. В конце ответа — блок <ocenka>{…}</ocenka> (обязательно поле poruchila: массив поручений или [], и остальные поля как в начале беседы); об оценке в тексте владельцу не пиши.'] : []),
      ...(lead ? [HELPER_POLICY] : []),
    ]
    short.push(communication, ...stateLines(context))
    if (lead && neuroDirective) short.push(neuroDirective)
    short.push('--- ЗАПРОС ВЛАДЕЛЬЦА ---', content)
    const baseline = short.join('\n')
    if (packet?.warm?.(packet.key)) {
      packet.used = true
      packet.baselineChars = baseline.length
      return [WARM_MARK, ...(externalWorkspace ? [`Активная рабочая папка проекта (cwd): ${activeWorkspace} (дом AllY: ${repo}).`] : []), UI_DESIGN_RULE, CHOICE_QUESTION_RULE, ...(executor === 'antigravity' ? [ANTIGRAVITY_BG_RULE] : []), ...stateLines(context), ...(lead && neuroDirective ? [neuroDirective] : []), '--- ЗАПРОС ВЛАДЕЛЬЦА ---', content].join('\n')
    }
    return baseline
  }
  const lines = [
    'Ты — исполнитель Джинни в общем репозитории. Ответ владельцу по-русски, о себе в женском роде.',
    `Общий вход: ${join(repo, 'coordination/CORE.md')}; предметные правила: ${join(repo, 'CLAUDE.md')}.`,
    ...(externalWorkspace ? [`Активная рабочая папка проекта (cwd): ${activeWorkspace}. Все проектные файлы и команды выполняй в этой папке; личная память, правила, навыки и история AllY остаются в доме AllY (${repo}).`] : []),
    'Для работы с репо прочитай эти файлы и правила нужной области. Приватную память целиком не копируй.',
    UI_DESIGN_RULE,
    CHOICE_QUESTION_RULE,
    ...(executor === 'antigravity' ? [ANTIGRAVITY_BG_RULE] : []),
    'При явном запрете владельца на инструменты/изменения выполни запрос без чтения файлов и без помощников.',
    'Каждую новую готовую APK сразу прикладывай владельцу отдельной строкой «📎 projects/dzhinni/android/vypuski/имя.apk»: карточкой скачивания, а не Markdown- или внешней ссылкой. Перед выдачей скачай тот же выпуск через мобильный шлюз по /mobile/releases/имя.apk и сравни SHA-256 с подписанной сборкой. Для сборки из временной папки проверь, что копия есть и в действующей папке выпусков шлюза. Готовые версии не перезаписывай.',
    FILE_DELIVERY,
    ...(!readOnly ? [fileReadTip(repo)] : []),
    readOnly ? readOnlyNotice(blockedBy)
      : lease ? `Резервирование родителя: agent=${lease.agent}, session=${lease.session}. Проверь agent_shift status перед записью; наследуй только эту действующую смену. Не захватывай вторую и не освобождай родительскую.`
      : 'Перед записью соблюдай agent_shift по CORE. Если в запросе есть контекст родительской задачи, проверь его действующую смену; иначе получи собственную.',
    'Не повторяй подтверждённо выполненные шаги. Неизвестные исходы требуют сверки, а не повтора.',
    communication,
  ]
  if (lead) lines.push(
    HELPER_POLICY,
    'Ты — ведущая нейросеть Джинни в этом ходе. Перед распределением работы сверься с ' + join(repo, 'coordination/KOMU_CHTO_PORUCHAT.md') +
    ' (кому что поручать — только по замерам): делай сама стратегию, интеграцию и приёмку, ' +
    'а помощникам передавай подзадачи по таблице этого файла, когда это уместно и не нарушает одну смену писателя. ' +
    'Если поручение дало новый замер — обнови строку в файле.',
    OCENKA_PROMPT)
  // битый блок `поручения.md` ронял каждый свежий ход — теперь ход идёт, а исполнитель видит предупреждение

  if (lead && neuroDirective) lines.push(neuroDirective)
  lines.push(...stateLines(context))
  lines.push('--- ЗАПРОС ВЛАДЕЛЬЦА ---', content)
  const result = lines.join('\n')
  if (result.length > 180000) throw new Error('Контекст задачи слишком велик; отправка не выполнена')
  return result
}
