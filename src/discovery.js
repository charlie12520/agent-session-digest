import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safeStat, walkFiles } from './utils.js';

export const HARNESSES = ['codex', 'claude', 'cursor', 'omp'];

export function defaultRoots(home = os.homedir()) {
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const codexHome = process.env.CODEX_HOME || path.join(home, '.codex');
  const claudeHome = process.env.CLAUDE_HOME || path.join(home, '.claude');
  const cursorHome = process.env.CURSOR_HOME || path.join(home, '.cursor');
  const ompAgentHome = process.env.OMP_CODING_AGENT_DIR || path.join(home, process.env.OMP_CONFIG_DIR || '.omp', 'agent');
  return {
    codex: [path.join(codexHome, 'sessions'), path.join(codexHome, 'archived_sessions')],
    claude: [path.join(claudeHome, 'projects')],
    cursor: [path.join(cursorHome, 'projects'), path.join(cursorHome, 'chats')],
    cursorDb: [path.join(appData, 'Cursor', 'User', 'globalStorage', 'state.vscdb')],
    omp: [path.join(ompAgentHome, 'sessions')]
  };
}

function locatorFromFile(harness, filePath, sourceKind = 'jsonl') {
  const stat = safeStat(filePath);
  if (!stat) return null;
  return {
    harness,
    sourceKind,
    path: filePath,
    id: path.basename(filePath, path.extname(filePath)),
    mtimeMs: stat.mtimeMs,
    size: stat.size
  };
}

async function discoverJsonl(harness, roots, options) {
  const files = [];
  for (const root of roots) {
    const found = await walkFiles(root, (filePath) => {
      if (!filePath.toLowerCase().endsWith('.jsonl')) return false;
      if (harness === 'claude' && !options.includeSubagents && filePath.includes(`${path.sep}subagents${path.sep}`)) return false;
      if (harness === 'omp' && path.basename(filePath).startsWith('__')) return false;
      if (harness === 'cursor' && !filePath.includes(`${path.sep}agent-transcripts${path.sep}`) && !filePath.includes(`${path.sep}chats${path.sep}`)) return false;
      return true;
    }, { maxDepth: harness === 'codex' ? 5 : 10 });
    files.push(...found);
  }
  return files.map((filePath) => locatorFromFile(harness, filePath)).filter(Boolean);
}

async function discoverCursorDatabases(databasePaths) {
  const locators = [];
  for (const databasePath of databasePaths) {
    if (!fs.existsSync(databasePath)) continue;
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(databasePath, { readOnly: true });
      const rows = db.prepare("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'composerData:%'").all();
      const stat = safeStat(databasePath);
      for (const row of rows) {
        const id = String(row.key).slice('composerData:'.length);
        if (!id) continue;
        let value = {};
        try { value = JSON.parse(row.value); } catch {}
        const rawTime = value.createdAt || value.lastUpdatedAt || value.updatedAt;
        const parsedTime = typeof rawTime === 'string' ? Date.parse(rawTime) : Number(rawTime);
        locators.push({
          harness: 'cursor',
          sourceKind: 'cursor-vscdb',
          path: databasePath,
          id,
          mtimeMs: Number.isFinite(parsedTime) ? parsedTime : stat?.mtimeMs || 0,
          size: stat?.size || 0
        });
      }
      db.close();
    } catch {
      // Cursor JSONL discovery remains available on Node versions without node:sqlite.
    }
  }
  return locators;
}

export async function discoverSessions(options = {}) {
  const roots = options.roots || defaultRoots(options.home);
  const harnesses = !options.harness || options.harness === 'all'
    ? HARNESSES
    : [options.harness];
  const groups = await Promise.all(harnesses.map(async (harness) => {
    if (!HARNESSES.includes(harness)) throw new Error(`Unsupported harness: ${harness}`);
    const found = await discoverJsonl(harness, roots[harness] || [], options);
    if (harness === 'cursor') found.push(...await discoverCursorDatabases(roots.cursorDb || []));
    return found;
  }));
  return groups.flat().sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export async function resolveSession(target = 'latest', options = {}) {
  if (target && target !== 'latest' && fs.existsSync(target)) {
    const stat = safeStat(target);
    return {
      harness: options.harness && options.harness !== 'all' ? options.harness : null,
      sourceKind: 'jsonl',
      path: path.resolve(target),
      id: path.basename(target, path.extname(target)),
      mtimeMs: stat?.mtimeMs || 0,
      size: stat?.size || 0
    };
  }
  const sessions = await discoverSessions(options);
  if (!sessions.length) throw new Error('No matching sessions found. Run `agent-session-digest doctor`.');
  if (!target || target === 'latest') return sessions[0];
  const exact = sessions.find((session) => session.id === target || path.basename(session.path) === target);
  if (exact) return exact;
  const partial = sessions.filter((session) => session.id.includes(target) || session.path.includes(target));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) throw new Error(`Session selector is ambiguous (${partial.length} matches): ${target}`);
  throw new Error(`Session not found: ${target}`);
}

