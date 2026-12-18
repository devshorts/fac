# fac repo facts

- TypeScript CLI + Ink TUI, Node 24, pnpm, ESM, strict tsc, vitest.
- `pnpm verify` runs the format check, ESLint, knip and typecheck in under a minute; `pnpm check` runs it and every test; `pnpm check:changed` runs it and the specs affected by changes since origin/main; the factory runs this and CI runs `pnpm check`; `pnpm build` writes dist/. All must pass
  before a change is done. `pnpm lint:fix` fixes what it can; a pre-commit hook lints the staged files and runs knip, but git skips it during a rebase, so run `pnpm verify` after
  resolving a conflict.
- eslint-suppressions.json lists old test-isolation violations. Never add to it; when a change fixes some, run
  `pnpm exec eslint . --prune-suppressions`.
- Contracts live in src/config/schema.ts, src/tasks/task-state.ts, src/tasks/task-store.ts,
  src/git/git-service.ts, src/process/process-launcher.ts, src/runners/runner.ts and
  src/engine/engine-contracts.ts.
- docs/PLAN.md is frozen: do not edit it, and do not ask for it to be updated in a review. Every task
  editing it made it the most conflicted file in the repo. The code, its contracts and the README are the
  current description.
- Tests are colocated *.spec.ts, use real git and real processes in temp dirs; only the LLM CLIs are faked
  (src/testing/fake-runner.ts).
- Every CLI command and option needs a description and an Examples block. The footer and the ? overlay
  share one TUI key table, src/tui/key-bindings.ts. A converted feature owns its keys, help and handlers in its own module
  (see src/tui/stage-picker/) and the table joins it. Add a converted feature's keys in its module, and other keys in the
  table.
- Time and ids come from RuntimeEnv; never call Date.now() or new Date() elsewhere. Only
  src/env/process.environment.ts reads process.env.

## Libraries

Prefer well-established libraries to hand-written code, especially for parsing and rendering (markdown, YAML, dates, diffs, terminal escape handling). Web UI is React + TypeScript + Vite with TanStack (Query, Router, Table) and react-markdown with remark-gfm and rehype-sanitize. Write our own code only for the thin glue a library cannot provide, and say why in the plan.
