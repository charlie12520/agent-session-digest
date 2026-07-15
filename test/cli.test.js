import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

test('CLI summarizes an explicit fixture path as JSON', () => {
  const sessionPath = path.join(here, 'fixtures', 'claude.jsonl');
  const result = spawnSync(process.execPath, [
    path.join(root, 'bin', 'agent-session-digest.js'),
    'summarize', sessionPath, '--format', 'json'
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const digest = JSON.parse(result.stdout);
  assert.equal(digest.harness, 'claude');
  assert.equal(digest.id, 'claude-fixture');
});

test('CLI help documents the core commands', () => {
  const result = spawnSync(process.execPath, [path.join(root, 'bin', 'agent-session-digest.js'), '--help'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /install-skill/);
  assert.match(result.stdout, /summarize/);
});

