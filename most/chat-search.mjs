import { DatabaseSync } from 'node:sqlite'
import { closeSync, existsSync, mkdirSync, openSync, readSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { stripChatDirectives } from './chat-citations.mjs'

export const MAX_QUERY_CHARS = 2048
export const MAX_INDEXED_TEXT_CHARS = 16384

export function buildFtsQuery(rawQuery) {
  return (String(rawQuery ?? '').trim().slice(0, MAX_QUERY_CHARS).match(/[\p{L}\p{N}_]+/gu) || [])
    .slice(0, 32).map(token => `"${token}"*`).join(' ')
}

export function parseHighlights(snippetText, openMark = '\u0001', closeMark = '\u0002') {
  const raw = String(snippetText ?? ''), highlights = []
  let match = false, chunk = ''
  const flush = () => {
    if (!chunk) return
    if (highlights.at(-1)?.match === match) highlights.at(-1).text += chunk
    else highlights.push({ text: chunk, match })
    chunk = ''
  }
  for (let i = 0; i < raw.length;) {
    const mark = openMark && raw.startsWith(openMark, i) ? openMark
      : closeMark && raw.startsWith(closeMark, i) ? closeMark : ''
    if (mark) { flush(); match = mark === openMark; i += mark.length }
    else chunk += raw[i++]
  }
  flush()
  return { text: highlights.map(part => part.text).join(''), highlights }
}

const clamp = (value, min, max, fallback) => Number.isFinite(Number(value))
  ? Math.min(max, Math.max(min, Math.trunc(Number(value)))) : fallback
const signature = buffer => createHash('sha256').update(buffer).digest('hex')
const damaged = error => /corrupt|malformed|not a database|schema|no such (table|column|module|trigger)/i.test(error.message)

function readSlice(path, start, end) {
  const fd = openSync(path, 'r'), buffer = Buffer.alloc(end - start)
  let count = 0
  try {
    while (count < buffer.length) {
      const n = readSync(fd, buffer, count, buffer.length - count, start + count)
      if (!n) break
      count += n
    }
    return buffer.subarray(0, count)
  } finally { closeSync(fd) }
}

function tailSignature(path, end) {
  if (!end || readSlice(path, end - 1, end)[0] !== 10) return ''
  let start = end - 1
  while (start > 0) {
    const lower = Math.max(0, start - 4096), block = readSlice(path, lower, start)
    const newline = block.lastIndexOf(10)
    if (newline >= 0) { start = lower + newline + 1; break }
    start = lower
  }
  return signature(readSlice(path, start, end))
}

export function createChatSearch({ historyPath = join(import.meta.dirname, '.istoriya.jsonl'),
  dbPath = join(dirname(historyPath), 'chat-search.sqlite') } = {}) {
  let db
  const close = () => { if (db) { try { db.close() } finally { db = undefined } } }
  function open() {
    if (existsSync(dbPath) && statSync(dbPath).size > 0 &&
      readSlice(dbPath, 0, 16).toString() !== 'SQLite format 3\0') throw new Error('Malformed database header')
    if (db) return
    mkdirSync(dirname(dbPath), { recursive: true })
    db = new DatabaseSync(dbPath)
    db.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT, line_no INTEGER NOT NULL UNIQUE,
        byte_offset INTEGER NOT NULL, who TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL,
        engine TEXT NOT NULL DEFAULT '', message_id TEXT NOT NULL DEFAULT '', files_json TEXT NOT NULL DEFAULT '[]');
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(text, who, engine,
        content='messages', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
      CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts(rowid,text,who,engine) VALUES(new.id,new.text,new.who,new.engine); END;
      CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
        INSERT INTO messages_fts(messages_fts,rowid,text,who,engine) VALUES('delete',old.id,old.text,old.who,old.engine); END;
      CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
        INSERT INTO messages_fts(messages_fts,rowid,text,who,engine) VALUES('delete',old.id,old.text,old.who,old.engine);
        INSERT INTO messages_fts(rowid,text,who,engine) VALUES(new.id,new.text,new.who,new.engine); END;`)
    const version = meta().schema_version
    if (version && version !== '1') throw new Error('Unsupported schema version')
  }
  const meta = () => Object.fromEntries(db.prepare('SELECT key,value FROM meta').all().map(row => [row.key, row.value]))
  const total = () => db.prepare('SELECT COUNT(*) AS n FROM messages').get().n
  function guarded(action) {
    try { open(); return action() } catch (error) {
      if (!damaged(error)) throw error
      try { close() } catch {}
      for (const suffix of ['', '-wal', '-shm']) rmSync(dbPath + suffix, { force: true })
      open()
      const result = syncRaw({ force: true })
      db.prepare("INSERT OR REPLACE INTO meta VALUES('last_sync_mode','recovered')").run()
      return action({ ...result, mode: 'recovered' })
    }
  }
  function syncRaw({ force = false } = {}) {
    const cached = meta()
    if (!existsSync(historyPath)) {
      db.exec('BEGIN IMMEDIATE')
      try {
        db.exec('DELETE FROM messages; DELETE FROM meta;')
        db.prepare("INSERT INTO meta VALUES('last_sync_mode','empty')").run()
        db.exec('COMMIT')
      } catch (error) { db.exec('ROLLBACK'); throw error }
      return { mode: 'empty', total: 0, indexed: 0, skipped: 0, bytes: 0 }
    }
    const { size, mtimeMs } = statSync(historyPath), prev = Number(cached.indexed_bytes || 0)
    const currentProjection = cached.projection_version === '3'
    if (!force && currentProjection && size === prev && String(mtimeMs) === cached.file_mtime_ms) {
      db.prepare("INSERT OR REPLACE INTO meta VALUES('last_sync_mode','noop')").run()
      return { mode: 'noop', total: total(), indexed: 0, skipped: 0, bytes: prev }
    }
    const incremental = !force && currentProjection && prev > 0 && size > prev &&
      tailSignature(historyPath, prev) === cached.last_line_sig && !!cached.last_line_sig
    const mode = incremental ? 'incremental' : 'rebuild', start = incremental ? prev : 0
    const buffer = readSlice(historyPath, start, size), end = buffer.lastIndexOf(10) + 1
    let lineNo = incremental ? Number(cached.line_count || 0) : 0, indexed = 0, skipped = 0
    db.exec('BEGIN IMMEDIATE')
    try {
      if (!incremental) db.exec('DELETE FROM messages')
      const insert = db.prepare(`INSERT INTO messages(line_no,byte_offset,who,text,at,engine,message_id,files_json)
        VALUES(?,?,?,?,?,?,?,?)`)
      for (let pos = 0; pos < end;) {
        const next = buffer.indexOf(10, pos), raw = buffer.subarray(pos, next).toString('utf8')
        lineNo++
        let row
        try { row = JSON.parse(raw) } catch {}
        if (row && typeof row === 'object' && !Array.isArray(row) && typeof row.text === 'string') {
          const at = typeof row.at === 'number' && Number.isFinite(row.at) && Math.abs(row.at) <= 8.64e15
            ? new Date(row.at).toISOString() : String(row.at ?? '')
          const text = row.who === 'ya' || row.who === 'dzhinni' ? stripChatDirectives(row.text) : row.text
          insert.run(lineNo, start + pos, String(row.who ?? ''), text.slice(0, MAX_INDEXED_TEXT_CHARS),
            at, String(row.engine ?? ''), String(row.messageId ?? ''), JSON.stringify(Array.isArray(row.files) ? row.files : []))
          indexed++
        } else skipped++
        pos = next + 1
      }
      const bytes = start + end
      const values = { schema_version: '1', projection_version: '3', file_size: size, file_mtime_ms: mtimeMs,
        indexed_bytes: bytes, last_line_sig: tailSignature(historyPath, bytes), line_count: lineNo,
        rebuilt_at: incremental ? cached.rebuilt_at : new Date().toISOString(), last_sync_mode: mode }
      const put = db.prepare('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)')
      for (const [key, value] of Object.entries(values)) put.run(key, String(value ?? ''))
      db.exec('COMMIT')
      return { mode, total: total(), indexed, skipped, bytes }
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const sync = (options = {}) => guarded(recovered => recovered || syncRaw(options))
  function item(row) {
    let files = []
    try { files = JSON.parse(row.files_json) } catch {}
    return { id: row.id, lineNo: row.line_no, who: row.who, engine: row.engine,
      at: row.at, messageId: row.message_id, files }
  }
  function search({ q = '', who = '', engine = '', from = '', to = '', limit = 20,
    offset = 0, sort = 'relevance' } = {}) {
    const started = performance.now()
    return guarded(recovered => {
      const synced = recovered || syncRaw(), query = String(q ?? '').trim().slice(0, MAX_QUERY_CHARS)
      const ftsQuery = buildFtsQuery(query), conditions = [], params = []
      limit = clamp(limit, 1, 100, 20); offset = clamp(offset, 0, Number.MAX_SAFE_INTEGER, 0)
      if (who === 'ya' || who === 'dzhinni') conditions.push("m.who IN ('ya','dzhinni')")
      else if (who) { conditions.push('m.who = ?'); params.push(String(who)) }
      for (const [column, op, value] of [['engine', '=', engine], ['at', '>=', from], ['at', '<=', to]]) {
        if (value) { conditions.push(`m.${column} ${op} ?`); params.push(String(value)) }
      }
      const result = { query, ftsQuery, total: 0, limit, offset, tookMs: 0, syncMode: synced.mode, hits: [] }
      if (ftsQuery || conditions.length) {
        if (ftsQuery) { conditions.unshift('messages_fts MATCH ?'); params.unshift(ftsQuery) }
        const source = ftsQuery ? 'messages_fts JOIN messages m ON m.id = messages_fts.rowid' : 'messages m'
        const where = conditions.join(' AND ')
        result.total = db.prepare(`SELECT COUNT(*) AS n FROM ${source} WHERE ${where}`).get(...params).n
        const order = sort === 'oldest' ? 'm.line_no ASC' : sort === 'newest' || !ftsQuery
          ? 'm.line_no DESC' : 'score ASC, m.line_no DESC'
        const preview = ftsQuery ? "snippet(messages_fts,0,char(1),char(2),'…',24)" : 'substr(m.text,1,240)'
        const score = ftsQuery ? 'bm25(messages_fts)' : '0'
        result.hits = db.prepare(`SELECT m.*, ${preview} AS raw_snippet, ${score} AS score
          FROM ${source} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...params, limit, offset).map(row => {
          const parsed = parseHighlights(row.raw_snippet)
          return { ...item(row), snippet: parsed.text, highlights: parsed.highlights, score: row.score }
        })
      }
      result.tookMs = performance.now() - started
      return result
    })
  }
  function context({ lineNo, id, before = 3, after = 3 } = {}) {
    return guarded(recovered => {
      if (!recovered) syncRaw()
      const target = lineNo != null ? db.prepare('SELECT * FROM messages WHERE line_no = ?').get(Number(lineNo))
        : db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(id) || -1)
      if (!target) return null
      before = clamp(before, 0, 50, 3); after = clamp(after, 0, 50, 3)
      const rows = [
        ...db.prepare('SELECT * FROM messages WHERE line_no < ? ORDER BY line_no DESC LIMIT ?').all(target.line_no, before).reverse(),
        target, ...db.prepare('SELECT * FROM messages WHERE line_no > ? ORDER BY line_no ASC LIMIT ?').all(target.line_no, after)
      ]
      const convert = row => ({ ...item(row), text: row.text, isTarget: row.id === target.id })
      return { targetLineNo: target.line_no, target: convert(target), messages: rows.map(convert) }
    })
  }
  const status = () => guarded(() => {
    const cached = meta()
    return { historyPath, dbPath, exists: existsSync(historyPath), totalIndexed: total(),
      dbBytes: ['', '-wal', '-shm'].reduce((sum, suffix) => sum + (existsSync(dbPath + suffix) ? statSync(dbPath + suffix).size : 0), 0),
      fileBytes: existsSync(historyPath) ? statSync(historyPath).size : 0,
      lastSyncMode: cached.last_sync_mode || '', rebuiltAt: cached.rebuilt_at || '' }
  })
  return { sync, search, context, status, rebuild: () => sync({ force: true }), close }
}
