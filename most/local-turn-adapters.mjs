import { codexTurn } from './codex-turn.mjs'
import { chromeToolKey } from './chrome-bridge.mjs'
import { dshTurn } from './dsh-turn.mjs'
import { claudeTurn } from './claude-turn.mjs'
import { antigravityTurn } from './antigravity-cli.mjs'
import { subscriptionEnv } from './local-executor-probes.mjs'

export function codexBridgeEnv(base = subscriptionEnv()) {
  return { ...base, DZHINNI_TURN: '1', ALLY_BRIDGE_HOOKS: '1', PYTHONUTF8: '1',
    ...(process.env.DZHINNI_PROVIDER === 'direct' && process.env.DZHINNI_PORT && {
      ALLY_CHROME_KEY: chromeToolKey, DZHINNI_PORT: process.env.DZHINNI_PORT
    }) }
}

export const nativeLocalTurns = { codex: args => codexTurn({ ...args, model: args.model || 'gpt-6.1-sol', env: codexBridgeEnv(args.codexEnv || subscriptionEnv()) }),
  // Claude stays alive between turns of one conversation (claude-live.mjs); DZHINNI_CLAUDE_LIVE=0 returns to a process per turn.
  claude: args => claudeTurn({ ...args, live: process.env.DZHINNI_CLAUDE_LIVE !== '0' }),
  // DeepSeek Harness: один процесс на ход, --json; беседа продолжается --session-id (dsh-turn.mjs).
  deepseek: args => dshTurn(args), antigravity: args => antigravityTurn(args) }
export function addUsage(sum, next) {
  const out = { ...sum }
  for (const [key, value] of Object.entries(next || {})) {
    out[key] = typeof value === 'number' ? (typeof out[key] === 'number' ? out[key] : 0) + value : (out[key] ?? value)
  }
  return out
}
