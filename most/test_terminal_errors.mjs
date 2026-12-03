import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { antigravityTurn } from './antigravity-cli.mjs'
import { antigravityPool } from './antigravity-live.mjs'
import { codexTurn } from './codex-turn.mjs'

const env = { DZHINNI_AGY_CLI: process.execPath, DZHINNI_AGY_PROXY: 'http://127.0.0.1:18118' }
function idleChild() {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(),
    stderr: new PassThrough(), exitCode: null, signalCode: null, kills: 0 })
  child.kill = () => {
    child.kills++
    setImmediate(() => { child.exitCode = 1; child.emit('close', 1) })
    return true
  }
  return child
}

for (const pooled of [false, true]) {
  for (const style of ['structured', 'log']) {
    test(`Antigravity stops on ${style} quota stderr without result, pooled=${pooled}`, { timeout: 2000 }, async t => {
      const child = idleChild(), start = () => child
      const pool = pooled ? antigravityPool({ start }) : null
      t.after(() => pool?.closeAll())
      const errorLine = style === 'structured'
        ? 'AGY_ERROR: ' + JSON.stringify({ status: 'RESOURCE_EXHAUSTED', error_code: 429, short_error: 'Individual quota reached' })
        : 'E1203 16:15:20.479384 10760 errorreport.go:282] transport error (ResourceExhausted, HTTP 429): Individual quota reached. RESOURCE_EXHAUSTED (code 429)'
      const pending = antigravityTurn({ prompt: 'test', cwd: process.cwd(), env, start, pool,
        onChild: () => setImmediate(() => {
          child.stderr.write('ordinary diagnostic mentioning quota\n')
          child.stderr.write('E1203 diagnostic mentioning RESOURCE_EXHAUSTED without a transport status\n')
          assert.equal(child.kills, 0, 'diagnostic text must not stop the process')
          child.stderr.write(errorLine.slice(0, 18))
          setImmediate(() => child.stderr.write(errorLine.slice(18) + '\n'))
        }) })
      await assert.rejects(pending, error => error.antigravity?.failure?.kind === 'rate_limited')
      assert.equal(child.kills, 1)
      assert.equal(child.exitCode, 1, 'process must stop before rejection')
      if (pool) {
        assert.equal(child.exitCode, 1, 'pooled process must stop before rejection')
        assert.equal(pool.sessions().length, 0)
      }
    })
  }
}

test('Antigravity reports unconfirmed termination when kill fails', { timeout: 18000 }, async () => {
  const child = idleChild()
  child.kill = () => { child.kills++; return false }
  const pending = antigravityTurn({ prompt: 'test', cwd: process.cwd(), env, start: () => child,
    onChild: () => setImmediate(() => child.stderr.write('AGY_ERROR: {"status":"RESOURCE_EXHAUSTED","error_code":429}\n')) })
  await assert.rejects(pending, error => error.stopUnconfirmed === true && /не подтверждена/.test(error.message))
  assert.equal(child.exitCode, null)
  child.exitCode = 1; child.emit('close', 1)
})

test('Codex handles connection-scoped terminal errors without threadId', { timeout: 2000 }, async () => {
  const child = idleChild()
  let disposed = false, closed = false
  await assert.rejects(codexTurn({ prompt: 'test', cwd: 'repo', rpcFactory: ({ onNotification }) => ({
    child, get closed() { return closed },
    dispose() { disposed = true; closed = true; child.kill() },
    close() {},
    async request(method) {
      if (method === 'thread/start') return { thread: { id: 'thread' } }
      setImmediate(() => onNotification({ method: 'error', params: { willRetry: false, error: { message: 'connection failed' } } }))
      return { turn: { id: 'turn' } }
    }
  }) }), /connection failed/)
  assert.equal(disposed, true)
  assert.equal(child.exitCode, 1)
})

test('Codex ignores errors from another thread', { timeout: 2000 }, async () => {
  const child = idleChild()
  const events = []
  const result = await codexTurn({ prompt: 'test', cwd: 'repo', onEvent: event => events.push(event), rpcFactory: ({ onNotification }) => ({
    child, close() {}, async request(method) {
      if (method === 'thread/start') return { thread: { id: 'thread' } }
      setImmediate(() => {
        onNotification({ method: 'error', params: { threadId: 'other', willRetry: false, error: { message: 'other failure' } } })
        onNotification({ method: 'error', params: { threadId: 'thread', willRetry: true, error: { message: 'Selected model is at capacity. Please try a different model.' } } })
        onNotification({ method: 'item/completed', params: { threadId: 'thread', item: { id: 'reply', type: 'agentMessage', text: 'ok' } } })
        onNotification({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status: 'completed' } } })
      })
      return { turn: { id: 'turn' } }
    }
  }) })
  assert.equal(result, 'ok')
  assert.ok(events.some(event => event.type === 'codex.retry' && event.capacity))
})
