import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function parseJson(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function toTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  if (typeof value !== 'string' || !value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function cleanText(value) {
  return String(value ?? '')
    .replace(/<\/?(?:user_query|tool_call)>/gi, '')
    .replace(/\r\n/g, '\n')
    .trim();
}

export function extractText(content) {
  if (typeof content === 'string') return cleanText(content);
  if (!Array.isArray(content)) return '';
  return cleanText(content.flatMap((part) => {
    if (typeof part === 'string') return [part];
    if (!part || typeof part !== 'object') return [];
    if (typeof part.text === 'string') return [part.text];
    if (typeof part.output_text === 'string') return [part.output_text];
    if (typeof part.input_text === 'string') return [part.input_text];
    return [];
  }).join('\n'));
}

export function truncate(value, limit = 1200) {
  const text = cleanText(value);
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

export function redactSecrets(value) {
  let text = String(value ?? '');
  const replacements = [
    [/\b(sk-[A-Za-z0-9_-]{12,})\b/g, '[REDACTED_API_KEY]'],
    [/\b(gh[opusr]_[A-Za-z0-9]{16,})\b/g, '[REDACTED_GITHUB_TOKEN]'],
    [/\b(AKIA[0-9A-Z]{16})\b/g, '[REDACTED_AWS_KEY]'],
    [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED_TOKEN]'],
    [/(api[_-]?key|token|password|secret)\s*[:=]\s*(["']?)[^\s,"'};]+/gi, '$1=$2[REDACTED]'],
    [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]']
  ];
  for (const [pattern, replacement] of replacements) text = text.replace(pattern, replacement);
  return text;
}

export function outputText(value, redact = true, limit = 1200) {
  return truncate(redact ? redactSecrets(value) : value, limit);
}

export function expandHome(input) {
  if (!input) return input;
  if (input === '~') return os.homedir();
  if (input.startsWith(`~${path.sep}`) || input.startsWith('~/') || input.startsWith('~\\')) {
    return path.join(os.homedir(), input.slice(2));
  }
  return path.resolve(input);
}

export async function walkFiles(root, predicate, options = {}) {
  const { maxDepth = 12, includeHidden = true } = options;
  const result = [];
  if (!root || !fs.existsSync(root)) return result;
  const queue = [{ dir: root, depth: 0 }];
  while (queue.length) {
    const current = queue.shift();
    let entries = [];
    try {
      entries = await fs.promises.readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!includeHidden && entry.name.startsWith('.')) continue;
      const fullPath = path.join(current.dir, entry.name);
      if (entry.isDirectory() && current.depth < maxDepth) {
        queue.push({ dir: fullPath, depth: current.depth + 1 });
      } else if (entry.isFile() && predicate(fullPath, entry)) {
        result.push(fullPath);
      }
    }
  }
  return result;
}

export function humanBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[index]}`;
}

export function humanDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '-';
  const seconds = Math.round(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return [hours ? `${hours}h` : '', minutes ? `${minutes}m` : '', `${rest}s`].filter(Boolean).join(' ');
}

export function dateLabel(ms) {
  if (!Number.isFinite(ms)) return '-';
  return new Date(ms).toISOString();
}

export function shellQuote(value) {
  const text = String(value);
  return process.platform === 'win32'
    ? `"${text.replace(/"/g, '\\"')}"`
    : `'${text.replace(/'/g, `'\\''`)}'`;
}

export function uniquePush(array, value, limit = 100) {
  if (!value || array.includes(value) || array.length >= limit) return;
  array.push(value);
}

export function safeStat(filePath) {
  try {
    return fs.statSync(filePath);
  } catch {
    return null;
  }
}

