// The Codex desktop renderer understands these directives. Jinny has its own chat UI.
const FILE_CITATION = /:?\bcodex-file-citation\{(?:[\t ]*[a-zA-Z_]+[\t ]*=[\t ]*"(?:\\[^\r\n]|[^"\\\r\n])*"[\t ]*)+\}/g
const BROWSER_COMPLETION = /^[\t ]*:{0,2}browser-complete\{title="(?:\\[^\r\n]|[^"\\\r\n])*"\}[\t ]*(?:\r?\n|$)/gm

export function stripChatDirectives(text) {
  if (typeof text !== 'string') return text
  const visible = text.replace(FILE_CITATION, '').replace(BROWSER_COMPLETION, '')
  return visible === text ? text : visible.trimEnd()
}
