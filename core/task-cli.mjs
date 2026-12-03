// Explicit database path only. This CLI never sends prompts or starts executors.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TaskStore } from './task-store.mjs'
import { TaskError } from './task-contract.mjs'
import { delegationAnswer } from './task-delegations.mjs'

const reads = ['list', 'show', 'events', 'helper-result']

export function execute(store, command, data) {
  const { taskId, attemptId, ...input } = data
  if (command === 'init') return { workspace: store.workspace }
  if (command === 'create') return store.create(data)
  if (command === 'list') return store.list()
  if (command === 'show') return store.get(taskId)
  if (command === 'events') return store.events(taskId)
  if (command === 'helper-result') return delegationAnswer(store, taskId, attemptId)
  if (command === 'begin') return store.begin(taskId, input)
  if (command === 'dispatch') return store.claimDispatch(taskId, attemptId, input)
  if (command === 'ack') return store.acknowledge(taskId, attemptId, input)
  if (command === 'checkpoint') return store.checkpoint(taskId, attemptId, input)
  if (command === 'finish') return store.finish(taskId, attemptId, input)
  if (command === 'reconcile') return store.reconcile(taskId, attemptId, input)
  throw new TaskError('INVALID_COMMAND', 'Неизвестная команда')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let store
  try {
    const [command, ...args] = process.argv.slice(2), options = {}
    if (![...reads, 'init','create','begin','dispatch','ack','checkpoint','finish','reconcile'].includes(command)) {
      throw new TaskError('INVALID_COMMAND', 'Команды: init/create/list/show/events/helper-result/begin/dispatch/ack/checkpoint/finish/reconcile; --db FILE [--workspace DIR]; JSON через stdin')
    }
    for (let n = 0; n < args.length; n += 2) {
      if (!['--db','--workspace'].includes(args[n]) || !args[n+1] || options[args[n]]) throw new TaskError('INVALID_INPUT', 'Неверные аргументы')
      options[args[n]] = args[n+1]
    }
    if (!options['--db']) throw new TaskError('INVALID_INPUT', 'Нужен явный --db FILE')
    let raw = ''
    if (!['init','list'].includes(command)) {
      process.stdin.setEncoding('utf8')
      for await (const chunk of process.stdin) {
        raw += chunk
        if (raw.length > 256000) throw new TaskError('INVALID_INPUT', 'Слишком большой JSON')
      }
    }
    const data = raw.trim() ? JSON.parse(raw) : {}
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new TaskError('INVALID_INPUT', 'Нужен JSON-объект')
    store = new TaskStore({ file: options['--db'], workspace: options['--workspace'], readOnly: reads.includes(command) })
    process.stdout.write(JSON.stringify({ ok: true, data: execute(store, command, data) }) + '\n')
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, code: error.code || 'STORE_ERROR',
      error: error instanceof TaskError ? error.message : 'Ошибка хранилища/JSON; выполнение не разрешено' }) + '\n')
    process.exitCode = 1
  } finally { store?.close() }
}
