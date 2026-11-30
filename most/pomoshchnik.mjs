// Помощники ведущей: временный приоритет Sonus задаёт helper-policy.mjs, оба только читают.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { dshTurn } from './dsh-turn.mjs'
import { antigravityTurn } from './antigravity-cli.mjs'
import { claudeTurn } from './claude-turn.mjs'
import { codexExec } from './codex-cli.mjs'
import { HELPER_ROSTER, engineDataDirectory, helperRoster, helperSelection } from './helper-policy.mjs'
import { createCodexAccounts } from './codex-accounts.mjs'
import { createNeuroTeam } from './neuro-team.mjs'
import { isTokenator, TOKENATOR_RESERVE_DEFAULT } from './tokenator.mjs'
import { redactAndTruncate, redactSecrets, runWithOutputContract, DEFAULT_HELPER_SCHEMA } from './helper-contract.mjs'
import { startHelperActivity } from './helper-activity.mjs'
import { recordSpend, usageEvent } from './token-spend.mjs'

export const HELPERS = [...HELPER_ROSTER.map(row => row.id), 'tokenator']
export function helperPrompt(prompt) {
  return 'Ты — помощница ведущей Джинни. Ты не одна в репозитории. Только чтение: не менять файлы, ' +
    'не получать/освобождать смену, не запускать помощников, не читать секреты, не вызывать платные API. ' +
    'При затруднении верни вопрос ведущей. Результат верни ведущей по-русски с путями и фактами; ' +
    'ведущая сохраняет результат и проверяет его.\n\n' + prompt
}
export function worktreeHelperPrompt(prompt, { worktreePath, allowPaths = [], runId = null, generation = null } = {}) {
  const scopeText = allowPaths.length ? allowPaths.map(item => `- ${item}`).join('\n') : '- (не задано)'
  const meta = [runId ? `runId=${runId}` : null, generation != null ? `generation=${generation}` : null].filter(Boolean).join(', ')
  return [
    'Ты — помощница-писательница ведущей Джинни в изолированном git worktree.',
    `Рабочая папка: ${worktreePath || '(текущая)'}${meta ? ` (${meta})` : ''}.`,
    'Разрешено изменять, создавать и удалять ТОЛЬКО файлы внутри следующих разрешённых путей:',
    scopeText,
    'Строгие запреты:',
    '- Не трогай файлы за пределами разрешённых путей (ни чтение секретов, ни запись в основной репозиторий).',
    '- Не переключай ветки и не выполняй git commit/push/reset/clean.',
    '- Не вызывай agent_shift.py, не запускай других помощников и платные API.',
    'После завершения верни ведущей структурированный отчёт по-русски: список изменённых/созданных файлов, выполненные проверки с точными результатами и оставшиеся пробелы или риски.',
    '',
    prompt
  ].join('\n')
}
export function qoderArgs({ prompt, cwd, model = 'Efficient', env = process.env }) {
  return ['--config-dir', env.DZHINNI_QODER_CONFIG_DIR || join(env.LOCALAPPDATA || cwd, 'Qoder'), '--cwd', cwd,
    '--model', model, '--permission-mode', 'dont_ask', '--strict-mcp-config',
    '--mcp-config', '{"mcpServers":{}}', '--setting-sources', '',
    '--tools', 'Read,Grep,Glob', '--output-format', 'stream-json', '-p', prompt]
}
export function qoderHelper({ prompt, cwd, model, env = process.env, onEvent = () => {} }) {
  const exe = env.DZHINNI_QODER_CLI || 'qodercli'
  if (env.DZHINNI_QODER_CLI && !existsSync(exe)) throw new Error('Не найден Qoder CLI: ' + exe)
  return new Promise((resolveResult, reject) => {
    const child = spawn(exe, qoderArgs({ prompt, cwd, model, env }), {
      cwd, env, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
    let result = null, stderr = '', texts = []
    createInterface({ input: child.stdout }).on('line', line => {
      let event
      try { event = JSON.parse(line) } catch { return }
      onEvent(event)
      if (event.type === 'result') result = event
      if (event.type === 'assistant') for (const block of event.message?.content || [])
        if (block.type === 'text') texts.push(block.text)
    })
    child.stderr.on('data', data => { stderr = (stderr + data.toString()).slice(-2000) })
    child.once('error', reject)
    child.once('close', code => {
      const answer = String(result?.result || texts.join('\n\n')).trim()
      if (code !== 0 || result?.is_error || !answer)
        reject(new Error('Qoder: ' + (result?.result || stderr || 'нет подтверждённого ответа') + ' (код ' + code + ')'))
      else resolveResult(answer)
    })
  })
}
// Порт моста этого экземпляра: у клиента он лежит в .ally-client.json рядом с папкой most,
// у владельца — в окружении. Ошибка порта отправила бы поручение в чужой мост.
export function bridgePort(env = process.env) {
  const fromEnv = Number(env.DZHINNI_PORT)
  if (Number.isInteger(fromEnv) && fromEnv > 1024 && fromEnv < 65536) return fromEnv
  try {
    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '..', '.ally-client.json'), 'utf8'))
    const fromManifest = Number(manifest.port)
    if (Number.isInteger(fromManifest) && fromManifest > 1024 && fromManifest < 65536) return fromManifest
  } catch {}
  return 8798
}
export async function helperTurn({ executor = 'auto', prompt, cwd = process.cwd(), model, onEvent, storage = engineDataDirectory(), writeWorktree = null, onChild,
  structured = false, schema = DEFAULT_HELPER_SCHEMA, maxRetries = 1, maxChars = 32000, leadAttempt = null, label = '', onSelected,
  teamPort = bridgePort() }) {
  const accounts = createCodexAccounts({ storage, repo: cwd })
  const connected = new Set(accounts.snapshot().accounts.map(account => account.id))
  const codexSlots = { codex: 'primary', 'codex-secondary': 'secondary' }
  const roster = helperRoster(storage).snapshot().filter(row => !codexSlots[row.id] || connected.has(codexSlots[row.id]))
  let packageId = null
  if (executor === 'team') {
    if (!leadAttempt || writeWorktree) throw new Error('Для команды Team нужен ID текущего хода и режим чтения')
    const digest = createHash('sha256').update(prompt.trim()).digest('hex')
    if (!Number.isInteger(teamPort) || teamPort < 1024 || teamPort > 65535) throw new Error('Неверный порт локального моста')
    const response = await fetch(`http://127.0.0.1:${teamPort}/api/neuro-team/dispatch`, {
      method: 'POST', headers: { 'x-dzhinni': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ leadAttempt, digest }), signal: AbortSignal.timeout(5000), redirect: 'error',
    })
    const routing = await response.json()
    if (!response.ok || !routing.ok) throw new Error(routing.error || 'Мост не выдал пакет помощнице')
    executor = routing.slotId
    packageId = routing.packageId
  }
  if (codexSlots[executor] && !connected.has(codexSlots[executor])) {
    throw new Error('Сначала подключи этот аккаунт Codex на компьютере')
  }
  const selected = executor === 'tokenator' ? { executor, model } : helperSelection({ executor, model, roster })
  executor = selected.executor
  model = selected.model
  if (executor === 'deepseek' || executor === 'tokenator') {
    if (!createNeuroTeam({ storage }).canLaunch(executor)) throw new Error('Платный помощник требует включения и доли выше 0%')
    if (executor === 'tokenator') {
      if (writeWorktree) throw new Error('Агрегатор поддерживает только режим чтения')
      if (!model && existsSync(join(storage, 'engine.json'))) {
        model = JSON.parse(readFileSync(join(storage, 'engine.json'), 'utf8')).executorSettings?.tokenator?.model
      }
      model ||= TOKENATOR_RESERVE_DEFAULT
      if (!isTokenator(model)) throw new Error('Выбери модель агрегатора (OpenRouter)')
    }
  }
  onSelected?.({ executor, model })

  const providerTurn = (turnPrompt, emit) => {
    if (writeWorktree) {
      if (!writeWorktree.path || !Array.isArray(writeWorktree.allowPaths) || !writeWorktree.allowPaths.length) {
        throw new Error('Для записи в worktree требуются путь и непустой список разрешённых путей')
      }
      if (executor === 'qoder') {
        throw new Error('Qoder поддерживает только режим чтения и не может писать в worktree')
      }
      const args = {
        prompt: worktreeHelperPrompt(turnPrompt, {
          worktreePath: writeWorktree.path,
          allowPaths: writeWorktree.allowPaths,
          runId: writeWorktree.runId,
          generation: writeWorktree.generation
        }),
        cwd: writeWorktree.path,
        model,
        onEvent: emit,
        onChild
      }
      if (executor === 'codex' || executor === 'codex-secondary') {
        return codexExec({ ...args, readOnly: false, sandboxMode: 'workspace-write', env: accounts.envFor(codexSlots[executor]) })
      }
      return executor === 'antigravity' ? antigravityTurn({ ...args, readOnly: false, live: false, pool: null })
        : executor === 'claude' ? claudeTurn({ ...args, readOnly: false, live: false })
        : dshTurn({ ...args, readOnly: false })
    }

    const args = { prompt: helperPrompt(turnPrompt), cwd, model, onEvent: emit, onChild }
    if (executor === 'codex' || executor === 'codex-secondary') {
      return codexExec({ ...args, readOnly: true, env: accounts.envFor(codexSlots[executor]) })
    }
    return executor === 'antigravity' ? antigravityTurn({ ...args, readOnly: true, live: false, pool: null })
      : executor === 'claude' || executor === 'tokenator' ? claudeTurn({ ...args, readOnly: true, ...(executor === 'tokenator' ? { live: false } : {}) })
      : executor === 'deepseek' ? dshTurn({ ...args, readOnly: true }) : qoderHelper(args)
  }
  const executeTurn = async turnPrompt => {
    let usage = null
    try {
      return await providerTurn(turnPrompt, event => {
        usage = usageEvent(event) || usage
        onEvent?.(event)
      })
    } finally {
      recordSpend(storage, { kind: 'helper', usage })
    }
  }

  const turnStarted = Date.now()
  const finishActivity = startHelperActivity(storage, leadAttempt, executor, label)
  const record = (outcome, attempts = 1, quotaError = false) => {
    finishActivity(outcome)
    if (!storage || writeWorktree) return
    try {
      createNeuroTeam({ storage }).recordOutcome({
        packageId,
        slotId: executor,
        model: model || null,
        durationMs: Math.max(0, Date.now() - turnStarted),
        acceptedFirstTry: outcome === 'returned' && attempts === 1,
        reworks: Math.max(0, attempts - 1),
        transportOutcome: outcome,
        leadAttempt,
        quotaError,
      })
    } catch {}
  }
  try {
    if (structured) {
      const res = await runWithOutputContract({ runTurn: executeTurn, prompt, schema, maxRetries, maxChars })
      record(res.ok ? 'returned' : 'contract_failed', res.attempts)
      return res
    }
    const rawAnswer = await executeTurn(prompt)
    record('returned')
    return redactAndTruncate(rawAnswer, { maxChars }).text
  } catch (error) {
    record('failed', 1, /quota|rate.?limit|429|лимит|квот/i.test(String(error?.message || '')))
    throw error
  }
}
// node projects/dzhinni/most/pomoshchnik.mjs team|auto|codex|deepseek|qoder|antigravity задание.txt результат.json [модель] [--structured]
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const rawArgs = process.argv.slice(2)
  const structured = rawArgs.includes('--structured')
  const leadArg = rawArgs.find(arg => arg.startsWith('--lead-attempt='))
  const labelArg = rawArgs.find(arg => arg.startsWith('--label='))
  const leadAttempt = leadArg?.slice('--lead-attempt='.length) || null
  if (leadArg && !/^[a-zA-Z0-9_-]{1,100}$/.test(leadAttempt || '')) throw Error('Неверный ID попытки ведущей')
  const [executor, input, output, model] = rawArgs.filter(arg => arg !== '--structured' && arg !== leadArg && arg !== labelArg)
  if (!input || !output) throw new Error('Нужны исполнитель, файл задания и файл результата')
  const started = Date.now(), events = []
  let selected = { executor, model }
  try {
    const result = await helperTurn({ executor, model, structured, leadAttempt, label: labelArg?.slice('--label='.length), prompt: readFileSync(input, 'utf8'),
      onSelected(value) { selected = value },
      onEvent(event) { events.push(event) } })
    const answer = structured ? result.raw : result
    writeFileSync(output, JSON.stringify({ ...selected, requestedModel: selected.model || null,
      seconds: Math.round((Date.now() - started) / 1000), answer, ...(leadAttempt ? { leadAttempt } : {}),
      ...(structured ? { structured: result } : {}),
      events: redactSecrets(events).value }, null, 2))
    console.log(answer)
  } catch (error) {
    const safeError = redactAndTruncate(error.message, { maxChars: 2000 }).text
    writeFileSync(output, JSON.stringify({ ...selected, seconds: (Date.now() - started) / 1000, error: safeError, events: redactSecrets(events).value }, null, 2))
    console.error(safeError); process.exitCode = 1
  }
}
