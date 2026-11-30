import { DatabaseSync } from 'node:sqlite'
import { appendFile, open, readFile } from 'node:fs/promises'

export function replyHistory(file) {
  const published = new Set()
  const unreported = new Set()
  let failedWrite = null
  const identity = message => message?.responseId ? 'reply:' + message.responseId
    : message?.messageId ? 'message:' + message.messageId : null
  function scan(raw) {
    for (const line of raw.split('\n')) {
      if (!line.includes('"responseId"') && !line.includes('"messageId"')) continue
      try {
        const id = identity(JSON.parse(line))
        if (id) published.add(id)
      } catch {}
    }
  }
  const append = (text, flush = true) => appendFile(file, text, { encoding: 'utf8', flush })
  async function recover() {
    let bytes = await readFile(file).catch(error => {
      if (error.code === 'ENOENT') return Buffer.alloc(0)
      throw error
    })
    if (bytes.length && bytes.at(-1) !== 10) {
      const boundary = bytes.lastIndexOf(10) + 1
      let complete = false
      try {
        const row = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(boundary)))
        complete = !!row && typeof row === 'object' && !Array.isArray(row)
      } catch {}
      if (complete) await append('\n')
      else {
        const handle = await open(file, 'r+')
        try { await handle.truncate(boundary); await handle.sync() } finally { await handle.close() }
        bytes = bytes.subarray(0, boundary)
      }
    } else if (bytes.length && identity(failedWrite)) {
      const handle = await open(file, 'a')
      try { await handle.sync() } finally { await handle.close() }
    }
    const raw = bytes.toString('utf8')
    scan(raw)
    const id = identity(failedWrite)
    if (published.has(id)) unreported.add(id)
    failedWrite = null
    return raw
  }
  return {
    recover,
    // Caller serializes changes to the shared history file.
    async add(message) {
      if (failedWrite) await recover()
      const id = identity(message)
      if (published.has(id)) return unreported.delete(id)
      try { await append(JSON.stringify(message) + '\n', !!id) }
      catch (error) { failedWrite = message; throw error }
      if (id) published.add(id)
      return true
    },
  }
}

// A saved reply can be delivered again after a crash without asking the model again.
// The history sink must accept the same reply ID without creating another message.
export function replyOutbox(file, deliver) {
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS pending_replies (
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, payload TEXT NOT NULL
    )`)
  const insert = db.prepare('INSERT OR IGNORE INTO pending_replies(id,payload) VALUES(?,?)')
  const next = db.prepare('SELECT id,payload FROM pending_replies ORDER BY seq LIMIT 1')
  const acknowledge = db.prepare('DELETE FROM pending_replies WHERE id=?')
  let drain = Promise.resolve()
  function flush() {
    drain = drain.catch(() => {}).then(async () => {
      let row
      while ((row = next.get())) {
        await deliver(JSON.parse(row.payload))
        acknowledge.run(row.id)
      }
    })
    return drain
  }
  return {
    send(reply) {
      insert.run(reply.id, JSON.stringify(reply))
      return flush()
    },
    flush,
    async close() { await drain.catch(() => {}); db.close() },
  }
}
