import { randomUUID } from 'node:crypto'
import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'

const messages = '/v1/messages'
const countTokens = messages + '/count_tokens'
const chatCompletions = '/chat/completions'
const size = value => value === undefined ? 0 : Buffer.byteLength(JSON.stringify(value))
const parts = entry => Array.isArray(entry?.content) ? entry.content : [entry?.content]

export function measureAggregatorInput(payload) {
  const entries = Array.isArray(payload.messages) ? payload.messages : []
  const latestUser = entries.findLast(entry => entry?.role === 'user' &&
    parts(entry).some(part => part !== undefined && part?.type !== 'tool_result'))
  const metrics = { systemBytes: size(payload.system), toolSchemaBytes: size(payload.tools),
    latestUserBytes: 0, historyBytes: 0, toolResultBytes: 0, messages: entries.length }
  for (const entry of entries) {
    for (const part of parts(entry)) {
      if (entry?.role === 'tool' || part?.type === 'tool_result') metrics.toolResultBytes += size(part)
      else if (entry === latestUser) metrics.latestUserBytes += size(part)
      else if (entry?.role === 'system' || entry?.role === 'developer') metrics.systemBytes += size(part)
      else metrics.historyBytes += size(part)
    }
  }
  return metrics
}

function respond(res, status, message) {
  if (res.destroyed || res.headersSent) return
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message } }))
}

async function readLimited(req, maxBytes) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > maxBytes) break
    chunks.push(chunk)
  }
  if (bytes > maxBytes) { req.resume(); return { bytes, body: null } }
  return { bytes, body: Buffer.concat(chunks, bytes) }
}

export async function startAggregatorBudget({ baseUrl, key, onRequest = () => {},
  maxRequestBytes = 512 * 1024, maxTurnBytes = 2 * 1024 * 1024, maxRequests = 8,
  protocol = 'anthropic-messages' } = {}) {
  const paths = protocol === 'openai-completions' ? [chatCompletions] : [messages, countTokens]
  if (!['anthropic-messages', 'openai-completions'].includes(protocol)) throw new Error('Неизвестный протокол агрегатора')
  const upstream = new URL(baseUrl)
  if (!['http:', 'https:'].includes(upstream.protocol) || upstream.username || upstream.password ||
      upstream.search || upstream.hash) throw new Error('Неверный адрес агрегатора')
  for (const limit of [maxRequestBytes, maxTurnBytes, maxRequests]) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Неверный лимит агрегатора')
  }
  const auth = randomUUID()
  let forwarded = 0, forwardedBytes = 0, blocked = 0, stopReason = ''
  const prefix = upstream.pathname.replace(/\/+$/, '')
  const lifetime = new AbortController()
  const emit = event => { try { onRequest(event) } catch {} }
  const deny = (res, reason, evidence) => {
    stopReason ||= reason
    blocked++
    emit({ ...evidence, blocked: reason })
    respond(res, 400, reason)
  }
  const server = createServer((req, res) => {
    void (async () => {
      if (req.headers.authorization !== 'Bearer ' + auth && req.headers['x-api-key'] !== auth) {
        req.resume(); respond(res, 403, 'Не подтверждён локальный клиент'); return
      }
      const path = new URL(req.url, 'http://localhost')
      if (req.method !== 'POST' || !paths.includes(path.pathname) ||
          (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')) {
        req.resume(); deny(res, 'Агрегатор: запрос вне разрешённого протокола', {}); return
      }
      const { bytes, body } = await readLimited(req, maxRequestBytes)
      const evidence = { path: path.pathname, bytes }
      if (!body) { deny(res, 'Агрегатор: превышен лимит размера запроса', evidence); return }
      let payload
      try { payload = JSON.parse(body) } catch {}
      if (!Array.isArray(payload?.messages)) {
        deny(res, 'Агрегатор: неверный формат запроса', evidence); return
      }
      Object.assign(evidence, measureAggregatorInput(payload))
      if (stopReason || forwarded >= maxRequests || forwardedBytes + bytes > maxTurnBytes) {
        deny(res, stopReason || 'Агрегатор: исчерпан лимит обращений или объёма этого хода', evidence); return
      }
      if (res.destroyed) return
      // Reserve before opening a socket, including requests with an unknown result.
      forwarded++
      forwardedBytes += bytes
      emit({ ...evidence, requestNumber: forwarded, forwardedBytes })
      const dest = new URL(upstream)
      dest.pathname = prefix + path.pathname
      dest.search = path.search
      const headers = Object.fromEntries(['anthropic-version', 'anthropic-beta', 'accept', 'user-agent']
        .filter(name => req.headers[name] !== undefined).map(name => [name, req.headers[name]]))
      const send = upstream.protocol === 'https:' ? httpsRequest : httpRequest
      const outgoing = send(dest, { method: 'POST', signal: lifetime.signal,
        headers: { ...headers, authorization: 'Bearer ' + key, 'content-type': 'application/json', 'content-length': bytes },
      }, incoming => {
        if (res.destroyed) { incoming.destroy(); return }
        if (incoming.statusCode >= 300 && incoming.statusCode < 400) {
          incoming.resume(); respond(res, 400, 'Агрегатор: перенаправление агрегатора запрещено'); return
        }
        const safeHeaders = Object.fromEntries(['content-type', 'content-encoding', 'retry-after', 'request-id']
          .filter(name => incoming.headers[name] !== undefined).map(name => [name, incoming.headers[name]]))
        incoming.on('error', () => res.destroy())
        res.writeHead(incoming.statusCode, safeHeaders)
        incoming.pipe(res)
      })
      res.once('close', () => { if (!res.writableFinished) outgoing.destroy() })
      outgoing.on('error', () => {
        if (res.headersSent) res.destroy()
        else respond(res, 502, 'Агрегатор: соединение с агрегатором прервано')
      })
      outgoing.end(body)
    })().catch(() => respond(res, 400, 'Агрегатор: не удалось прочитать запрос'))
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    url: 'http://127.0.0.1:' + server.address().port, auth,
    snapshot: () => ({ forwarded, forwardedBytes, blocked, stopReason, maxRequestBytes, maxTurnBytes, maxRequests }),
    close: () => { lifetime.abort(); server.close(); server.closeAllConnections() },
  }
}
