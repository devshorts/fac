# Plan: Finish tasks in dependency order (T-088)

## Approach
A stage in factory.yaml can set `waitForDependencies: true`. Before the driver runs (or skips) such a stage, code checks the task's dependencies. With an open one, the task takes a new resting status, `awaiting_tasks`, the driver exits and its slot frees. The start policy, which already runs whenever any task rests, starts waiting tasks whose dependencies are done, ahead of queued ones. No agent output reaches this check, so no "pass" gets around it.

The check and the status write happen under the one state lock that dependency edits already use. A dependency is therefore either seen by the check, or added after the stage began and refused. We rejected three alternatives: a long-lived driver that polls (holds a slot, dies with the machine), a check inside the stage's script (each repo must remember it), and a check in front of `done` (the work has already landed by then).

## Assumptions
- **Question for the user: should a cancelled dependency release its dependents?** The brief asks us to put this to the user and to keep today's behavior until it is answered, so it does not stop the task. Default: queued dependents are released, as today. Started dependents keep the dependency, also as today, so with a wait stage they now wait for a person. Alternative: queued dependents also wait for a person; that means removing the `dropDependency(taskId, 'queued')` call in `dropFromQueue`.
- **Only `done` satisfies a dependency.** A dependency that merged but is blocked at a later stage still holds its dependents. Alternative: count it once it passes its own wait stage; rejected because the brief says `done`.
- **No stage sets it:** nothing waits and every current behavior stays, except that `fac resume` refuses a task that never ran and has open dependencies (criterion 8). The loader gives no warning.
- **Several stages may set it.** Each one checks. The check also runs when the stage would be skipped, so `sizes` cannot bypass it.
- **A dependency added once the last wait stage is running or passed is refused.** The work may have landed, so the order can no longer be kept. Alternative: accept it and finish out of order.
- **Waiting tasks restart within `maxParallel`,** before queued tasks, in id order.
- **Deleting a cancelled task that a started task still waits for is refused.** Today `fac delete` drops the dependency, which would silently release the waiter.
- **The override is `--ignore-dependencies`.** It cannot be combined with `--from`, and it does not release a task in `awaiting_tasks`.
- **One pull request:** the estimate is below 600 lines, so the brief's suggested split is not needed.

