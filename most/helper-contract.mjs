const marker = (kind) => `[REDACTED:${kind}]`;
const envKey = /^(?:API_KEY|ACCESS_TOKEN|AUTH_TOKEN|SECRET_KEY|BOT_TOKEN|PRIVATE_KEY|PASSWORD)$/i;
const patterns = [
  ['PEM_KEY', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g],
  ['BEARER', /\b(?:Authorization\s*:\s*)?Bearer\s+[^\s"'<>\\,;]+/gi],
  ['API_KEY', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g],
  ['GITHUB_TOKEN', /\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{20,})/g],
  ['GOOGLE_KEY', /\bAIza[0-9A-Za-z_-]{20,}/g],
  ['AWS_KEY', /\bAKIA[0-9A-Z]{16}\b/g],
  ['TELEGRAM_TOKEN', /\b\d{8,11}:[A-Za-z0-9_-]{30,}\b/g],
  ['JWT', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g],
  ['NOTION_TOKEN', /\b(?:secret_[A-Za-z0-9]{20,}|ntn_[A-Za-z0-9]{20,})\b/g],
];

export function redactSecrets(input) {
  let redactedCount = 0;
  const kinds = new Set();
  const seen = new WeakSet();
  const replace = (kind) => {
    redactedCount++;
    kinds.add(kind);
    return marker(kind);
  };
  const scrubString = (text) => {
    // Remove complete key blocks before inspecting individual assignments.
    text = text.replace(patterns[0][1], () => replace('PEM_KEY'));
    text = text.replace(
      /\b(API_KEY|ACCESS_TOKEN|AUTH_TOKEN|SECRET_KEY|BOT_TOKEN|PRIVATE_KEY|PASSWORD)(\s*[:=]\s*)(["']?)([^\s"'\r\n]{8,})\3/gi,
      (whole, key, separator, quote, value) => value.startsWith('[REDACTED:')
        ? whole : `${key}${separator}${quote}${replace('ENV_SECRET')}${quote}`,
    );
    for (const [kind, pattern] of patterns.slice(1)) {
      text = text.replace(pattern, () => replace(kind));
    }
    return text;
  };
  const visit = (value) => {
    if (typeof value === 'string') return scrubString(value);
    if (value === null || typeof value !== 'object') return value;
    const proto = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return value;
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    const result = Array.isArray(value) ? value.map(visit) : Object.fromEntries(
      Object.entries(value).map(([key, item]) => [scrubString(key),
        envKey.test(key) && typeof item === 'string' && item.length >= 8
          && !item.startsWith('[REDACTED:') ? replace('ENV_SECRET') : visit(item)]),
    );
    seen.delete(value);
    return result;
  };
  return { value: visit(input), redactedCount, kinds: [...kinds] };
}

function charLimit(maxChars) {
  const number = Number(maxChars);
  return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : 32000;
}

export function redactAndTruncate(text, { maxChars = 32000 } = {}) {
  const first = redactSecrets(String(text ?? ''));
  const limit = charLimit(maxChars);
  const truncated = first.value.length > limit;
  const second = redactSecrets(truncated ? `${first.value.slice(0, limit)}\n…[обрезано]` : first.value);
  return {
    text: second.value, truncated,
    redactedCount: first.redactedCount + second.redactedCount,
    kinds: [...new Set([...first.kinds, ...second.kinds])],
  };
}

const stringArray = () => ({ type: 'array', items: { type: 'string' } });
export const DEFAULT_HELPER_SCHEMA = {
  type: 'object',
  required: ['status', 'summary', 'facts', 'paths', 'gaps'],
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: ['ok', 'partial', 'blocked'] },
    summary: { type: 'string', minLength: 1 },
    facts: stringArray(), paths: stringArray(), gaps: stringArray(),
    checks: {
      type: 'array', items: {
        type: 'object', required: ['name', 'ok'], additionalProperties: false,
        properties: { name: { type: 'string' }, ok: { type: 'boolean' }, detail: { type: 'string' } },
      },
    },
  },
};

export function appendOutputContract(prompt, schema = DEFAULT_HELPER_SCHEMA) {
  return `${String(prompt ?? '')}\n\nВерни один валидный JSON-объект без Markdown и пояснений вне JSON. `
    + 'Поля: status, summary, facts, paths, gaps; checks необязательно. '
    + 'Не выдумывай факты, пути и результаты проверок; укажи пробелы в gaps. '
    + `Строго соблюдай схему: ${JSON.stringify(schema)}`;
}

const parses = (text) => { try { JSON.parse(text); return true; } catch { return false; } };
export function extractJsonCandidate(rawText) {
  const text = String(rawText ?? '').trim();
  if (parses(text)) return text;
  for (const match of text.matchAll(/```(?:json)?\s*\n?([\s\S]*?)```/gi)) {
    const candidate = match[1].trim();
    if (parses(candidate)) return candidate;
  }
  let start = -1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (start === -1) {
      if (char === '{') { start = index; depth = 1; }
      continue;
    }
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return text.slice(start, index + 1);
  }
  return null;
}

