// Metadata only; Claude is not even probed before the user-agreed verification date.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { connect } from 'node:net'
import { delimiter, join } from 'node:path'
import { codexCommand } from './codex-cli.mjs'
import { codexQuota, observation } from '../core/availability-policy.mjs'
import { CLAUDE_RECHECK } from '../core/executor-catalog.mjs'
import { claudeQuota, claudeQuotaFile, readClaudeQuota } from './claude-quota.mjs'
import { DSH_MODEL, dshCredentials, dshInstall } from './dsh-turn.mjs'
import { profileModel } from './dsh-model.mjs'
import { antigravityCommand, antigravityNetwork, antigravityStatus } from './antigravity-cli.mjs'


// A stray ANTHROPIC_BASE_URL (or custom headers) would send a "subscription" turn to someone else's address;
// the DeepSeek Harness plugin strips them too. Tokenator sets its own address after this, on purpose.
export const SUBSCRIPTION_STRIP = ['OPENAI_API_KEY', 'CODEX_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS']
export function subscriptionEnv(env = process.env) {
  const value = { ...env }
  for (const key of SUBSCRIPTION_STRIP) delete value[key]
  return value
}
export function claudeCommand(env = process.env) {
  if (env.DZHINNI_CLAUDE_CLI) return /\.m?js$/i.test(env.DZHINNI_CLAUDE_CLI)
    ? [process.execPath, [env.DZHINNI_CLAUDE_CLI]] : [env.DZHINNI_CLAUDE_CLI, []]
  if (process.platform !== 'win32') return ['claude', []]
  const dirs = [
    ...(env.PATH || env.Path || '').split(delimiter),
    env.USERPROFILE ? join(env.USERPROFILE, '.local', 'bin') : '',
    env.APPDATA ? join(env.APPDATA, 'npm') : ''
  ].filter(Boolean)
  for (const folder of dirs) {
    if (existsSync(join(folder, 'claude.exe'))) return [join(folder, 'claude.exe'), []]
    const npmCli = join(folder, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js')
    if (existsSync(npmCli)) return [process.execPath, [npmCli]]
  }
  throw new Error('Claude Code CLI не найден')
}
export async function probeCodex({ quota, clock = Date.now, codexInstalled = () => { codexCommand(); return true } }) {
  const base = { executor: 'codex', source: 'codex-cli+codex-rpc', observedAt: clock(), service: 'unknown', auth: 'unknown',
    model: { providerID: 'openai', id: 'gpt-6.1-sol' }, modelAvailable: false, quota: { state: 'unknown', windows: [] },
    capabilities: { images: true, tools: true }, reason: 'cli_unknown' }
  let installed = false
  try { installed = !!codexInstalled() } catch { installed = false }
  if (!installed) return observation({ ...base, service: 'unavailable', reason: 'cli_unavailable' })
  try {
    const data = await quota()
    const authenticated = data?.accountType === 'chatgpt' && !data?.authRequired
    const quotaObj = data?.rateLimitError ? { state: 'unknown', windows: [] } : codexQuota(data)
    return observation({ ...base, service: 'available', auth: authenticated ? 'authenticated' : 'required',
      modelAvailable: authenticated, quota: quotaObj,
      reason: authenticated ? (data?.rateLimitError ? 'codex_auth_ok_quota_unknown' : 'codex_rpc_checked') : 'codex_auth_required' })
  } catch (error) {
    const msg = String(error?.message || '')
    if (/auth|login|unauthorized|401/i.test(msg)) {
      return observation({ ...base, service: 'available', auth: 'required', modelAvailable: false, reason: 'codex_auth_required' })
    }
    return observation({ ...base, service: 'available', auth: 'unknown', modelAvailable: false, reason: 'codex_rpc_error' })
  }
}
export function claudeAuth({ repo }) {
  return new Promise(resolve => {
    let command, prefix
    try { [command, prefix] = claudeCommand() } catch { resolve({ available: false, authenticated: false }); return }
    // A cold Claude start next to two other probes took >10 s and showed a false "login required".
    execFile(command, [...prefix, 'auth', 'status', '--json'], { cwd: repo, windowsHide: true, timeout: 30000,
      env: subscriptionEnv(), maxBuffer: 64000 }, (error, out) => {
      try { const data = JSON.parse(out); resolve({ available: !error,
        authenticated: data.loggedIn === true && ['claude.ai', 'oauth'].includes(data.authMethod) }) }
      catch { resolve({ available: !error, authenticated: false }) }
    })
  })
}
export async function probeClaude({ repo, clock = Date.now, claudeStatus = claudeAuth,
  claudeQuotaSnapshot = () => readClaudeQuota(claudeQuotaFile(repo)) }) {
  // The model is whatever the user picks per turn (or the CLI default); the probe does not guess it.
  const base = { executor: 'claude', source: 'claude-cli-status', observedAt: clock(), service: 'unknown', auth: 'unknown',
    model: null, modelAvailable: false, quota: { state: 'unknown', windows: [] },
    capabilities: { images: true, tools: true }, reason: 'verification_06_11_after_14_00' }
  if (clock() < CLAUDE_RECHECK) return observation(base)
  try {
    const data = await claudeStatus({ repo })
    // Quota comes from the CLI's own rate_limit_event of the last turn, valid until its window resets.
    let quota = { state: 'unknown', windows: [] }
    try { quota = claudeQuota(claudeQuotaSnapshot(), clock()) } catch {}
    return observation({ ...base, service: data.available ? 'available' : 'unavailable', auth: data.authenticated ? 'authenticated' : 'required',
      modelAvailable: data.available === true, quota,
      reason: quota.state === 'unknown' ? 'claude_auth_checked_quota_unknown' : 'claude_auth_checked_quota_from_last_turn' })
  } catch { return observation(base) }
}

// DeepSeek Harness: только пути и сохранённый вход, модель не вызывается. Квота подписки мосту
// не отдаётся — остаётся unknown, это не выдумка о «лимитах нет».
export function dshStatus({ env = process.env, install = dshInstall, credentials = dshCredentials, profileExists = existsSync } = {}) {
  try {
    const { profileDir } = install(env)
    return { ready: profileExists(join(profileDir, 'cordis.patch.yml')), loggedIn: !!credentials(env) }
  } catch { return { ready: false, loggedIn: false } }
}
export async function probeDeepseek({ clock = Date.now, status = dshStatus } = {}) {
  const { ready, loggedIn } = status()
  return observation({ executor: 'deepseek', source: 'dsh-headless', observedAt: clock(),
    service: ready ? 'available' : 'unavailable', auth: loggedIn ? 'authenticated' : 'required',
    model: profileModel() ? { ...DSH_MODEL, id: profileModel() } : null, modelAvailable: ready && loggedIn, quota: { state: 'unknown', windows: [] },
    capabilities: { images: true, tools: true },
    reason: !ready ? 'dsh_profile_missing' : loggedIn ? 'dsh_headless_ready' : 'dsh_login_missing' })
}

const AGY_PROXY_RETRY_MS = 10 * 60e3
let agyProxyAttemptAt = 0

function portOpen(host, port, timeoutMs = 1500) {
  return new Promise(resolve => {
    const socket = connect(port, host)
    let done = false
    const end = value => { if (done) return; done = true; socket.destroy(); resolve(value) }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => end(true)); socket.once('error', () => end(false)); socket.once('timeout', () => end(false))
  })
}

