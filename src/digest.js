import path from 'node:path';
import { cleanText, extractText, outputText, parseJson, toTimestamp, uniquePush } from './utils.js';

const ACTION_LIMIT = 120;
const COMMAND_LIMIT = 80;
const ERROR_LIMIT = 80;
const FILE_LIMIT = 2000;

export function createState(locator, options = {}) {
  return {
    harness: locator.harness,
    id: locator.id,
    source: locator.path,
    sourceKind: locator.sourceKind || 'jsonl',
    sourceSize: locator.size || 0,
    cwd: '',
    title: '',
    startedAt: null,
    endedAt: null,
    eventCount: 0,
    invalidLines: 0,
    messageCounts: { user: 0, assistant: 0, tool: 0 },
    firstUserMessage: '',
    lastUserMessage: '',
    lastAssistantMessage: '',
    actionCount: 0,
    actionCounts: new Map(),
    actionSamples: [],
    commands: [],
    changedFiles: new Map(),
    readFiles: new Map(),
    errors: [],
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    toolCalls: new Map(),
    redact: options.redact !== false
  };
}

export function observeTime(state, ...values) {
  for (const value of values) {
    const timestamp = toTimestamp(value);
    if (!Number.isFinite(timestamp)) continue;
    if (!Number.isFinite(state.startedAt) || timestamp < state.startedAt) state.startedAt = timestamp;
    if (!Number.isFinite(state.endedAt) || timestamp > state.endedAt) state.endedAt = timestamp;
  }
}

export function addMessage(state, role, content, line, timestamp) {
  const text = extractText(content);
  if (!text || !['user', 'assistant', 'tool'].includes(role)) return;
  observeTime(state, timestamp);
  state.messageCounts[role] += 1;
  const safe = outputText(text, state.redact, 6000);
  if (role === 'user') {
    const isHarnessContext = /^# AGENTS\.md instructions\b/i.test(text)
      || /^<environment_context>/i.test(text)
      || (/^<INSTRUCTIONS>/i.test(text) && /<\/INSTRUCTIONS>/i.test(text));
    if (!state.firstUserMessage && !isHarnessContext) state.firstUserMessage = safe;
    state.lastUserMessage = safe;
  } else if (role === 'assistant') {
    state.lastAssistantMessage = safe;
  }
  if (role === 'tool' && /(?:error|failed|exception|exit code:\s*[1-9])/i.test(text)) {
    addError(state, text, line);
  }
}

function normalizeToolName(name) {
  return String(name || 'unknown')
    .replace(/^functions\./, '')
    .replace(/^mcp__/, 'mcp:')
    .trim();
}

function actionCategory(name, input) {
  const lower = name.toLowerCase();
  if (/apply_patch|write|edit|notebookedit|create_file|delete_file|move_file/.test(lower)) return 'write';
  if (/read|get_code_snippet|open_file|view_image|read_mcp/.test(lower)) return 'read';
  if (/grep|glob|search|find|query_graph|trace_path|get_architecture|list_/.test(lower)) return 'search';
  if (/bash|powershell|shell|command|terminal|exec/.test(lower)) {
    const command = input?.command || input?.cmd || input?.source || '';
    if (/\b(?:git|gh)\b/i.test(command)) return 'git';
    return 'shell';
  }
  if (/web|browser|chrome|playwright|fetch|http/.test(lower)) return 'web';
  if (/agent|task|sendmessage|spawn|delegate|collaboration/.test(lower)) return 'agent';
  if (/git|github|gh_/.test(lower)) return 'git';
  return 'other';
}

