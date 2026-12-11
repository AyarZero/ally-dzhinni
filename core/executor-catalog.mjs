// First-circle identity and initial priorities; membership is independent of temporary availability.
export const EXECUTORS = ['codex', 'claude', 'deepseek', 'antigravity']
export const AUTO_ORDER = ['claude', 'antigravity', 'codex', 'deepseek']
export const CLAUDE_RECHECK = Date.parse('2026-11-06T14:00:00+10:00')
export const EXECUTOR_LABELS = { codex: 'Codex напрямую', claude: 'Claude Code', deepseek: 'DeepSeek Harness', antigravity: 'Antigravity' }
