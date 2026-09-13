# CLAUDE.md

**The canonical contract is [`AGENTS.md`](./AGENTS.md).** Read it in full, then follow its DOX chain: walk from the repository root to every file you intend to touch and read each `AGENTS.md` along the way (index in the root file's *Child DOX Index*). Do not duplicate content here.

- Process triage, contract tests, browser verification, and user preferences are defined in `AGENTS.md` and override any plugin or global defaults.
- `.cursor/rules/*.mdc` are process rules that defer to `AGENTS.md` (`.cursor/rules/README.mdc` → Precedence).
- Memory bank: read `memory-bank/project-overview.md`, `memory-bank/architecture.md`, `memory-bank/key-patterns.md` before starting; `memory-bank/api-reference.md`, `memory-bank/configuration.md`, `memory-bank/file-map.md` as needed. Update after significant work (`.cursor/rules/01-memory-bank-protocol.mdc`).
