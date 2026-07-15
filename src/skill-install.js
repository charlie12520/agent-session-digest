import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourceSkill = path.resolve(here, '..', 'skills', 'session-digest');

export function skillTargets(home = os.homedir()) {
  return {
    codex: path.join(process.env.CODEX_HOME || path.join(home, '.codex'), 'skills', 'session-digest'),
    claude: path.join(process.env.CLAUDE_HOME || path.join(home, '.claude'), 'skills', 'session-digest'),
    cursor: path.join(process.env.CURSOR_HOME || path.join(home, '.cursor'), 'skills', 'session-digest')
  };
}

export async function installSkill(options = {}) {
  const targets = skillTargets(options.home);
  let requested = options.targets?.length ? options.targets : ['codex', 'claude', 'cursor'];
  if (requested.includes('all')) requested = ['codex', 'claude', 'cursor'];
  if (requested.includes('omp')) {
    requested = [...new Set([...requested.filter((item) => item !== 'omp'), 'codex', 'claude'])];
  }
  const results = [];
  for (const name of requested) {
    const destination = targets[name];
    if (!destination) throw new Error(`Unsupported skill target: ${name}`);
    if (!options.dryRun) {
      await fs.promises.mkdir(path.dirname(destination), { recursive: true });
      await fs.promises.rm(destination, { recursive: true, force: true });
      await fs.promises.cp(sourceSkill, destination, { recursive: true });
    }
    results.push({ target: name, destination, dryRun: Boolean(options.dryRun) });
  }
  return results;
}

