# Project rules (always apply)
Spec: instructions.md. Read Sections 1-3 every session, plus the section for the current phase.
Tool mapping: wherever instructions.md says "Claude Code", it means you.
Where it says CLAUDE.md, use GEMINI.md. Where it says .claude/skills, use .agents/skills.
Ignore references to subagents and hooks.

- One phase at a time. Never build ahead (YAGNI). State is in docs/PROGRESS.md.
- Follow SOLID, DRY, KISS, YAGNI (Section 3). Security beats KISS when they conflict.
- Run `npm run verify` before finishing any task. Any commit message format is allowed. No secrets in git.
- Never invent cryptography. Use only apps/api/src/lib/crypto. Never log secrets.
- Synthetic data only. Never real personal data or real credentials.
- Ask before: schema changes, crypto or auth changes, new dependencies, spec deviations.
- Never run destructive commands (db reset, rm -rf, git push --force) without asking me.
