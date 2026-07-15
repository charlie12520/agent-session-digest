import fs from 'node:fs';
import path from 'node:path';
import { defaultRoots, discoverSessions, HARNESSES, resolveSession } from './discovery.js';
import { parseSession } from './parser.js';
import { renderJson, renderMarkdown } from './render.js';
import { installSkill } from './skill-install.js';
import { dateLabel, humanBytes } from './utils.js';

const HELP = `agent-session-digest — summarize long coding-agent sessions

Usage:
  agent-session-digest list [--harness all|codex|claude|cursor|omp] [--limit 20]
  agent-session-digest summarize [latest|SESSION_ID|PATH] [--harness HARNESS]
  agent-session-digest doctor
  agent-session-digest install-skill [--targets codex,claude,cursor,omp] [--dry-run]

Summary options:
  --format markdown|json   Output format (default: markdown)
  --output FILE            Write the result to a file
  --full                   Do not cap evidence lists at 30 items
  --no-redact              Disable default secret redaction
  --include-subagents      Include Claude Code subagent logs during discovery

Examples:
  agent-session-digest summarize latest --harness codex
  agent-session-digest summarize bf59899f --harness claude --output digest.md
  agent-session-digest summarize C:\\path\\to\\session.jsonl --format json
`;

function parseArgs(argv) {
  const result = { command: 'help', positionals: [], harness: 'all', format: 'markdown', limit: 20, redact: true };
  const args = [...argv];
  if (args.length && !args[0].startsWith('-')) result.command = args.shift();
  while (args.length) {
    const arg = args.shift();
    if (arg === '--help' || arg === '-h') result.help = true;
    else if (arg === '--harness' || arg === '-a') result.harness = args.shift();
    else if (arg === '--format' || arg === '-f') result.format = args.shift();
    else if (arg === '--output' || arg === '-o') result.output = args.shift();
    else if (arg === '--limit' || arg === '-n') result.limit = Number(args.shift());
    else if (arg === '--targets') result.targets = String(args.shift() || '').split(',').filter(Boolean);
    else if (arg === '--full') result.full = true;
    else if (arg === '--no-redact') result.redact = false;
    else if (arg === '--include-subagents') result.includeSubagents = true;
    else if (arg === '--dry-run') result.dryRun = true;
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else result.positionals.push(arg);
  }
  return result;
}

function validateOptions(options) {
  if (options.harness !== 'all' && !HARNESSES.includes(options.harness)) throw new Error(`Unsupported harness: ${options.harness}`);
  if (!['markdown', 'json'].includes(options.format)) throw new Error(`Unsupported format: ${options.format}`);
  if (!Number.isFinite(options.limit) || options.limit < 1) throw new Error('--limit must be a positive number.');
}

async function listCommand(options) {
  const sessions = await discoverSessions(options);
  const selected = sessions.slice(0, options.limit);
  if (options.format === 'json') {
    console.log(JSON.stringify(selected, null, 2));
    return;
  }
  if (!selected.length) {
    console.log('No matching sessions found.');
    return;
  }
  console.log('HARNESS  UPDATED                   SIZE       SESSION');
  for (const session of selected) {
    console.log(`${session.harness.padEnd(8)} ${dateLabel(session.mtimeMs).padEnd(25)} ${humanBytes(session.size).padEnd(10)} ${session.id}`);
  }
}

async function summarizeCommand(options) {
  const target = options.positionals[0] || 'latest';
  const locator = await resolveSession(target, options);
  const digest = await parseSession(locator, options);
  const output = options.format === 'json' ? renderJson(digest) : renderMarkdown(digest, options);
  if (options.output) {
    const destination = path.resolve(options.output);
    await fs.promises.mkdir(path.dirname(destination), { recursive: true });
    await fs.promises.writeFile(destination, output, 'utf8');
    console.log(destination);
  } else {
    process.stdout.write(output);
  }
}

async function doctorCommand() {
  const roots = defaultRoots();
  console.log(`Node: ${process.version}`);
  for (const harness of HARNESSES) {
    const sessions = await discoverSessions({ harness, roots });
    const paths = harness === 'cursor' ? [...roots.cursor, ...roots.cursorDb] : roots[harness];
    console.log(`\n${harness}: ${sessions.length} session(s)`);
    for (const root of paths) console.log(`  ${fs.existsSync(root) ? '✓' : '·'} ${root}`);
  }
}

async function installSkillCommand(options) {
  const results = await installSkill(options);
  for (const result of results) {
    console.log(`${result.dryRun ? 'would install' : 'installed'} ${result.target}: ${result.destination}`);
  }
  console.log('OMP discovers Codex and Claude user skills when those skill sources are enabled.');
}

export async function runCli(argv) {
  const options = parseArgs(argv);
  if (options.help || options.command === 'help') {
    console.log(HELP);
    return;
  }
  validateOptions(options);
  if (options.command === 'list') return listCommand(options);
  if (options.command === 'summarize' || options.command === 'digest') return summarizeCommand(options);
  if (options.command === 'doctor') return doctorCommand(options);
  if (options.command === 'install-skill') return installSkillCommand(options);
  throw new Error(`Unknown command: ${options.command}`);
}

