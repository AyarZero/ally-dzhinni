// Daily review of the interaction journal. Scheduled runs only aggregate recorded facts.
import { execFile, execFileSync } from 'node:child_process'
import { appendFile, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { ocenkiDir } from './ocenki.mjs'

const REPO = resolve(import.meta.dirname, '../../..')
const localDay = (date = new Date()) => new Date(date.getTime() - date.getTimezoneOffset() * 60e3).toISOString().slice(0, 10)
const python = args => execFileSync('python', args, { cwd: REPO, encoding: 'utf8', windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' } })
const execute = promisify(execFile)
const log = text => appendFile(join(ocenkiDir(REPO), '.razbor.log'), new Date().toISOString() + ' ' + text + '\n', 'utf8')
const clean = value => String(value ?? '').replace(/[\r\n|]+/g, ' ').trim().slice(0, 500)

const durationCue = /(?:^|[.!?]\s+)((?:(?:и|но)\s+)?(?:(?:запомни|правило)\s*[:,]\s*)?(?:всегда|никогда|впредь|отныне|в дальнейшем|с этого момента|на будущее|по умолчанию|(?:в конце |в )каждого ответа|каждый раз))(?=$|[\s,!.:])/giu
const verbs = '(?:пиши|добавляй|заканчивай|завершай|говори|показывай|предлагай|сверяй|проверяй|используй|сохраняй|спрашивай|уточняй|отвечай|сообщай|указывай|начинай|делай|называй|убирай|убери|исключай|исключи|выводи|прикладывай|фиксируй|держи|выкладывай)'
const boundary = '(?=$|[\\s,!.:])'
const directiveVerb = new RegExp('^[\\s,!:]*(?:(?:слышишь[,\\s]+)?никогда[!,:]?\\s+)?(?:не\\s+)?' + verbs + boundary, 'iu')
const verbStart = new RegExp('(?:^|[.!?]\\s+)((?:не\\s+)?' + verbs + boundary + ')', 'giu')
const sentenceBody = '(?:(?![.!?](?:\\s|$))[^\\n])'
const reverseCue = new RegExp('^' + sentenceBody + '{0,80}?(?:^|[\\s,!:«"\'(])(?:в следующий раз|всегда|никогда|впредь|на будущее|по умолчанию|каждый раз|отныне|в дальнейшем|больше не)' + boundary, 'iu')
const ruleCommand = new RegExp('(?:^|[.!?]\\s+)((?:хватит|перестань)\\s+(?:каждое\\s+(?:своё\\s+)?)?(?:сообщение|ответ|раз)\\s+' + sentenceBody + '+|(?:убери|добавь|запиши|запомни|закрепи)\\s+(?:это\\s+)?правило(?=$|[^а-яё\\w])' + sentenceBody + '*)', 'giu')
const normalizeInstruction = text => text.replace(/\s+/gu, ' ').trim().toLowerCase()

export function extractInstructions(text) {
  let fence = null
  const lines = []
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim()
    const delimiter = /^(`{3,}|~{3,})/.exec(line)?.[0]
    if (delimiter) {
      if (!fence) fence = delimiter
      else if (line === delimiter && delimiter[0] === fence[0] && delimiter.length >= fence.length) fence = null
      continue
    }
    lines.push(fence || line.startsWith('>') || line.startsWith('Ответ на твой вопрос «') ? '' : line)
  }
  const source = lines.join('\n')
  const originals = source.split('\n')
  const masked = source.replace(/«[^»]*»|“[^”]*”|"[^"]*"|```[\s\S]*?```|``[\s\S]*?``|`[^`]*`/gu, quote => quote.replace(/[^\n]/g, ' '))
  const candidates = []
  for (const [i, unquoted] of masked.split('\n').entries()) {
    const add = (start, actionEnd) => {
      const end = /[.!?](?=\s|$)/u.exec(unquoted.slice(actionEnd))
      const candidate = originals[i].slice(start, end ? actionEnd + end.index + 1 : undefined).replace(/\s+/gu, ' ').trim()
      if (!candidate || candidate.endsWith('?')) return
      candidates.push({ position: i * (source.length + 1) + start, text: candidate })
    }
    for (const match of unquoted.matchAll(durationCue)) {
      const cueEnd = match.index + match[0].length
      const action = directiveVerb.exec(unquoted.slice(cueEnd))
      if (!action) continue
      const actionEnd = cueEnd + action[0].length
      add(cueEnd - match[1].length, actionEnd)
    }
    for (const match of unquoted.matchAll(verbStart)) {
      const end = match.index + match[0].length
      if (reverseCue.test(unquoted.slice(end))) add(end - match[1].length, end)
    }
    for (const match of unquoted.matchAll(ruleCommand)) {
      const start = match.index + match[0].length - match[1].length
      add(start, start)
    }
  }
  const found = new Map()
  for (const { text } of candidates.sort((a, b) => a.position - b.position)) {
    const key = normalizeInstruction(text)
    if (!found.has(key)) found.set(key, text)
  }
  return [...found.values()].slice(0, 3)
}

export const directInstruction = text => extractInstructions(text)[0] || null

function recordedInstructions(day, jsonl) {
  const found = new Map()
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue
    let row
    try { row = JSON.parse(line) } catch { continue }
    if (row?.role !== 'user' || row.source !== 'dzhinni-chat' || row.event_type !== 'message.stored' ||
        typeof row.text !== 'string' || !/^msg_[a-f0-9]{32}$/.test(row.message_id) ||
        !/^[a-f0-9]{64}$/.test(row.event_id)) continue
    const at = Date.parse(row.occurred_at)
    if (!Number.isFinite(at) || localDay(new Date(at)) !== day) continue
    for (const text of extractInstructions(row.text)) found.set(row.message_id + ':' + normalizeInstruction(text), {
      at: new Date(at).toISOString(), id: row.message_id, source: row.event_id,
      text: text.replace(/[\\`*[\]_<>&]/g, '\\$&'),
    })
  }
  return [...found.values()].sort((a, b) => a.at.localeCompare(b.at))
}

export function renderReview(day, jsonl, chronicle = '') {
  const rows = []
  let invalid = 0
  for (const line of jsonl.split('\n').filter(line => line.trim())) {
    try {
      const row = JSON.parse(line)
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('Не строка журнала')
      rows.push(row)
    } catch { invalid++ }
  }
  const counts = new Map()
  for (const row of rows) {
    const key = [clean(row.executor) || 'не указан', clean(row.outcome) || 'не указан'].join(' / ')
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  const rated = rows.filter(row => row.ocenka && typeof row.ocenka === 'object')
  const offers = rated.filter(row => clean(row.ocenka.izmenit) || clean(row.ocenka.meshalo))
  const transfers = rows.filter(row => row.handoff && typeof row.handoff === 'object')
  const delegation = rows.flatMap(row => Array.isArray(row.delegation) ? row.delegation
    .filter(event => typeof event?.text === 'string')
    .map(event => `${clean(row.attemptId)} · ${clean(event.text)}`) : [])
  const failedHooks = rows.flatMap(row => Array.isArray(row.hooks) ? row.hooks
    .filter(hook => hook && ['timeout', 'error', 'missing'].includes(hook.status))
    .map(hook => `${clean(row.executor)} · ${clean(row.attemptId)} · ${clean(hook.phase)}/${clean(hook.hook)} · ${hook.status}`) : [])
  const instructions = recordedInstructions(day, chronicle)
  return [
    '# Разбор взаимодействия за ' + day,
    '',
    'Ходов: ' + rows.length + '. С оценкой: ' + rated.length +
      '. С поручениями помощникам: ' + rated.filter(row => row.ocenka.poruchila?.length > 0).length +
      (delegation.length ? '. Ходов с регистрацией запуска помощника: ' + rows.filter(row => Array.isArray(row.delegation) &&
        row.delegation.some(event => event?.status === 'started')).length : '') +
      '. Неразобранных строк журнала: ' + invalid + '.',
    '',
    '## Исполнитель, исход и количество',
    '',
    ...[...counts].sort().map(([key,count]) => '- ' + key + ' — ' + count),
    ...(transfers.length ? [
      '', '## Передачи хода', '',
      ...transfers.map(row => '- ' + clean(row.attemptId) + ' · ' + clean(row.handoff.from) + ' → ' +
        clean(row.handoff.to) + ' · ' + (row.handoff.replyDelivered ? 'ответ доставлен' : 'доставка не подтверждена') +
        ' · ' + clean(row.outcome) + (row.handoff.historyChars >= 0 ? ' · контекст ' + row.handoff.historyChars + ' зн.' : '')),
    ] : []),
    ...(failedHooks.length ? ['', '## Сбои хуков', '', ...failedHooks.map(line => '- ' + line)] : []),
    ...(delegation.length ? ['', '## Поручения и ответы помощников', '', ...delegation.map(line => '- ' + line)] : []),
    ...(instructions.length ? [
      '', '## Указания пользователя для сверки', '',
      ...instructions.map(({ at, id, source, text }) => `- ${at} · \`${id}\` · запись \`${source}\` · «${text}»`),
    ] : []),
    '',
    '## Наблюдения для сверки ведущей',
    '',
    ...offers.map(row => '- ' + (clean(row.at) || 'время неизвестно') + ' · ' + (clean(row.executor) || 'исполнитель неизвестен') +
      ' · ' + (clean(row.taskId) || 'без ID') + ' · ' +
      [clean(row.ocenka.meshalo), clean(row.ocenka.izmenit)].filter(Boolean).join(' → ')),
    ...(offers.length ? [] : ['За день предложений к проверке нет.']),
    '',
    'Правила распределения ведущая меняет после сверки наблюдений с исходом.',
    '',
  ].join('\n')
}

export async function pendingReviews(repo, until = localDay()) {
  const dir = ocenkiDir(repo)
  const names = await readdir(dir).catch(error => { if (error.code === 'ENOENT') return []; throw error })
  const seen = new Set(names)
  return names.filter(name => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)).map(name => name.slice(0, 10))
    .filter(day => day < until && !seen.has('razbor-' + day + '.md')).sort()
}

export async function writeReviews(repo, days, { events = join(repo, 'pamyat', 'letopis', '_events') } = {}) {
  const dir = ocenkiDir(repo)
  const completed = []
  for (const day of days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('Неверная дата разбора: ' + day)
    const [journal, chronicle] = await Promise.all([
      readFile(join(dir, day + '.jsonl'), 'utf8'),
      readFile(join(events, day + '.jsonl'), 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error }),
    ])
    const report = renderReview(day, journal, chronicle)
    try {
      await writeFile(join(dir, 'razbor-' + day + '.md'), report, { encoding: 'utf8', flag: 'wx' })
      completed.push(day)
    } catch (error) { if (error.code !== 'EEXIST') throw error }
  }
  return completed
}

export async function reviewClientJournal(repo) {
  const completed = await writeReviews(repo, await pendingReviews(repo), { events: join(repo, '.ally-data', 'chronicle', '_events') })
  await execute('python', [join(import.meta.dirname, 'gigiena_samouluchsheniya.py'), '--client-root', repo, '--write-json'],
    { cwd: repo, windowsHide: true, timeout: 30000, env: { ...process.env, PYTHONUTF8: '1' } })
  return completed
}

export function startClientReview(repo) {
  let pending = false
  const run = async () => {
    if (pending) return
    pending = true
    try { await reviewClientJournal(repo) }
    catch (error) { console.error('Разбор самоулучшения:', error.message) }
    finally { pending = false }
  }
  void run()
  setInterval(run, 3600e3).unref()
}

async function refreshHygieneSnapshot({ force = false } = {}) {
  const target = join(ocenkiDir(REPO), 'gigiena-latest.json')
  try {
    const info = await stat(target).catch(() => null)
    if (!force && info && localDay(info.mtime) === localDay() && Date.now() - info.mtimeMs < 12 * 3600e3) return
    python(['act/scripts/gigiena_samouluchsheniya.py', '--write-json'])
  } catch (error) {
    await log('гигиена: ' + error.message).catch(() => {})
  }
}

async function scheduledReview() {
  const days = await pendingReviews(REPO)
  if (!days.length) {
    await refreshHygieneSnapshot()
    return
  }
  const session = 'ocenki-razbor-' + localDay()
  const modules = ['act/scripts/agent_shift.py', 'acquire', '--session', session, '--agent', 'codex',
    '--scope', 'суточный разбор журнала оценок']
  const shift = JSON.parse(python(modules))
  if (!shift.acquired) { await log('смена занята — в следующий час'); return }
  try {
    const completed = await writeReviews(REPO, days)
    if (completed.length) {
      const summary = 'Разбор оценок взаимодействия: ' + completed.join(', ') + '. Факты и наблюдения собраны.'
      try { python(['act/scripts/letopisec.py', 'note', summary]) } catch (error) { await log('летопись: ' + error.message) }
      await log('разобрано: ' + completed.join(', '))
    }
    await refreshHygieneSnapshot({ force: completed.length > 0 })
  } finally {
    python(['act/scripts/agent_shift.py', 'release', '--session', session])
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await scheduledReview().catch(async error => {
    await log('ошибка: ' + error.message)
    process.exitCode = 1
  })
}
