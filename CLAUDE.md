# Claude Code project memory

@AGENTS.md

The imported `AGENTS.md` is the canonical instruction set for this repository.
Follow it as project memory in every Claude Code session. Do not duplicate or
rewrite its banner-generation rules here; update `AGENTS.md` when the shared
contract changes.

Claude Code may operate and modify the project, but full-mode image generation
still runs through the repository's headless Codex CLI integration because that
is where the required built-in GPT Image 2 tool is available.

## Session handoff

`HANDOFF.md` carries the running state of the work: what the current branch
changed and why, what is verified versus still owed a live QA run, the runtime
constraints (Codex CLI auth, image-tool resolution ceiling, usage limits), the
open items, and the gotchas that have already cost time. Read it at the start of
a session and update it when the state moves — it is a log of the work, not a
second copy of the `AGENTS.md` rules.
