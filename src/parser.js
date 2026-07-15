import fs from 'node:fs';
import readline from 'node:readline';
import {
  addAction,
  addError,
  addMessage,
  addNestedExecActions,
  addUsage,
  createState,
  finalizeState,
  genericRecordDetails,
  observeTime
} from './digest.js';
import { extractText, parseJson } from './utils.js';

function detectHarnessFromPath(filePath) {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  if (normalized.includes('/.codex/')) return 'codex';
  if (normalized.includes('/.claude/')) return 'claude';
  if (normalized.includes('/.omp/')) return 'omp';
  if (normalized.includes('/.cursor/')) return 'cursor';
  return null;
}

function detectHarnessFromRecord(record) {
  if (!record || typeof record !== 'object') return null;
  if (['session_meta', 'event_msg', 'response_item', 'turn_context', 'world_state'].includes(record.type)) return 'codex';
  if (record.role === 'user' || record.role === 'assistant') return 'cursor';
  if (record.uuid || ['queue-operation', 'last-prompt', 'custom-title'].includes(record.type)) return 'claude';
  if (record.sessionId && ['user', 'assistant', 'system'].includes(record.type) && record.message) return 'claude';
  if (['model_change', 'thinking_level_change', 'mode_change', 'compaction', 'custom_message'].includes(record.type)) return 'omp';
  if (record.type === 'session' && ('parentId' in record || 'v' in record)) return 'omp';
  return null;
}

function codexMessageContent(payload) {
  return extractText(payload?.content || payload?.message || '');
}

function parseCodex(state, row, line) {
  const payload = row.payload || {};
  observeTime(state, row.timestamp, payload.timestamp, payload.started_at, payload.completed_at);
  if (row.type === 'session_meta') {
    state.id = payload.id || payload.session_id || state.id;
    state.cwd ||= payload.cwd || '';
    return;
  }
  if (row.type === 'event_msg') {
    if (payload.type === 'user_message') addMessage(state, 'user', payload.message || payload.text_elements, line, row.timestamp);
    if (payload.type === 'agent_message') addMessage(state, 'assistant', payload.message, line, row.timestamp);
    if (payload.type === 'task_complete' && payload.last_agent_message) addMessage(state, 'assistant', payload.last_agent_message, line, payload.completed_at);
    if (payload.type === 'token_count') addUsage(state, payload.info?.total_token_usage || payload.info);
    return;
  }
  if (row.type !== 'response_item') return;
  if (payload.type === 'message') {
    addMessage(state, payload.role === 'user' ? 'user' : 'assistant', codexMessageContent(payload), line, row.timestamp);
    return;
  }
  if (payload.type === 'function_call' || payload.type === 'custom_tool_call') {
    const input = payload.arguments ?? payload.input ?? {};
    const name = payload.name || 'tool';
    if ((name === 'exec' || name === 'functions.exec') && typeof input === 'string') {
      addNestedExecActions(state, input, line, payload.call_id || payload.id);
    } else {
      addAction(state, name, input, line, payload.call_id || payload.id);
    }
    return;
  }
  if (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') {
    const output = typeof payload.output === 'string' ? payload.output : JSON.stringify(payload.output || '');
    addMessage(state, 'tool', output, line, row.timestamp);
  }
}

function parseClaude(state, row, line) {
  observeTime(state, row.timestamp);
  state.id = row.sessionId || state.id;
  state.cwd ||= row.cwd || '';
  if (row.type === 'custom-title') state.title = row.customTitle || row.title || state.title;
  const message = row.message || {};
  const role = message.role || (row.type === 'assistant' || row.type === 'user' ? row.type : null);
  if (role) addMessage(state, role, message.content ?? row.content, line, row.timestamp);
  if (role === 'assistant' && Array.isArray(message.content)) {
    for (const part of message.content) {
      if (part?.type === 'tool_use') addAction(state, part.name, part.input || {}, line, part.id);
    }
  }
  if (role === 'user' && Array.isArray(message.content)) {
    for (const part of message.content) {
      if (part?.type === 'tool_result' && part.is_error) addError(state, extractText(part.content), line);
    }
  }
  addUsage(state, message.usage);
  if (row.toolUseResult) genericRecordDetails(state, row.toolUseResult, line);
}

