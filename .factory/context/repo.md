# fac repo facts

- TypeScript CLI + Ink TUI, Node 24, pnpm, ESM, strict tsc, vitest.
- `pnpm check` runs typecheck and tests; `pnpm build` writes dist/. All three must pass before a change is done.
- Contracts live in src/config/schema.ts, src/tasks/task-state.ts, src/tasks/task-store.ts,
  src/git/git-service.ts, src/process/process-launcher.ts, src/runners/runner.ts and
  src/engine/engine-contracts.ts. docs/PLAN.md describes the design.
- Tests are colocated *.spec.ts, use real git and real processes in temp dirs; only the LLM CLIs are faked
  (src/testing/fake-runner.ts).
- Every CLI command and option needs a description and an Examples block; TUI keys live in one table
  (src/tui/key-bindings.ts) shared by the footer and the ? overlay.
- Time and ids come from RuntimeEnv; never call Date.now() or new Date() elsewhere.
