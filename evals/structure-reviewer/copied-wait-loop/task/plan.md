# T-086 plan: fac rename

## Approach
A rename is a new `rename` inbox event plus a `TaskRenamer` service modelled on `TaskCanceller`. `TaskRenamer` always appends the event, then makes sure `state.yaml` catches up. With no live driver it takes the driver lock and writes the title itself, so a queued task is renamed without being started. With a live driver it waits until the driver has saved the title: `InboxRunChannel.poll()` (every 500 ms during a run) applies renames at once instead of holding them until the run ends. It then edits the open pull request.

The newest `rename` event in the inbox is always the wanted title (`latestTitle`). That one rule settles concurrent renames, a driver that exits mid-rename, and a driver still running an older build that skips the unknown event. Rejected: writing `state.yaml` behind a live driver (its next save loses the title); reusing `send` (starts queued tasks); `TaskQueueService.patchIfQueued` (queued tasks only).

## Contracts

```ts
// src/tasks/task-state.ts -- new member of InboxEventSchema; TaskStateSchema is unchanged
z.strictObject({ type: z.literal('rename'), title: z.string().min(1), at: z.string() })
```

```ts
// src/tasks/task-title.ts (new, pure)
/** Trims; throws FactoryError `A task needs a title, e.g. ${example}` when blank. */
export declare function requireTaskTitle(raw: string, example: string): string;
/** Title of the last rename event, else `title`. */
export declare function latestTitle(title: string, events: readonly InboxEvent[]): string;

// src/tasks/task-brief.ts
/** `# ${title}`, without a newline. */
export declare function briefHeading(title: string): string;
```

```ts
// src/tasks/task-store.ts -- added to TaskStore; FileTaskStore is the only implementer
interface TaskStoreAddition {
  /**
   * Replaces the first line when its bytes equal `from` (the line ends at \n, \r\n or end of file). Every other byte
   * and the modification time stay. No-op when the line differs or the file is missing. Same path guard as writeTaskFile.
   */
  replaceFirstLine(taskId: string, name: string, change: { from: string; to: string }): void;
}

// src/github/pull-request-service.ts -- added to PullRequestService; GhPullRequestService is the only implementer
interface PullRequestServiceAddition {
  /** `gh pr edit <number> --title <title>`; throws FactoryError `gh pr edit <number> failed: <reason>`. */
  setTitle(input: { number: number; title: string; cwd: string }): Promise<void>;
}
```

```ts
// src/engine/engine-contracts.ts
export interface RenameReport {
  taskId: string;
  /** Trimmed. */
  title: string;
  /** Absent when gh finds no PR, or it is closed or merged. */
  pullRequest?: { number: number; outcome: 'renamed' } | { number: number; outcome: 'failed'; reason: string };
}
interface FactoryAppApiAddition {
  /**
   * Any status; never starts a queued task. Resolves once state.yaml holds the title. Throws FactoryError for a blank
   * title, an unknown id, or a live driver that has not applied the title within 60 s. A failed PR edit is reported.
   */
  rename(taskId: string, title: string): Promise<RenameReport>;
}
// ApplyInboxEvent: rename(title), any status -> title and updatedAt set, effect none.

// src/engine/task-renamer.ts (new)
export interface TaskRenamerDeps {
  paths: FactoryPaths;
  store: TaskStore;
  pullRequests: PullRequestService;
  env: RuntimeEnv;
  timers: TimerScheduler;
  driverStarter: DriverStarter;
}
export declare class TaskRenamer {
  constructor(deps: TaskRenamerDeps);
  rename(taskId: string, rawTitle: string): Promise<RenameReport>;
}
```

```text
fac rename <id> <title...>      group Steering, no options
stdout: Renamed T-001: New title
        Renamed PR #23.                                                     (only when edited)