function validate(value, schema, path, errors) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    errors.push(`${path}: invalid schema`); return;
  }
  const supported = new Set(['type', 'required', 'additionalProperties', 'properties', 'items', 'enum', 'minLength']);
  for (const key of Object.keys(schema)) {
    if (!supported.has(key)) errors.push(`${path}: unsupported schema keyword ${key}`);
  }
  const types = {
    object: value !== null && typeof value === 'object' && !Array.isArray(value),
    array: Array.isArray(value), string: typeof value === 'string', boolean: typeof value === 'boolean',
    number: typeof value === 'number' && Number.isFinite(value), null: value === null,
  };
  if (!Object.hasOwn(types, schema.type) || !types[schema.type]) {
    errors.push(`${path}: expected ${schema.type ?? 'supported schema type'}`); return;
  }
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.includes(value))) {
    errors.push(`${path}: invalid enum value`);
  }
  if (schema.type === 'string' && schema.minLength !== undefined) {
    if (!Number.isInteger(schema.minLength) || schema.minLength < 0
      || value.trim().length < schema.minLength) errors.push(`${path}: string too short or invalid minLength`);
  }
  if (schema.type === 'array') {
    if (!schema.items) errors.push(`${path}: missing items schema`);
    else value.forEach((item, index) => validate(item, schema.items, `${path}[${index}]`, errors));
  }
  if (schema.type === 'object') {
    if (!schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) {
      errors.push(`${path}: missing properties schema`); return;
    }
    if (schema.required !== undefined && (!Array.isArray(schema.required)
      || schema.required.some((key) => typeof key !== 'string'))) {
      errors.push(`${path}: invalid required schema`); return;
    }
    if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean') {
      errors.push(`${path}: unsupported additionalProperties schema`);
    }
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) errors.push(`${path}.${key}: required`);
    }
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(schema.properties, key)) validate(item, schema.properties[key], `${path}.${key}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${path}.${key}: unexpected field`);
    }
  }
}

function checkSchema(schema, errors, path = '$schema', seen = new WeakSet()) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema) || seen.has(schema)) {
    errors.push(`${path}: invalid or cyclic schema`); return;
  }
  seen.add(schema);
  const allowed = {
    object: ['properties', 'required', 'additionalProperties'], array: ['items'],
    string: ['minLength'], boolean: [], number: [], null: [],
  };
  if (!Object.hasOwn(allowed, schema.type)) errors.push(`${path}: unsupported type`);
  for (const key of Object.keys(schema)) {
    if (!['type', 'enum', ...(allowed[schema.type] ?? [])].includes(key)) {
      errors.push(`${path}: unsupported keyword ${key}`);
    }
  }
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.length)) {
    errors.push(`${path}: invalid enum`);
  }
  if (schema.minLength !== undefined && (!Number.isInteger(schema.minLength) || schema.minLength < 0)) {
    errors.push(`${path}: invalid minLength`);
  }
  if (schema.type === 'array') checkSchema(schema.items, errors, `${path}.items`, seen);
  if (schema.type === 'object') {
    if (!schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) {
      errors.push(`${path}: invalid properties`);
    } else {
      for (const [key, child] of Object.entries(schema.properties)) {
        checkSchema(child, errors, `${path}.${key}`, seen);
      }
    }
    if (schema.required !== undefined && (!Array.isArray(schema.required)
      || schema.required.some((key) => typeof key !== 'string' || !Object.hasOwn(schema.properties ?? {}, key)))) {
      errors.push(`${path}: invalid required`);
    }
    if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean') {
      errors.push(`${path}: unsupported additionalProperties`);
    }
  }
  seen.delete(schema);
}

