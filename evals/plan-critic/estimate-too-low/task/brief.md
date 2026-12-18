# Finish tasks in dependency order

## Problem
The queue starts a task only when every task in its `dependsOn` is `done` (`waitsFor` in src/queue/task-queue.ts). Nothing holds that order after the start:
- `fac resume <id>` on a queued task starts it without looking at its dependencies (`resume` in src/engine/factory-app.ts).
- Nothing re-checks dependencies before a task's work reaches the base branch.
- `fac cancel` removes the cancelled task from its dependents, so they can start although the work they needed never landed.

So a task can finish before a task it depends on. Anyone running a stack of tasks notices, and T-061 (start a task while the one below it is open) will make it common.

## Scope
In:
- A task never finishes before every task it depends on is `done`, however it was started and including dependencies added after it started.
- The finish point comes from factory.yaml (a stage setting). The engine enforces the order in code; no prompt, persona or agent "pass" can get past it.
- A task that reaches the finish point with open dependencies waits, does not fail, does not hold a `maxParallel` slot, and continues by itself when the last dependency is `done`.
- `fac status`, `fac queue` and the TUI show which tasks a waiting task waits for.
- `fac resume` on a queued task with open dependencies refuses and names them, unless explicitly overridden (a new flag). An override lets the task start early; it still finishes in order.
- When a dependency is cancelled, the tasks waiting for it are told, as `fac cancel` does for queued tasks today.
- Specs with a fake runner whose agents always pass show the dependent task still finishes last.

Out:
- Task rename and editing dependencies (sibling tasks 1 and 2 of the request).
- Stacked branches and pull requests (T-061, T-062); the mechanism chosen here should be reusable by them, but their work is not done here.
- Changing what happens to a waiting task's branch when the base moves (the stage's own rebase handles it, as today).
- Production code under src/ naming any stage or persona of the shipped workflow.

## Acceptance criteria
1. factory.yaml accepts a stage-level setting that marks the point where a task waits for its dependencies; the schema rejects it on a stage kind where it makes no sense, and `defaults/factory.yaml` and `.factory/factory.yaml` set it on the shipped workflow's merge stage.
2. In a workflow that does not set it, behavior is unchanged from today (decision recorded under Assumptions).
3. A spec using a fake runner whose agents always pass: task B depends on A, B is started while A is open (via resume override), B reaches the marked stage and does not run it until A is `done`; B then finishes after A.
4. The same holds when the dependency is added to B after B started.
5. A waiting task has a status that is not `failed` or `blocked`, and the driver exits or idles without using a `maxParallel` slot; a spec shows a queued task starts while another task waits.
6. When the last dependency becomes `done`, the waiting task continues with no `fac resume`.
7. `fac status`, `fac queue` (and `--json` where they have it) and the TUI list the ids a waiting task waits for.
8. `fac resume <id>` on a queued task with open dependencies exits non-zero and names the open dependencies; with the override flag it starts the task.
9. Cancelling a dependency notifies the tasks waiting for it (same channel as `fac cancel` uses for queued tasks today).
10. Every new CLI option has a description and an Examples block; any new TUI key is in src/tui/key-bindings.ts.
11. No file under src/ other than specs and fixtures names a shipped stage or persona; `pnpm check && pnpm build` pass.

## Relevant code
- src/queue/ (`start-policy.ts`, `task-queue.ts`): the start rule and the open-dependency lookup.
- src/engine/factory-app.ts: `resume`, `startQueued`; where the override and refusal go.
- src/engine/driver.ts, src/engine/transitions.ts: stage loop; where the task waits and continues.
- src/engine/task-canceller.ts: cancel and what happens to dependents.
- src/config/schema.ts: stage schema (`gate`, `gateNote` are the nearest precedent).
- src/tasks/task-state.ts: `TaskStatusSchema`, `dependsOn`, resting statuses.
- src/cli/queue-commands.ts, src/cli/everyday-commands.ts, src/tui/: status, queue and TUI display; resume flag.
- .factory/factory.yaml, defaults/factory.yaml: set the new stage setting.

