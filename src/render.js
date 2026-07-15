import path from 'node:path';
import { dateLabel, humanBytes, humanDuration, outputText } from './utils.js';

function section(title, lines) {
  if (!lines.length) return '';
  return `## ${title}\n\n${lines.join('\n')}\n\n`;
}

function evidence(line) {
  return Number.isFinite(line) ? ` (source line ${line})` : '';
}

function renderList(items, emptyText, mapper = (item) => item) {
  if (!items.length) return [`- ${emptyText}`];
  return items.map((item) => `- ${mapper(item)}`);
}

export function renderMarkdown(digest, options = {}) {
  const maxItems = options.full ? 500 : 30;
  const lines = [
    '# Agent session digest',
    '',
    `- **Harness:** ${digest.harness}`,
    `- **Session:** ${digest.title || digest.id}`,
    `- **Project:** ${digest.cwd || 'Unknown'}`,
    `- **Started:** ${dateLabel(digest.startedAt)}`,
    `- **Ended:** ${dateLabel(digest.endedAt)}`,
    `- **Duration:** ${humanDuration(digest.durationMs)}`,
    `- **Source:** ${digest.sourceKind} · ${humanBytes(digest.sourceSize)}`,
    ''
  ];

  lines.push(section('Objective', [digest.objective || '_No user objective was found in the session log._']));
  lines.push(section('Outcome', [digest.outcome || '_No final assistant outcome was found in the session log._']));

  const activity = [
    `- ${digest.eventCount.toLocaleString()} events parsed; ${digest.invalidLines.toLocaleString()} invalid lines skipped.`,
    `- ${digest.messages.user.toLocaleString()} user messages, ${digest.messages.assistant.toLocaleString()} assistant messages, ${digest.messages.tool.toLocaleString()} tool results.`,
    `- ${digest.actionCount.toLocaleString()} tool actions across ${digest.actions.length.toLocaleString()} tool types.`,
    `- ${digest.changedFiles.length.toLocaleString()} changed files, ${digest.readFiles.length.toLocaleString()} read/referenced files, ${digest.errors.length.toLocaleString()} captured errors.`
  ];
  const tokenTotal = Object.values(digest.tokens).reduce((sum, value) => sum + value, 0);
  if (tokenTotal) activity.push(`- Recorded tokens: ${digest.tokens.input.toLocaleString()} input, ${digest.tokens.output.toLocaleString()} output, ${digest.tokens.cacheRead.toLocaleString()} cache-read, ${digest.tokens.cacheWrite.toLocaleString()} cache-write.`);
  lines.push(section('Activity', activity));

  lines.push(section('Tools used', renderList(
    digest.actions.slice(0, maxItems),
    'No tool actions were found.',
    (item) => `\`${item.name}\` × ${item.count.toLocaleString()}`
  )));

  lines.push(section('Files changed', renderList(
    digest.changedFiles.slice(0, maxItems),
    'No changed-file evidence was found.',
    (item) => `\`${item.file}\`${evidence(item.line)}`
  )));

  lines.push(section('Files read or referenced', renderList(
    digest.readFiles.slice(0, maxItems),
    'No file-read evidence was found.',
    (item) => `\`${item.file}\`${evidence(item.line)}`
  )));

  lines.push(section('Commands', renderList(
    digest.commands.slice(0, maxItems),
    'No shell commands were captured.',
    (command) => `\`${outputText(command, false, 500).replace(/`/g, '\\`')}\``
  )));

  lines.push(section('Errors and failed attempts', renderList(
    digest.errors.slice(0, maxItems),
    'No explicit errors were captured.',
    (item) => `${item.text}${evidence(item.line)}`
  )));

  const hidden = {
    tools: Math.max(0, digest.actions.length - maxItems),
    changedFiles: Math.max(0, digest.changedFiles.length - maxItems),
    readFiles: Math.max(0, digest.readFiles.length - maxItems),
    commands: Math.max(0, digest.commands.length - maxItems),
    errors: Math.max(0, digest.errors.length - maxItems)
  };
  const omitted = Object.entries(hidden).filter(([, count]) => count > 0);
  if (omitted.length) {
    lines.push(section('Omitted from this concise view', [
      `- ${omitted.map(([name, count]) => `${count} ${name}`).join(', ')}. Re-run with \`--full\` or \`--format json\`.`
    ]));
  }

  lines.push('---\n');
  lines.push(`Generated from the local source log at \`${path.basename(digest.source)}\`. Session logs were read only.`);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

export function renderJson(digest) {
  return `${JSON.stringify(digest, null, 2)}\n`;
}