## Contracts
```ts
// src/config/schema.ts -- spread into PersonaStageSchema, PersonaGroupStageSchema, CommandStageSchema only.
// The action stages stay strict objects without it, so they reject the key.
const waitFields = {
  /** The task waits before this stage until every task it depends on is done; absent = false. */
  waitForDependencies: z.boolean().optional(),
};
export function waitsForDependencies(stage: Stage): boolean;

// src/tasks/task-state.ts
// before: 'ready'|'running'|'awaiting_gate'|'paused'|'blocked'|'failed'|'done'|'cancelled'
// after: the same plus 'awaiting_tasks' (after 'awaiting_gate'); also a member of RESTING_STATUSES.

// src/tasks/task-store.ts
/** Runs under the state lock; task has the dependsOn on disk, tasks is every readable task. Must not call the store. */
export type SettleState = (task: TaskState, tasks: readonly TaskState[]) => TaskState;
// before: save(state: TaskState): TaskState
// after:
save(state: TaskState, settle?: SettleState): TaskState;
// src/engine/driver-task-record.ts -- before: replace(next: TaskState): TaskState
replace(next: TaskState, settle?: SettleState): TaskState;
// Existing callers of both compile unchanged, as does the save stub in brief-updater.ts.

// src/engine/dependency-wait.ts (new, pure)
/**
 * Statuses other than ready and awaiting_tasks: unchanged.
 * Stage waits, openDependencies not empty: awaiting_tasks (the same object when it already is).
 * Stage waits, none open: running, so a concurrent addDependency sees that the stage began.
 * Stage does not wait: awaiting_tasks -> ready; ready unchanged.
 */
export function settleDependencyWait(input: {
  task: TaskState; workflow: Workflow; openDependencies: readonly string[]; now: string;
}): TaskState;
/** The last wait stage is behind the task, or is current and running or awaiting_gate. False when no stage waits. */
export function isPastDependencyWait(workflow: Workflow, task: Pick<TaskState, 'stage' | 'status'>): boolean;
/** Some stage waits and the task is not past the last one. */
export function willWaitForDependencies(workflow: Workflow, task: Pick<TaskState, 'stage' | 'status'>): boolean;

// src/engine/task-view.ts -- added to TaskView, required, so `fac status --json` prints them
waitsFor: string[];          // dependency ids not done; [] once the task is done or cancelled
waitsForCancelled: string[]; // the subset of waitsFor that is cancelled
// needsYou is also true when status is awaiting_tasks and waitsForCancelled is not empty.

// src/engine/task-links.ts (new): the TaskView fields that come from other tasks
export type TaskLinks = Pick<TaskView, 'children' | 'waitsFor' | 'waitsForCancelled'>;
export class TaskLinkIndex { constructor(tasks: readonly TaskState[]); of(task: TaskState): TaskLinks; }

// src/engine/task-queue-service.ts
// before: viewOf: (task: TaskState, children: string[]) => TaskView
// after:  viewOf: (task: TaskState, links: TaskLinks) => TaskView;  new dep:
workflowOf: (task: Pick<TaskState, 'kind'>) => Workflow;
/** Started open tasks that depend on taskId and will still wait for it. */
startedWaiters(taskId: string): string[];

// src/engine/engine-contracts.ts
export interface ResumeOptions {
  from?: string;
  /** Start a task that has not run yet although its dependencies are open. Default false. */
  ignoreDependencies?: boolean;
}

// src/views/task-labels.ts
/** "waits for T-001, T-002 (cancelled)"; undefined unless status is awaiting_tasks. */
export function dependencyWaitLabel(view: Pick<TaskView, 'task' | 'waitsFor' | 'waitsForCancelled'>): string | undefined;
// src/views/task-attention.ts -- new Attention member
| { readonly kind: 'dependencies'; readonly waitsFor: readonly string[]; readonly cancelled: readonly string[] }
// src/views/task-order.ts -- DashboardRow.queueMarker renamed waitMarker?: string; now also set on awaiting_tasks rows
```
CLI: `fac resume <id> --ignore-dependencies` (boolean, default false).

Errors, all `FactoryError` (exit 1):
- Resume of a task that never ran: `T-002 waits for T-001; add --ignore-dependencies to start it anyway.`
- Resume in `awaiting_tasks` with open dependencies: `T-002 waits at "<stage>" for T-001; it continues by itself when they are done.`
- Both flags: `Use either --from or --ignore-dependencies, not both.`
- Late dependency: `T-002 is past the stage that waits for dependencies; it can no longer wait for T-001.`
- Delete: `T-002 still waits for T-001; run \`fac queue after T-002 T-001 --remove\` first.`

