// Tail watcher for Antigravity local transcript_full.jsonl to surface replies during stdout buffering.
import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

const SESSION_ID_RE = /^[A-Za-z0-9_-]{4,128}$/

export function antigravityDataDir({ env = process.env, dataDir = null } = {}) {
  return dataDir || env.AGY_DATA_DIR || join(env.USERPROFILE || homedir(), '.gemini', 'antigravity-cli')
}

export function antigravityTranscriptPath(sessionId, { env = process.env, dataDir = null } = {}) {
  if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) return null
  return join(antigravityDataDir({ env, dataDir }), 'brain', sessionId, '.system_generated', 'logs', 'transcript_full.jsonl')
}

export function createTranscriptWatcher({
  sessionId = null,
  env = process.env,
  dataDir = null,
  pollMs = 1000,
  idleMs = 1200,
  isIdle = () => true,
  onReply = () => {},
  onToolCall = () => {}
} = {}) {
  let currentSession = null
  let filePath = null
  let offset = 0
  let decoder = new StringDecoder('utf8')
  let remainder = ''
  const emittedSteps = new Set()
  const emittedTools = new Set()
  const seenToolSteps = new Set()
  let stopped = false
  let timer = null

  function initTarget(id, { seekToEnd = false } = {}) {
    if (typeof id !== 'string' || !SESSION_ID_RE.test(id)) return false
    const nextPath = antigravityTranscriptPath(id, { env, dataDir })
    if (!nextPath) return false
    currentSession = id
    filePath = nextPath
    decoder = new StringDecoder('utf8')
    remainder = ''
    offset = 0
    if (seekToEnd) {
      try {
        const stat = statSync(filePath)
        if (stat.isFile()) offset = stat.size
      } catch {}
    }
    return true
  }

  if (sessionId) {
    initTarget(sessionId, { seekToEnd: true })
  }

  function setSession(id) {
    if (stopped || typeof id !== 'string' || !SESSION_ID_RE.test(id)) return false
    if (id === currentSession) return true
    const seekToEnd = currentSession !== null
    return initTarget(id, { seekToEnd })
  }

  function markSeen(stepIndex) {
    if (Number.isSafeInteger(stepIndex) && stepIndex >= 0) {
      emittedSteps.add(stepIndex)
    }
  }

  function markToolSeen(stepIndex) {
    if (Number.isSafeInteger(stepIndex)) seenToolSteps.add(stepIndex)
  }

  function processLines(chunkText) {
    const combined = remainder + chunkText
    const lines = combined.split('\n')
    remainder = lines.pop() ?? ''
    for (const rawLine of lines) {
      const clean = rawLine.replace(/^\uFEFF/, '').trim()
      if (!clean) continue
      let row
      try { row = JSON.parse(clean) } catch { continue }
      if (!row || row.type !== 'PLANNER_RESPONSE') continue
      if (Number.isSafeInteger(row.step_index) && !seenToolSteps.has(row.step_index) &&
          (row.status === 'DONE' || row.status === 'RUNNING' || !row.status) && Array.isArray(row.tool_calls)) {
        row.tool_calls.forEach((call, idx) => {
          if (!call || typeof call.name !== 'string' || !call.name.trim()) return
          const key = `${row.step_index}:${idx}`
          if (emittedTools.has(key)) return
          emittedTools.add(key)
          try { onToolCall({ stepIndex: row.step_index, toolIndex: idx, name: call.name.trim(),
            input: call.args && typeof call.args === 'object' ? call.args : {} }) } catch {}
        })
      }
      if (row.status !== 'DONE') continue
      if (!Number.isSafeInteger(row.step_index) || typeof row.content !== 'string') continue
      const text = row.content.trim()
      if (!text || emittedSteps.has(row.step_index)) continue
      emittedSteps.add(row.step_index)
      try { onReply({ stepIndex: row.step_index, text }) } catch {}
    }
  }

  function pollNow({ force = false } = {}) {
    if (stopped || !filePath) return
    if (!force && !isIdle(idleMs)) return
    let stat
    try {
      stat = statSync(filePath)
    } catch (error) {
      if (error.code === 'ENOENT') return
      throw error
    }
    if (!stat.isFile()) return
    if (stat.size < offset) {
      offset = 0
      remainder = ''
      decoder = new StringDecoder('utf8')
    }
    if (stat.size === offset) return
    const toRead = stat.size - offset
    const buf = Buffer.allocUnsafe(toRead)
    let fd = null
    let bytesRead = 0
    try {
      fd = openSync(filePath, 'r')
      while (bytesRead < toRead) {
        const n = readSync(fd, buf, bytesRead, toRead - bytesRead, offset + bytesRead)
        if (n <= 0) break
        bytesRead += n
      }
    } finally {
      if (fd !== null) {
        try { closeSync(fd) } catch {}
      }
    }
    if (bytesRead <= 0) return
    offset += bytesRead
    const decoded = decoder.write(buf.subarray(0, bytesRead))
    if (decoded) processLines(decoded)
  }

  function start() {
    if (stopped || timer || !(pollMs > 0)) return
    timer = setInterval(() => {
      try { pollNow() } catch {}
    }, pollMs)
    timer.unref?.()
  }

  function stop() {
    stopped = true
    if (timer) {
      clearInterval(timer)
      timer = null
    }
  }

  return { setSession, markSeen, markToolSeen, pollNow, start, stop }
}