export function validateHelperOutput(rawText, schema = DEFAULT_HELPER_SCHEMA) {
  const first = redactSecrets(String(rawText ?? ''));
  const errors = [];
  checkSchema(schema, errors);
  let value;
  try {
    const candidate = extractJsonCandidate(first.value);
    if (candidate === null) throw new Error('JSON object not found');
    value = JSON.parse(candidate);
    validate(value, DEFAULT_HELPER_SCHEMA, '$', errors);
    if (schema !== DEFAULT_HELPER_SCHEMA) validate(value, schema, '$', errors);
  } catch {
    errors.push('Invalid JSON output');
  }
  const second = redactSecrets(value);
  const metadata = {
    redactedCount: first.redactedCount + second.redactedCount,
    kinds: [...new Set([...first.kinds, ...second.kinds])],
  };
  return errors.length ? { ok: false, errors, raw: first.value, ...metadata }
    : { ok: true, value: second.value, ...metadata };
}

export function buildRetryPrompt(originalPrompt, errors) {
  const safe = redactAndTruncate(JSON.stringify(errors ?? []), { maxChars: 4000 });
  return `${String(originalPrompt ?? '')}\n\nИсправь формат предыдущего ответа. `
    + `Ошибки проверки: ${safe.text}\nВерни только JSON по контракту; не выдумывай данные.`;
}

export async function runWithOutputContract({
  runTurn, prompt, schema = DEFAULT_HELPER_SCHEMA, maxRetries = 1, maxChars = 32000,
} = {}) {
  const retries = Math.min(1, Math.max(0, Math.trunc(Number(maxRetries) || 0)));
  let attempts = 0;
  let redactedCount = 0;
  const kinds = new Set();
  const collect = (result) => {
    redactedCount += result.redactedCount;
    result.kinds.forEach((kind) => kinds.add(kind));
    return result;
  };
  let errors = [];
  let raw = '';
  let value;
  let ok = false;
  do {
    attempts++;
    let response;
    try {
      response = await runTurn(appendOutputContract(
        attempts === 1 ? prompt : buildRetryPrompt(prompt, errors), schema,
      ));
    } catch (error) {
      const safe = collect(redactAndTruncate(String(error?.message ?? error), { maxChars }));
      errors = ['runTurn failed']; raw = safe.text; break;
    }
    const safe = collect(redactSecrets(String(response ?? '')));
    const result = collect(validateHelperOutput(safe.value, schema));
    raw = collect(redactAndTruncate(safe.value, { maxChars })).text;
    ok = result.ok;
    if (ok) {
      const bound = (item) => {
        if (typeof item === 'string') return collect(redactAndTruncate(item, { maxChars })).text;
        if (Array.isArray(item)) return item.map(bound);
        if (item && typeof item === 'object') return Object.fromEntries(
          Object.entries(item).map(([key, entry]) => [key, bound(entry)]),
        );
        return item;
      };
      value = bound(result.value);
      raw = collect(redactAndTruncate(JSON.stringify(value), { maxChars })).text;
      errors = []; break;
    }
    errors = result.errors;
  } while (attempts <= retries);
  return { ok, value, attempts, errors, raw, redactedCount, kinds: [...kinds] };
}