## Files
- `src/config/schema.ts`: the stage flag and its accessor.
- `src/tasks/task-state.ts`: the new resting status.
- `src/tasks/task-store.ts`, `src/tasks/file-task-store.ts`: `save` with `settle`.
- `src/engine/driver-task-record.ts`: `replace` with `settle`.
- `src/engine/task-view.ts`: the two new view fields.
- `src/engine/engine-contracts.ts`: `ResumeOptions`, and the doc comments of `resume`, `addDependency`, `cancel`, `deleteTask` and the transition rules.
- `src/engine/dependency-wait.ts`, `src/engine/task-links.ts`: new.
- `src/engine/driver.ts`: settle the wait in `runUntilRest`.
- `src/engine/transitions.ts`: `halt` also accepts `awaiting_tasks`, so pause and stop work on a waiting task.
- `src/queue/start-policy.ts`: start waiting tasks first.
- `src/engine/task-queue-service.ts`, `src/engine/factory-app.ts`, `src/engine/task-entry-cache.ts`: links, refusals, `needsYou`.
- `src/engine/task-canceller.ts`: name the tasks that still wait.
- `src/cli/steering-commands.ts`, `src/cli/queue-commands.ts`, `src/cli/everyday-commands.ts`: flag and display.
- `src/views/task-labels.ts`, `task-order.ts`, `task-attention.ts`, `current-work.ts`: wait text.
- `src/tui/task-view/task-view-header.ts`, `src/tui/dashboard/detail-pane-lines.ts`, `task-list-lines.ts`: status words, marker, attention. No new key.
- `src/web/task-row.ts`, `src/web/web-api-contracts.ts`, `web/src/task-row-view.ts`: status word and tone; no resume command for a waiting task.
- `defaults/factory.yaml`, `.factory/factory.yaml`: set the flag on `merge`; document it in the header comment of both.
- `README.md`, `docs/PLAN.md`, `skill/SKILL.md`: the wait, the flag, the status, the new fields.
- `src/testing/fake-factory-app.ts` (fixture): `waitsFor` and `waitsForCancelled` options, default `[]`; the same `needsYou` rule.

## Estimate
480 lines of production code, including YAML and docs.

## Steps
1. Add `waitFields` and `waitsForDependencies`. Set the flag in both factory.yaml files together, because the parity spec compares them.
2. Add `awaiting_tasks` and fill every exhaustive `Record<TaskStatus, ...>` and `switch` the compiler reports. Words: TUI and web `waiting on tasks`; tones `dim` and `muted`.
3. Add `settle` to `FileTaskStore.save`: inside the lock, merge the `dependsOn` on disk, then write `settle(merged, this.list())`. Pass it through `TaskRecord.replace`.
4. Write `dependency-wait.ts`. In `runUntilRest`, after `drainInbox` and unless halted, call a new private `settleDependencies(record)`. It returns early unless the stage waits or the status is `awaiting_tasks`; otherwise it calls `record.replace(record.state, settle)`, where `settle` passes `waitsFor(task, tasksById(tasks))` to `settleDependencyWait`. The resting check follows it. Setup sets `ready` again, so the check repeats after setup. `openRecord` leaves `awaiting_tasks` alone, so a pause or cancel applies to a waiting task.
5. In `tasksToStart`, put idle `awaiting_tasks` tasks with no open dependency before the queued ones, then slice to the free slots. `startQueuedAfterRest` runs after the lock is released, so when A finishes while B is parking, B's own driver restarts B.
6. Add `TaskLinkIndex` and use it in `listTasks`, `getTask` and `TaskQueueService.queue`. `TaskEntry` omits the two new fields, because they change without the task's own files changing. Extend `needsYou`.
7. In `FactoryApp.resume`, accept `awaiting_tasks`. Refuse it while dependencies are open, else `ensureDriver`. For a task with `runs.length === 0`, refuse open dependencies unless `ignoreDependencies`; this also covers one paused before its first run. Add `awaiting_tasks` to `STEERABLE`.
8. In `addDependency`, refuse when `isPastDependencyWait`, inside the `editDependencies` callback. Re-adding an existing dependency stays a no-op.
9. In `dropFromQueue`, append to the step detail for each id in `startedWaiters`: `T-002 still waits for it; run \`fac queue after T-002 T-001 --remove\` to let it continue`. The outcome is `done` when there is such a task. In `deleteTask`, refuse a cancelled task that has `startedWaiters`.
10. CLI. `resume`: the flag, its description and an example. `fac status`: the table's STATUS cell becomes `awaiting_tasks (T-001)`, and the `waits for` detail row marks cancelled ids. `fac queue`: after the queue, also when it is empty, print `Started, waiting for other tasks:` and one row per task, `T-002  <title>  [at <stage>; waits for T-001]`. `fac queue after` on a started task says `it has already started, so it waits before "<stage>"` when `willWaitForDependencies`, else today's text.
11. TUI and web. The list row shows `waitMarker`, the header note shows `dependencyWaitLabel`, and the detail pane heading says `Waits for T-001`. When a dependency is cancelled, the pane adds the `fac queue after ... --remove` command. Web `nextCommand` returns `{ kind: 'none', note }` for `awaiting_tasks`.
12. Update the docs. README's "the dependency only shows" is no longer true when a stage waits.

