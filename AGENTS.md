# Agent Instructions

- Keep the core CLI zero-dependency and cross-platform.
- Parse large session logs as streams; never read a whole JSONL file into memory.
- Treat source session logs as read-only.
- Redact likely secrets in human-readable output by default.
- Add or update sanitized fixtures whenever a harness parser changes.
- Run `npm test` and `npm run check` before publishing.