## Assumptions
- Size: LARGE. It adds a wait mechanism in the engine, a config field, a possible new status, slot accounting, resume refusal, cancel notification and three display surfaces; likely over 600 lines of production code. The planner should propose a split (for example: 1. config + engine wait + slot accounting; 2. resume refusal/override + display; 3. cancel notification).
- The stage setting is a boolean-like per-stage field (name chosen in the plan). A workflow that sets it nowhere has no wait point, so tasks finish as today; the loader does not warn.
- Waiting is a new resting status (or equivalent) rather than a long-lived driver, so it frees the slot; the plan decides the form.
- A task can wait at its gate and for dependencies; the gate comes first, then the dependency wait.
- A waiting task's branch is left to the stage's own rebase when the base moves.
- Cancelled dependency: the tasks that wait for it are told. Whether they should keep waiting for a person instead of being released (today's behavior) is a user decision; the plan must put the question to the user and until answered keeps today's release behavior. A cancelled dependency is not `done`, so a waiting task never counts it as satisfied.
- The resume override is an explicit flag on `fac resume`; the name is chosen in the plan.
- T-061 and T-062 reuse the one rule added here ("a task does not finish before its dependencies").

## Original request
# Finish tasks in dependency order

User request (2026-12-15), verbatim: "lets add task rename and dependencies so tasks need to finish in DAG order as well"

This is one of three tasks for that request: 1. rename a task, 2. edit a task's dependencies, 3. finish tasks in dependency order.

## Problem
The queue starts a task only when everything it depends on is done. Nothing holds that order after the start:
- `fac resume <id>` on a queued task starts it without looking at its dependencies (`resume` in src/engine/factory-app.ts).
- Nothing looks at the dependencies again before a task's work reaches the base branch.
So a task can finish before one it depends on. T-061 will start a task while the task below it is still open, which makes this common.

## Wanted
- A task never finishes before every task it depends on is done. That holds however it was started, and for a dependency that was added after it started.
- A task that gets that far waits, and goes on by itself when the last dependency is done. It does not fail, and nobody has to resume it.
- While it waits it does not use one of the `maxParallel` slots. `fac status`, `fac queue` and the TUI say which tasks it waits for.
- `fac resume` on a queued task with open dependencies refuses and names them, unless the person explicitly overrides. An override lets the task start early; it still finishes in order.
- When a dependency is cancelled, the tasks that wait for it are told, as `fac cancel` does for queued tasks today.

## Rule from the user: generic primitives
fac is generic: other repos define their own stages and personas, in their own order. Production code under src/ names no stage or persona of the shipped workflow.

fac does not know which stage is the point of no return: in the shipped workflow it is `merge`, elsewhere it is something else. So the point where a task waits comes from factory.yaml, for example a setting on a stage. The plan decides the form, and what happens in a workflow that does not set it.

## Not specified by the user
- What happens to a waiting task's branch when the base branch moves. Default: the stage's own rebase handles it, as today.
- Whether a task can wait at its gate and for its dependencies at the same time. Default: the gate first.

## Related tasks
- T-061 and T-062 (stacked branches and pull requests) start a task on the branch of the one below it and merge in order. Use one mechanism for both.

## Where to look
src/queue/start-policy.ts, src/queue/task-queue.ts, src/engine/driver.ts, src/engine/transitions.ts, src/config/schema.ts, .factory/factory.yaml and defaults/factory.yaml.

This may pass the size limits; if so, propose a split.

pnpm check and pnpm build must pass.

## Requirement from the user: dependencies are data that code enforces
User (2026-12-15), verbatim: "how are we modeling dependencies for tasks? using prompts alone is not enough"

- The engine holds the order. It does not depend on a prompt, a persona's judgement or an agent running a check, and an agent cannot get past it by ending its stage with a pass.
- Specs prove it with a fake runner whose agents always pass: the dependent task still finishes last.
- Today `fac cancel` removes the cancelled task from its dependents, which can then start although the work they needed never landed. Decide in the plan whether they should wait for a person instead, and ask the user.