// A configured proxy that is down makes the CLI fail token refresh and open a sign-in window. Check the
// proxy before spawning it; the bundled loopback forward is restarted at most once per retry window.
export async function antigravityProxyReady({ env = process.env, clock = Date.now, reach = portOpen, restore = null } = {}) {
  const { proxy } = antigravityNetwork(env)
  if (!proxy) return { ok: true }
  let target
  try { target = new URL(proxy) } catch { return { ok: false, reason: 'agy_proxy_invalid' } }
  const host = target.hostname.replace(/^\[|\]$/g, '')
  const port = Number(target.port || (target.protocol === 'https:' ? 443 : 80))
  if (await reach(host, port)) return { ok: true }
  if (host === '127.0.0.1' && port === 18118 && clock() - agyProxyAttemptAt >= AGY_PROXY_RETRY_MS) {
    agyProxyAttemptAt = clock()
    try { if (restore) await restore() } catch {}
    if (await reach(host, port)) return { ok: true }
  }
  return { ok: false, reason: 'agy_proxy_unavailable' }
}

const AGY_AUTH_RETRY_MS = 5 * 60e3
let agyAuthRetryAt = 0

export async function probeAntigravity({ clock = Date.now, agyStatus = antigravityStatus, agyModel = null, proxyReady = antigravityProxyReady, fresh = false, background = false } = {}) {
  const model = typeof agyModel === 'function' ? agyModel() : agyModel
  const modelRow = model ? { providerID: 'antigravity', id: model } : null
  const gate = await proxyReady({ clock }).catch(() => ({ ok: false, reason: 'agy_proxy_unavailable' }))
  let installed = true
  try { antigravityCommand() } catch { installed = false }
  if (!gate.ok) {
    return observation({ executor:'antigravity', source:'antigravity-cli-models', observedAt:clock(),
      service:installed ? 'available' : 'unavailable', auth:'unknown', model:modelRow, modelAvailable:false,
      quota:{ state:'unknown', windows:[] }, capabilities:{images:true,tools:true}, reason:gate.reason || 'agy_proxy_unavailable' })
  }
  // An unauthenticated CLI opens its own sign-in window. A background poll must not repeat that every
  // minute even when fresh quota polling bypasses the CLI metadata cache; explicit non-background checks run immediately.
  if (background && clock() < agyAuthRetryAt) {
    return observation({ executor:'antigravity', source:'antigravity-cli-models', observedAt:clock(),
      service:installed ? 'available' : 'unavailable', auth:'unknown', model:modelRow, modelAvailable:false,
      quota:{ state:'unknown', windows:[] }, capabilities:{images:true,tools:true}, reason:'agy_auth_recheck_wait' })
  }
  const agyArgs = model || fresh ? { ...(model ? { model } : {}), ...(fresh ? { fresh: true } : {}) } : undefined
  const value = await agyStatus(agyArgs)
  if (value.authenticated) agyAuthRetryAt = 0
  else if (background) agyAuthRetryAt = clock() + AGY_AUTH_RETRY_MS
  const baseQuota = value.quota && ['available','exhausted','unknown'].includes(value.quota.state)
    ? value.quota : { state: 'unknown', windows: [] }
  const quota = Array.isArray(value.quotaGroups) && value.quotaGroups.length
    ? { ...baseQuota, groups: value.quotaGroups } : baseQuota
  const regionDenied = value.reason === 'agy_region_ineligible'
  const modelAvailable = value.authenticated && value.accessConfirmed !== false
  return observation({ executor:'antigravity', source:'antigravity-cli-models', observedAt:clock(),
    service:value.installed && !regionDenied ? 'available' : 'unavailable', auth:value.authenticated ? 'authenticated' : 'unknown',
    model:modelRow, modelAvailable, quota, capabilities:{images:true,tools:true},
    reason:value.reason ?? (modelAvailable ? 'agy_quota_checked' : value.authenticated ? 'agy_models_checked_quota_unknown' : 'agy_login_or_network_unknown') })
}