function parseOmp(state, row, line) {
  observeTime(state, row.timestamp, row.updatedAt);
  if (row.type === 'session') {
    state.id = row.id || state.id;
    state.cwd ||= row.cwd || '';
  }
  if (row.type === 'title' || row.type === 'title_change') state.title = row.title || row.previousTitle || state.title;
  if (row.type !== 'message' || !row.message) return;
  const message = row.message;
  addMessage(state, message.role, message.content, line, message.timestamp || row.timestamp);
  if (message.role === 'assistant' && Array.isArray(message.content)) {
    for (const part of message.content) {
      if (part?.type === 'toolCall') addAction(state, part.name, part.arguments || {}, line, part.id);
    }
  }
  if (message.role === 'toolResult' && message.isError) addError(state, extractText(message.content), line);
  addUsage(state, message.usage);
}

function parseCursor(state, row, line) {
  observeTime(state, row.timestamp, row.createdAt, row.updatedAt);
  state.id = row.sessionId || row.composerId || state.id;
  state.cwd ||= row.cwd || row.workspace || '';
  const role = row.role || row.message?.role;
  const content = row.message?.content ?? row.content ?? row.text;
  if (role) addMessage(state, role, content, line, row.timestamp);
  const blocks = Array.isArray(content) ? content : [];
  for (const block of blocks) {
    if (block?.type === 'tool_use' || block?.type === 'toolCall') {
      addAction(state, block.name, block.input || block.arguments || {}, line, block.id);
    }
  }
  if (row.toolFormerData) {
    const tool = row.toolFormerData.tool || row.toolFormerData.name || 'cursor-tool';
    addAction(state, tool, row.toolFormerData, line, row.bubbleId);
  }
  genericRecordDetails(state, row, line, false);
}

async function parseJsonl(locator, options) {
  let harness = locator.harness || detectHarnessFromPath(locator.path);
  const state = createState({ ...locator, harness: harness || 'unknown' }, options);
  const stream = fs.createReadStream(locator.path, { encoding: 'utf8' });
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let line = 0;
  for await (const raw of lines) {
    line += 1;
    if (!raw.trim()) continue;
    let row;
    try {
      row = JSON.parse(raw);
    } catch {
      state.invalidLines += 1;
      continue;
    }
    harness ||= detectHarnessFromRecord(row);
    state.harness = harness || 'unknown';
    state.eventCount += 1;
    if (harness === 'codex') parseCodex(state, row, line);
    else if (harness === 'claude') parseClaude(state, row, line);
    else if (harness === 'omp') parseOmp(state, row, line);
    else if (harness === 'cursor') parseCursor(state, row, line);
  }
  if (!harness) throw new Error(`Could not detect session harness for ${locator.path}. Pass --harness.`);
  return finalizeState(state);
}

async function parseCursorDatabase(locator, options) {
  const { DatabaseSync } = await import('node:sqlite');
  const state = createState(locator, options);
  const db = new DatabaseSync(locator.path, { readOnly: true });
  try {
    const composerRow = db.prepare('SELECT value FROM cursorDiskKV WHERE key = ?').get(`composerData:${locator.id}`);
    if (!composerRow) throw new Error(`Cursor composer not found: ${locator.id}`);
    const composer = parseJson(composerRow.value) || {};
    state.title = composer.name || composer.title || '';
    state.cwd = composer.workspacePath || composer.cwd || '';
    observeTime(state, composer.createdAt, composer.updatedAt, composer.lastUpdatedAt);
    const rows = db.prepare('SELECT key, value FROM cursorDiskKV WHERE key LIKE ?').all(`bubbleId:${locator.id}:%`);
    const bubbleMap = new Map();
    for (const row of rows) {
      const id = String(row.key).split(':').slice(2).join(':');
      const bubble = parseJson(row.value);
      if (bubble) bubbleMap.set(id, bubble);
    }
    const headers = composer.fullConversationHeadersOnly || [];
    const ordered = headers.length ? headers.map((header) => bubbleMap.get(header.bubbleId)).filter(Boolean) : [...bubbleMap.values()];
    let line = 0;
    for (const bubble of ordered) {
      line += 1;
      state.eventCount += 1;
      const role = bubble.type === 1 ? 'user' : bubble.type === 2 ? 'assistant' : bubble.role;
      addMessage(state, role, bubble.text || bubble.content || bubble.message?.content, line, bubble.createdAt || bubble.timestamp);
      if (bubble.toolFormerData) addAction(state, bubble.toolFormerData.name || bubble.toolFormerData.tool || 'cursor-tool', bubble.toolFormerData, line, bubble.bubbleId);
      genericRecordDetails(state, bubble, line, false);
    }
  } finally {
    db.close();
  }
  return finalizeState(state);
}

export async function parseSession(locator, options = {}) {
  if (locator.sourceKind === 'cursor-vscdb') return parseCursorDatabase(locator, options);
  return parseJsonl(locator, options);
}