stderr: gh pr edit 23 failed: <reason>. Run the same command again to retry. (then exit 1)
```

Callers of changed contracts: `FactoryApp` and `FakeFactoryApp` implement `rename`. The exhaustive switches in `transitions.ts`, `decision-log.ts` and `chat-model.ts` need a `rename` case. `task-decisions.ts` switches on `DecisionEntry`, so it does not change.

## Files
Production:
- `src/tasks/task-state.ts`: the `rename` event.
- `src/tasks/task-title.ts` (new): `requireTaskTitle`, `latestTitle`.
- `src/tasks/task-brief.ts`: `briefHeading`.
- `src/tasks/task-store.ts`, `src/tasks/file-task-store.ts`: `replaceFirstLine`.
- `src/tasks/decision-log.ts`, `src/views/chat-model.ts`: `rename` yields no entry.
- `src/engine/transitions.ts`: apply `rename`.
- `src/engine/driver-run-channel.ts`: apply renames inside `poll()`.
- `src/engine/task-renamer.ts` (new): the service.
- `src/engine/engine-contracts.ts`: `RenameReport`, `rename`, the transition rule.
- `src/engine/factory-app.ts`: build `TaskRenamer`, delegate `rename`, use `requireTaskTitle` and `briefHeading`.
- `src/github/pull-request-service.ts`, `src/github/gh-pull-request-service.ts`: `setTitle`.
- `src/cli/steering-commands.ts`: the command.
- `README.md` (Queue section), `skill/SKILL.md` ("Steer a running task"), `docs/PLAN.md` (driver and CLI sections).

Test support: `src/testing/fake-factory-app.ts` (`rename` as `vi.fn`), `src/testing/gh-stub.ts` (`failPrEdit?: boolean`, a `pr edit` case).

## Estimate
- Production files: 18 (15 source, 3 docs). Above the limit of about 10.
- Changed lines: about 360. Within the limit of about 400; `task-renamer.ts` is about 120 of them.
- Decision: the human chose at the plan gate to build this as one change, so there is no split. Implement all steps in T-086.

## Steps
1. Add `task-title.ts` and `briefHeading`. Use them in `FactoryApp.newTask` (example `fac new "Add dark mode"`, so its message is unchanged) and `createTask`.
2. Add the `rename` event and the three switch cases.
3. In `InboxRunChannel.poll()`, set `title: latestTitle(task.title, events)` in the same `record.update` that moves `inboxCursor`. Make `accept()` drop `rename`, so it never reaches the agent or the leftovers. Update the class comment.
4. Add `replaceFirstLine` to `FileTaskStore`. Compare and join `Buffer`s, because decoding to a string would change invalid UTF-8 bytes. Give the private `writeAtomically` an optional `mtime?: Date` that it sets on the temp file before the rename. Keeping the mtime stops a heading edit from passing for the agent's own write.
5. Add `setTitle`. Move the spawn and exit-code error handling of `close` into a private method that both use; keep the text of the `close` errors.
6. Add `TaskRenamer.rename`:
   1. `requireTaskTitle`, then `store.load`. Let `previous = latestTitle(task.title, readInbox(id, 0).events)`.
   2. `replaceFirstLine(id, TASK_BRIEF_FILE, { from: briefHeading(previous), to: briefHeading(title) })`. It runs first so that a rerun after a crash still ends correctly.
   3. Append the event when `previous !== title`.
   4. Loop until `state.title === latestTitle(state.title, all events)`. Each pass tries `acquireLock`. With the lock: reload, save the latest title and `updatedAt`, leave every other field including `inboxCursor`, release. Without it: wait 100 ms through `timers`. After 60 s by `env.now()`, throw `The driver of <id> has not applied the new title within 60 s; run the same fac rename again.` (A base fetch can block a driver for 30 s.)
   5. After releasing the lock, start a driver if the inbox holds an unread event other than `rename` and no driver is alive. A `fac approve` sent while this process held the lock would otherwise see a live "driver" and start none.
   6. `pullRequests.find`; call `setTitle` only when the state is `OPEN`, and turn its error into `outcome: 'failed'`.
7. Add `rename` to `FactoryAppApi`, `FactoryApp` and `FakeFactoryApp`.
8. Add `renameCommand(context)` next to `cancelCommand`. Read the title with `invocation.optionalText(1) ?? ''` so that `""` gets the title error. Give two examples: a plain rename, and a rerun that retries a failed PR edit.
9. Update the three docs. State that the branch, worktree and folder keep their names, and that exit 1 with a `gh` error means run it again.

## Test plan
Write first: the `task-renamer.spec.ts` tests for criteria 2, 3, 4 and 10. Use `DriverHarness` with a real repo and store, and `GhStub` as in `task-canceller.spec.ts`.

| AC | File | Test: setup, action, expected |
|---|---|---|
| 1 | `src/cli/steering-commands.spec.ts` | `renames a task given an unquoted title`: run `rename T-001 New title`; output is `Renamed T-001: New title`, no exit code, and `status T-001 --json` has the title |
| 2, 5 | `src/engine/task-renamer.spec.ts` (new) | `renames a %s task and changes nothing else`: `it.each` over all 8 statuses; the state equals the old one except `title` and `updatedAt`; the task folder and worktree still exist |
| 3 | same | `does not start a queued task`: rank, dependency and hold set; all three unchanged, `starter.started` unchanged |
| 4 | same | `shows the title while a command runs`: the stage loops until `state.yaml` contains the new title; it passes with one run, and the rested task keeps the title |
| 4 | same | `shows the title during an agent run and sends no message`: in `during`, start the rename, call `request.channel.control()`, await it; the title is saved while the run has no `endedAt`; `messages` is `[]`, one run |
| 6 | `src/cli/steering-commands.spec.ts` | `status and queue show the new title` |
| 6 | `src/engine/factory-app-list-tasks.spec.ts` | `lists the new title after a rename`: list, rename, list again on the same app |
| 6 | `src/tui/app-reload.spec.tsx` | `an open list and task view show a new title without a key press`: short `pollMs`, `replaceView(changedView('running'))`, `waitFor` the title |
| 6 | `src/web/web-server.spec.ts` | `an open page hears of a rename`: `app.rename('T-004', ...)`; a `tasks` event arrives and `/api/dashboard` has the title |
| 7 | `src/engine/task-renamer.spec.ts` | `gives a later command the new FAC_TASK_TITLE`: rename during an agent stage; the next command stage writes the variable to a file |
| 8, 9 | `src/cli/steering-commands.spec.ts` | `rejects a blank title` (`""`, `"  "`): `FactoryError`, state, brief and inbox unchanged; `trims the title`; `rejects an unknown id` with `No task T-999` |
| 10 | `src/tasks/file-task-store.spec.ts` | `replaceFirstLine`: keeps CRLF, non-UTF-8 bytes and mtime; no-op for a different line, a longer line with the same prefix, and a missing file |
| 10 | `src/engine/task-renamer.spec.ts` | `updates the brief heading`; `leaves an edited heading alone`; `a heading edit does not count as the agent writing brief.md`: a persona with `writes: [brief.md]` that writes nothing still fails |
| 11 | same | `edits the open PR title`; `edits nothing` for no PR, CLOSED and MERGED |
| 11, 12 | `src/github/gh-pull-request-service.spec.ts` | `sets a title`: exact argv; `throws a FactoryError when gh fails to edit` |
| 12 | `src/cli/steering-commands.spec.ts` | `keeps the title, names gh pr edit and exits 1`, then rerun with a working stub: a second `pr edit` call, no exit code |
| 13 | `src/cli/program.spec.ts` | `prints rename help with examples`; the existing per-command help test also covers it. Check README and SKILL.md by reading |
| 14 | review | Read the `src/` diff: no shipped stage or persona name outside specs |
| 15 | commands | `pnpm check` (format, lint, knip, typecheck, tests) and `pnpm build` |

Also cover, each in the spec next to its source file:
- The transition for a rename has effect `none` in every status.
- The decision log and the chat show no entry for a rename.
- Two renames at once end on the last event.
- A lock that stays held times out (`SettableClockEnv`, `ManualTimerScheduler`).
- An approve left unread while the renamer held the lock starts a driver.

## Risks
- **Persistent format**: `rename` is a new line type in `inbox.jsonl`. Older builds skip unknown lines, so a driver started before the upgrade never applies it. The command then times out, and a rerun after that driver exits applies the title.
- **Lost brief edit**: an agent that writes `brief.md` between our read and our file rename loses that write. The window is one synchronous call; agents take no lock we could share.
- **Driver start hits the lock**: a driver that boots during the few milliseconds we hold the lock exits. Step 6.5 covers drivers started for an event. One started by the queue waits for the next queue pass, as with queue commands today.
- **`gh pr view` failure looks like no PR**: `find` returns `undefined` for both, as in `cancel`, so an offline rename exits 0 without editing the PR. Criterion 12 covers only the edit.
- **`gh pr edit` on old gh versions**: not checked against the minimum version users have. A failure is reported with gh's own text.

NEEDS_HUMAN: NO
