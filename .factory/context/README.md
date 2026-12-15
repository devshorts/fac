# Context for fac personas

Every Markdown file in this folder, except this README, is given to every persona at the start of
every run, in file-name order. Use it for what an engineer new to this repo would need on day one and
cannot learn quickly from the code:

- Architecture: the main components, how data flows between them, and which ones are off limits.
- Conventions: naming, error handling, logging, and test style that reviewers enforce.
- Commands: how to install, build, typecheck, lint, test, and run the app locally.
- Product voice: who the users are and how user-facing text should sound.
- Constraints: compliance rules, performance budgets, supported platforms.

Keep each file short and current. Personas read all of it on every run, so stale or bulky context
costs time and misleads them. Prefer one topic per file, for example `architecture.md`, `testing.md`.

Notes for a single persona go in `.factory/personas/<name>.local.md` instead; only that persona sees
them.
