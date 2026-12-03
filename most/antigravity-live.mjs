import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { ownTree } from './derevo.mjs'

// One writer per conversation; idle processes never receive model prompts.
export function antigravityPool({ start = spawn } = {}) {
  const entries = new Set(), closing = new Map()
  const alive = entry => entry.child.exitCode == null && entry.child.signalCode == null &&
    (!entry.child.stdin || (!entry.child.stdin.destroyed && !entry.child.stdin.writableEnded))
  function drop(entry) {
    entries.delete(entry)
    if (!alive(entry)) return
    if (entry.session && !closing.has(entry.session)) {
      const session = entry.session
      const done = new Promise(resolve => entry.child.once('close', resolve))
        .finally(() => { if (closing.get(session) === done) closing.delete(session) })
      closing.set(session, done)
    }
    try { entry.child.kill() } catch {}
  }
  function launch(spec) {
    const child = ownTree(start(spec.command, spec.args, { cwd: spec.cwd, env: spec.env,
      windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] }))
    const entry = { child, key: spec.key, session: spec.thread || null, pristine: !spec.thread, busy: false, listener: null, stderr: '' }
    entries.add(entry)
    createInterface({ input: child.stdout }).on('line', line => {
      try {
        const raw = JSON.parse(line.replace(/^\uFEFF/, ''))
        if (raw.event === 'init' && raw.conversation_id) entry.session = raw.conversation_id
        // An unsolicited result cannot be attributed to a later message.
        if (!entry.listener && raw.event === 'result') { drop(entry); return }
      } catch {}
      entry.listener?.line(line)
    })
    child.stderr.on('data', data => {
      entry.stderr = (entry.stderr + data.toString()).slice(-8000)
      entry.listener?.stderr?.(data)
    })
    child.stdin.on('error', error => { entry.listener?.error(error); drop(entry) })
    child.once('error', error => { entries.delete(entry); entry.listener?.error(error) })
    child.once('close', code => { entries.delete(entry); entry.listener?.close(code) })
    return entry
  }
  async function acquire(spec) {
    const session = spec.thread
    const previous = [...entries].find(entry => session && entry.session === session && alive(entry))
    if (previous?.busy) throw new Error('Antigravity: сессия уже выполняет ход')
    if (previous && previous.key !== spec.key) drop(previous)
    if (session && closing.has(session)) {
      let timer
      try {
        await Promise.race([closing.get(session), new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Antigravity: остановка прежней сессии не подтверждена')), 15000)
        })])
      } finally { clearTimeout(timer) }
    }
    const found = [...entries].find(entry => !entry.busy && alive(entry) && entry.key === spec.key &&
      (session ? entry.session === session : entry.pristine))
    if (found) { found.busy = true; found.pristine = false; found.stderr = ''; return { entry: found, reused: true } }
    for (const entry of [...entries]) if (!entry.busy) drop(entry)
    const entry = launch(spec); entry.busy = true; entry.pristine = false
    return { entry, reused: false }
  }
  return {
    acquire, drop,
    release(entry, session) { entry.listener = null; entry.busy = false; entry.session = session || entry.session },
    warm(spec) {
      if ([...entries].some(entry => alive(entry) && entry.key === spec.key &&
          (spec.thread ? entry.session === spec.thread : entry.pristine))) return false
      if (spec.thread && (closing.has(spec.thread) || [...entries].some(entry => entry.session === spec.thread))) return false
      for (const entry of [...entries]) if (!entry.busy) drop(entry)
      launch(spec)
      return true
    },
    closeAll() { for (const entry of [...entries]) drop(entry) },
    sessions: () => [...entries].map(entry => ({ session: entry.session, busy: entry.busy, pid: entry.child.pid }))
  }
}

export const antigravityLive = antigravityPool()