function addFile(target, filePath, line) {
  if (!filePath || target.size >= FILE_LIMIT) return;
  let value = cleanText(filePath).replace(/^file:\/\//i, '');
  if (!value || value.length > 800 || /[\r\n]/.test(value)) return;
  if (/^(?:https?:|data:|app:)/i.test(value)) return;
  if (!target.has(value)) target.set(value, line);
}

function collectInputDetails(input, result = { paths: [], commands: [], patchPaths: [] }, depth = 0, key = '') {
  if (depth > 6 || input == null) return result;
  if (typeof input === 'string') {
    if (/^(?:[A-Za-z]:[\\/]|\.{0,2}[\\/]|~[\\/]|\/)/.test(input) && /(?:[\\/]|\.[A-Za-z0-9]{1,8}$)/.test(input)) {
      result.paths.push(input);
    }
    if (/command|cmd/i.test(key)) result.commands.push(input);
    for (const match of input.matchAll(/(?:Add|Update|Delete) File:\s*([^\r\n]+)/g)) result.patchPaths.push(match[1].trim());
    return result;
  }
  if (Array.isArray(input)) {
    for (const item of input) collectInputDetails(item, result, depth + 1, key);
    return result;
  }
  if (typeof input !== 'object') return result;
  for (const [childKey, value] of Object.entries(input)) {
    if (typeof value === 'string') {
      if (/^(?:file_?path|path|cwd|directory|target|output|source|root)$/i.test(childKey)) result.paths.push(value);
      if (/^(?:command|cmd|script)$/i.test(childKey)) result.commands.push(value);
      if (/patch|input|source/i.test(childKey)) {
        for (const match of value.matchAll(/(?:Add|Update|Delete) File:\s*([^\r\n]+)/g)) result.patchPaths.push(match[1].trim());
      }
    }
    collectInputDetails(value, result, depth + 1, childKey);
  }
  return result;
}

function actionSummary(name, input) {
  const details = collectInputDetails(input);
  const subject = details.patchPaths[0] || details.paths[0] || details.commands[0];
  return subject ? `${name}: ${outputText(subject, true, 240)}` : name;
}

export function addAction(state, name, input, line, callId) {
  const tool = normalizeToolName(name);
  const parsedInput = parseJson(input) || input || {};
  const category = actionCategory(tool, parsedInput);
  state.actionCount += 1;
  state.actionCounts.set(tool, (state.actionCounts.get(tool) || 0) + 1);
  const details = collectInputDetails(parsedInput);
  const changed = category === 'write';
  for (const filePath of details.paths) addFile(changed ? state.changedFiles : state.readFiles, filePath, line);
  for (const filePath of details.patchPaths) addFile(state.changedFiles, filePath, line);
  for (const command of details.commands) uniquePush(state.commands, outputText(command, state.redact, 700), COMMAND_LIMIT);
  if (state.actionSamples.length < ACTION_LIMIT) {
    state.actionSamples.push({ line, name: tool, category, summary: actionSummary(tool, parsedInput) });
  }
  if (callId) state.toolCalls.set(callId, { name: tool, line });
}

export function addNestedExecActions(state, source, line, callId) {
  const names = [...String(source || '').matchAll(/tools\.([A-Za-z0-9_]+)\s*\(/g)].map((match) => match[1]);
  if (!names.length) {
    addAction(state, 'exec', { source }, line, callId);
    return;
  }
  const commandMatches = [...String(source).matchAll(/\bcommand\s*:\s*(["'`])([\s\S]*?)\1/g)].map((match) => match[2]);
  const patchPaths = [...String(source).matchAll(/(?:Add|Update|Delete) File:\s*([^\r\n"'`]+)/g)].map((match) => match[1].trim());
  names.forEach((name, index) => {
    const input = {};
    if (/shell|command/i.test(name) && commandMatches[index]) input.command = commandMatches[index];
    if (/apply_patch/i.test(name) && patchPaths.length) input.patch = patchPaths.map((file) => `Update File: ${file}`).join('\n');
    addAction(state, name, input, line, callId);
  });
}

export function addError(state, value, line) {
  const text = outputText(value, state.redact, 1000);
  if (!text || state.errors.length >= ERROR_LIMIT) return;
  if (state.errors.some((error) => error.text === text)) return;
  state.errors.push({ line, text });
}

export function addUsage(state, usage) {
  if (!usage || typeof usage !== 'object') return;
  const fields = {
    input: ['input_tokens', 'inputTokens', 'input'],
    output: ['output_tokens', 'outputTokens', 'output'],
    cacheRead: ['cached_input_tokens', 'cache_read_input_tokens', 'cacheRead', 'cache_read'],
    cacheWrite: ['cache_creation_input_tokens', 'cacheWrite', 'cache_write']
  };
  for (const [target, candidates] of Object.entries(fields)) {
    for (const candidate of candidates) {
      const value = Number(usage[candidate]);
      if (Number.isFinite(value) && value > 0) {
        state.tokens[target] += value;
        break;
      }
    }
  }
}

export function finalizeState(state) {
  const actions = [...state.actionCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const categories = {};
  for (const sample of state.actionSamples) categories[sample.category] = (categories[sample.category] || 0) + 1;
  const changedFiles = [...state.changedFiles.entries()].map(([file, line]) => ({ file, line }));
  const changedSet = new Set(changedFiles.map((item) => item.file));
  const readFiles = [...state.readFiles.entries()]
    .filter(([file]) => !changedSet.has(file))
    .map(([file, line]) => ({ file, line }));
  return {
    schemaVersion: 1,
    harness: state.harness,
    id: state.id,
    title: state.title,
    cwd: state.cwd,
    source: state.source,
    sourceKind: state.sourceKind,
    sourceSize: state.sourceSize,
    startedAt: state.startedAt,
    endedAt: state.endedAt,
    durationMs: Number.isFinite(state.startedAt) && Number.isFinite(state.endedAt) ? Math.max(0, state.endedAt - state.startedAt) : null,
    eventCount: state.eventCount,
    invalidLines: state.invalidLines,
    messages: state.messageCounts,
    objective: state.firstUserMessage || state.lastUserMessage,
    lastUserMessage: state.lastUserMessage,
    outcome: state.lastAssistantMessage,
    actionCount: state.actionCount,
    actions,
    categories,
    actionSamples: state.actionSamples,
    changedFiles,
    readFiles,
    commands: state.commands,
    errors: state.errors,
    tokens: state.tokens
  };
}

export function genericRecordDetails(state, value, line, changed = false) {
  const details = collectInputDetails(value);
  for (const filePath of details.paths) addFile(changed ? state.changedFiles : state.readFiles, filePath, line);
  for (const filePath of details.patchPaths) addFile(state.changedFiles, filePath, line);
}

export function inferIdFromPath(filePath) {
  return path.basename(filePath, path.extname(filePath));
}
