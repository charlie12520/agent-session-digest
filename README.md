# Agent Session Digest

Turn a huge coding-agent transcript into a concise, evidence-backed report of what the agent actually did.

`agent-session-digest` reads local sessions from **Codex**, **Claude Code**, **Cursor**, and **Oh My Pi**, normalizes their different event formats, and reports:

- the original objective and final outcome;
- tools used and action counts;
- files changed, read, or referenced;
- shell commands;
- explicit errors and failed attempts;
- duration, message counts, and recorded token usage.

Session logs stay local and are opened read-only. Likely secrets are redacted from output by default.

## Why this exists

Existing tools cover parts of the problem:

- [Codbash](https://github.com/vakovalskii/codbash) is the closest cross-harness viewer and handoff tool.
- [Kibitz](https://github.com/kibitzsh/kibitz) monitors live Claude Code and Codex sessions.
- [claude-code-history-viewer](https://github.com/jhlee0409/claude-code-history-viewer) provides a rich Claude Code history UI.
- [cursor-history](https://github.com/S2thend/cursor-history) deeply explores Cursor history.
- [Déjà](https://github.com/kateleext/deja) turns Claude Code history into searchable episodic memory.

The missing layer was a small, scriptable command focused on one question: **after a very long session, what did the agent actually accomplish?**

## Requirements

- Node.js 20 or newer.
- Node.js 22.5 or newer only if Cursor sessions must be read from `state.vscdb`. Cursor JSONL transcripts work on Node 20.

## Install from GitHub

```powershell
npm install -g github:charlie12520/agent-session-digest
agent-session-digest doctor
```

The shorter `asd` command is installed as an alias.

## Quick start

```powershell
# Find recent sessions across every supported harness
agent-session-digest list --harness all --limit 20

# Summarize the latest Codex session
agent-session-digest summarize latest --harness codex

# Select a session by a unique ID fragment
agent-session-digest summarize bf59899f --harness claude

# Analyze an exported or nonstandard JSONL path
agent-session-digest summarize "C:\path\to\session.jsonl" --format json

# Save a detailed Markdown report
agent-session-digest summarize latest --harness omp --full --output session-digest.md
```

## Install the agent skill

```powershell
agent-session-digest install-skill
```

This installs the `session-digest` skill for Codex, Claude Code, and Cursor. OMP can discover the Codex and Claude user skill directories through its normal skill settings.

Then ask an agent:

> Use session-digest to tell me everything meaningful the agent did in my latest long Codex session, including changed files, failures, and anything unfinished.

## Commands

### `list`

Lists recent discovered sessions without parsing their full contents.

```powershell
agent-session-digest list --harness all --limit 50
agent-session-digest list --harness cursor --format json
```

### `summarize`

Streams and summarizes one session. The selector can be `latest`, a full/partial session ID, or a JSONL path.

```powershell
agent-session-digest summarize latest --harness claude
agent-session-digest summarize 019f6366 --harness codex --format json
```

Options:

- `--format markdown|json`
- `--output <file>`
- `--full`
- `--no-redact`
- `--include-subagents`

### `doctor`

Shows the exact session roots checked and how many sessions were discovered for each harness.

### `install-skill`

Installs the bundled skill into user skill directories.

```powershell
agent-session-digest install-skill --targets codex,claude,cursor
agent-session-digest install-skill --dry-run
```

## Default data sources

| Harness | Sources |
| --- | --- |
| Codex | `~/.codex/sessions/**/*.jsonl`, `~/.codex/archived_sessions/*.jsonl` |
| Claude Code | `~/.claude/projects/**/*.jsonl` |
| Cursor | `~/.cursor/projects/*/agent-transcripts/**/*.jsonl`, `~/.cursor/chats/**/*`, Cursor `state.vscdb` on Node 22.5+ |
| Oh My Pi | `~/.omp/agent/sessions/**/*.jsonl` |

Environment overrides such as `CODEX_HOME`, `CLAUDE_HOME`, `CURSOR_HOME`, `OMP_CONFIG_DIR`, and `OMP_CODING_AGENT_DIR` are honored.

## Design

- **Streaming first:** JSONL is processed one line at a time, including sessions tens or hundreds of megabytes long.
- **Deterministic core:** the CLI extracts evidence without requiring an API key or model call.
- **Agent-enhanced narrative:** the bundled skill lets any supported agent turn the structured digest into a higher-level handoff or retrospective.
- **Read-only sources:** the tool never edits, migrates, resumes, or deletes source sessions.
- **Safe sharing:** likely API keys, tokens, passwords, and private keys are redacted unless `--no-redact` is explicitly passed.

## Development

```powershell
npm test
npm run check
node .\bin\agent-session-digest.js doctor
```

## Current limitations

- “Success” is reported from recorded agent output, not independently re-verified against the repository.
- Cursor has changed storage formats over time. Modern transcript JSONL and the current `cursorDiskKV` composer layout are supported; unknown legacy layouts may require an exported JSONL file.
- Tool inputs generated through wrapper runtimes may expose less detail than native tool calls. The parser still records the nested tool names and any visible command or patch paths.

## License

MIT

