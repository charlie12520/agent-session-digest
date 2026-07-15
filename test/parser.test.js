import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseSession } from '../src/parser.js';
import { renderMarkdown } from '../src/render.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name, harness) => ({
  path: path.join(here, 'fixtures', `${name}.jsonl`),
  id: `${name}-fixture`,
  harness,
  sourceKind: 'jsonl',
  size: 0,
  mtimeMs: 0
});

test('parses nested Codex exec tools and patch paths', async () => {
  const digest = await parseSession(fixture('codex', 'codex'));
  assert.equal(digest.harness, 'codex');
  assert.equal(digest.objective, 'Fix the broken greeting and run tests.');
  assert.match(digest.outcome, /all tests pass/i);
  assert.ok(digest.actions.some((item) => item.name === 'shell_command'));
  assert.ok(digest.actions.some((item) => item.name === 'apply_patch'));
  assert.ok(digest.changedFiles.some((item) => item.file.includes('greeting.js')));
  assert.ok(digest.commands.some((command) => command.includes('npm test')));
});

test('parses Claude Code tool calls and usage', async () => {
  const digest = await parseSession(fixture('claude', 'claude'));
  assert.equal(digest.harness, 'claude');
  assert.equal(digest.tokens.input, 100);
  assert.ok(digest.changedFiles.some((item) => item.file.endsWith('README.md')));
  assert.match(digest.outcome, /README added/);
});

test('parses OMP tool calls and explicit errors', async () => {
  const digest = await parseSession(fixture('omp', 'omp'));
  assert.equal(digest.harness, 'omp');
  assert.ok(digest.commands.some((command) => command.includes('npm run build')));
  assert.ok(digest.changedFiles.some((item) => item.file.endsWith('index.js')));
  assert.equal(digest.errors.length, 1);
  assert.match(digest.errors[0].text, /missing import/);
});

test('auto-detects Cursor JSONL and renders Markdown', async () => {
  const locator = fixture('cursor', null);
  const digest = await parseSession(locator);
  assert.equal(digest.harness, 'cursor');
  assert.match(renderMarkdown(digest), /Agent session digest/);
  assert.match(digest.outcome, /streams JSONL/);
});

test('parses Cursor composer data from state.vscdb', async (context) => {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    context.skip('node:sqlite is unavailable on this Node version');
    return;
  }

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-session-digest-'));
  const databasePath = path.join(directory, 'state.vscdb');
  const composerId = 'cursor-db-fixture';
  const database = new DatabaseSync(databasePath);
  try {
    database.exec('CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value TEXT)');
    const insert = database.prepare('INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)');
    insert.run(`composerData:${composerId}`, JSON.stringify({
      name: 'SQLite fixture',
      fullConversationHeadersOnly: [{ bubbleId: 'u1' }, { bubbleId: 'a1' }]
    }));
    insert.run(`bubbleId:${composerId}:u1`, JSON.stringify({
      type: 1,
      text: 'Inspect the app and fix the failed build.'
    }));
    insert.run(`bubbleId:${composerId}:a1`, JSON.stringify({
      type: 2,
      text: 'The build now passes.',
      toolFormerData: { name: 'run_terminal_command', command: 'npm test' }
    }));
  } finally {
    database.close();
  }

  try {
    const digest = await parseSession({
      path: databasePath,
      id: composerId,
      harness: 'cursor',
      sourceKind: 'cursor-vscdb',
      size: fs.statSync(databasePath).size,
      mtimeMs: fs.statSync(databasePath).mtimeMs
    });
    assert.equal(digest.objective, 'Inspect the app and fix the failed build.');
    assert.match(digest.outcome, /build now passes/);
    assert.ok(digest.actions.some((item) => item.name === 'run_terminal_command'));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