## Test plan
Write the first five first; they must fail before the fix. They go in a new `src/engine/driver-dependency-wait.spec.ts` with `DriverHarness` (real git, store and shell). Its workflow has a neutral persona stage `cook` and a command stage `serve` with `waitForDependencies: true` that appends `$FAC_TASK_ID` to a file. `FakeRunner` always passes.

| Criterion | Test | Setup and action | Expected |
|---|---|---|---|
| 3 | `holds an overridden task until its dependency is done` | B after A; resume B with the override; drive B, A, B | B rests in `awaiting_tasks` with no `serve` run; the file reads A, B |
| 4 | `holds a task for a dependency added after it started` | add A during B's `cook` run | same result |
| 5 | `starts a queued task while another waits` | `maxParallel: 1`, C queued; `driveApp(B)` | `starter.started` contains C |
| 6 | `continues when the last dependency is done` | B waits for A and C; finish A, then C | B starts only after C, with no resume event in its inbox; then `done` |
| 2 | `does not wait when no stage asks for it` | the same workflow without the flag | B finishes while A is open |
| 3 | `waits after the gate` | `cook` has gate `human`; approve B | `awaiting_gate`, then `awaiting_tasks` |
| 5 | `pauses and cancels a waiting task` | send each event to a waiting B | `paused`; `cancelled` |

- Criterion 1: `loader.spec.ts` accepts the flag on persona, group and command stages, and rejects it on `cleanup` with a message naming `waitForDependencies`. `shipped-workflow.spec.ts` finds it on `merge` only.
- `dependency-wait.spec.ts`: a table over status and stage for each function. `start-policy.spec.ts`: waiting tasks come before queued ones and respect the free slots. `file-task-store.spec.ts`: `settle` sees the `dependsOn` on disk.
- `task-queue-service.spec.ts`: a dependency is refused while the wait stage runs and after it, and accepted before it.
- Criterion 7: `everyday-commands.spec.ts` (table, detail, `--json`), `queue-commands.spec.ts` (section with an empty and a non-empty queue), `task-order.spec.ts`, `task-view-header.spec.ts`, `detail-pane-lines.spec.ts`.
- Criteria 8 and 10: `steering-commands.spec.ts` checks the refusal, the override and the flag conflict. `command-spec.spec.ts` already checks help text.
- Criterion 9: `task-canceller.spec.ts` checks that the cancel detail names the waiting task, that the task keeps its dependency, rests and has `needsYou`, and that delete is refused until the dependency is removed. Today's cancel tests pass unchanged.
- Criterion 11: the existing `architecture.spec.ts`, then `pnpm check && pnpm build`.

## Risks
- **New status in state.yaml.** An older fac cannot read a task in `awaiting_tasks` and leaves it out of its lists. Before a downgrade, let waiting tasks finish or pause them.
- **New config key.** The stage schema is strict, so an older `dist/` rejects a factory.yaml with the flag. During this task's own deploy, `fac` commands in this repo fail between the pull and the end of the build. Drivers started before the deploy do not enforce the wait.
- **The refusal of late dependencies is conservative.** It also applies while setup reruns just before the wait stage, and to a stale `running` task at that stage. `fac resume --from <earlier stage>` makes the task accept dependencies again once it is paused, blocked or failed.
- **T-061 and T-062** should reuse `settleDependencyWait` and the stage flag, not add a second rule.

