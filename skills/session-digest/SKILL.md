---
name: session-digest
description: Summarize what an agent actually did in a long Codex, Claude Code, Cursor, or Oh My Pi session using local read-only session evidence.
---

# Session Digest

Use this skill when the user asks what happened in a long coding-agent session, wants a handoff, or needs actions, changed files, commands, errors, and unfinished work recovered from session history.

## Workflow

1. Run `agent-session-digest list --harness all --limit 20` to locate the requested session. If the user says "this session" or "latest", prefer the matching current harness.
2. Run `agent-session-digest summarize <session-id> --harness <harness> --format json`.
3. Use the structured evidence to write a concise narrative covering:
   - the original objective;
   - the final outcome;
   - meaningful work performed;
   - files changed and important commands;
   - failures, recoveries, blockers, and unfinished work.
4. Distinguish recorded facts from your inference. Do not claim success only because a tool call ran.
5. Keep source logs read-only. Never include secrets found in a transcript.

For a user-facing artifact, run the same command with `--format markdown --output <name>.md`.

## Useful commands

```text
agent-session-digest doctor
agent-session-digest summarize latest --harness codex
agent-session-digest summarize latest --harness claude --full
agent-session-digest summarize <path-to-jsonl> --format json
```

