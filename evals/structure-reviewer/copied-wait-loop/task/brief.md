# fac rename: change a task's title

## Problem
`fac new` sets a task's title and no command changes it. When the scope shifts or the title was wrong, `fac status`, `fac queue`, the TUI, the web dashboard and the pull request keep showing the wrong title. The only fix is to cancel the task and file it again, which loses its id, its place in the queue and its dependencies.

## Scope
In:
- A new command, `fac rename <id> <title...>`, that works on a task in any status, also while a driver runs it.
- The stored title, and through it every view that reads it and `FAC_TASK_TITLE` for commands that start later.
- The first line of `brief.md`, when it is still exactly `# <old title>`.
- The title of the task's open pull request.
- README, `skill/SKILL.md` and the command's own help.

Out:
- Renaming the branch, worktree or task folder.
- A TUI key or web control for renaming.
- Adding or removing dependencies (T-087) and finishing in dependency order (T-088).
- Text already written: run logs, commits, other task files, and follow-up tasks already named after the old title.

## Acceptance criteria
1. `fac rename T-001 New title` (quotes optional) exits 0 and prints a line with the id and the new title; `fac status T-001 --json` then shows `task.title` as `New title`.
2. Criterion 1 holds for a task in each status: ready (queued), running, awaiting_gate, paused, blocked, failed, done and cancelled. The status and stage are the same before and after.
3. Renaming a queued task does not start it. Its `queueRank`, `dependsOn` and `hold` are unchanged.
4. Renaming a task while its agent or command runs does not stop or restart the run and sends the agent no message. `fac status` shows the new title before that run ends, and still shows it after the driver's later saves.
5. After a rename, `id`, `branch`, `worktree` and the task folder path are unchanged.
6. `fac status`, `fac queue`, the TUI task list and task view, and the web dashboard show the new title; an open TUI or web page does so without a restart.
7. A command stage that starts after the rename gets the new title in `FAC_TASK_TITLE`.
8. An empty or whitespace-only title exits 1 with a one-line error and changes nothing. Surrounding whitespace is trimmed, as in `fac new`.
9. An unknown id exits 1 with the `No task <id>` error.
10. When the first line of `brief.md` is `# <old title>`, it becomes `# <new title>` and every other byte stays the same. When the first line differs or the file is missing, `brief.md` is not touched.
11. When the task's branch has an open pull request, its title becomes the new title. With no pull request, or a closed or merged one, nothing is edited and the command exits 0.
12. When the pull request edit fails, the task keeps its new title, the output names the failed `gh` command, and the exit code is 1. Running the same `fac rename` again retries the edit.
13. `fac help rename` shows a description and examples; README and `skill/SKILL.md` mention the command.
14. No code under `src/` added by this task names a stage or persona of the shipped workflow.
15. `pnpm check` and `pnpm build` pass.

## Relevant code
- `src/engine/factory-app.ts`: the facade. `newTask` holds the title rule to share; `createTask` writes the `# <title>` heading; `send` appends to the inbox and starts a driver, which would start a queued task.
- `src/engine/engine-contracts.ts`: `FactoryAppApi`, where the new method is declared.
- `src/engine/driver-task-record.ts`: the driver's in-memory copy of the task. Each save writes the whole state, so a title written to `state.yaml` behind a live driver is lost.
- `src/engine/driver-run-channel.ts`: reads inbox events during a run, but holds most of them until the run ends; criterion 4 needs the title applied sooner.
- `src/tasks/task-state.ts`, `src/engine/transitions.ts`: the inbox event types and how each one changes the task.
- `src/tasks/decision-log.ts`, `src/views/chat-model.ts`, `src/views/task-decisions.ts`: switch on the inbox event type, so a new type affects them.
- `src/engine/task-queue-service.ts`: how queued tasks are changed today, under the driver lock and without starting a driver.
- `src/engine/task-canceller.ts`: existing pattern for a command that changes state, then the pull request, and reports a failed step.
- `src/engine/driver-stage-executor.ts`: checks a persona's required files by modification time, so a heading edit during a run that must write `brief.md` could pass for the agent's own write.
- `src/engine/command-env.ts`: sets `FAC_TASK_TITLE` from the task.
- `src/github/pull-request-service.ts`, `src/github/gh-pull-request-service.ts`: can find and close a pull request, but not edit one.
- `src/cli/steering-commands.ts`: where `say`, `pause` and `cancel` are defined; the new command fits here.
- `src/testing/fake-factory-app.ts`: implements `FactoryAppApi` for tests.

## Assumptions
- Size: medium. This is an additive CLI command with no new screen and no breaking contract. It may touch 10 to 13 production files, near the large limit, but most are a few lines each and the total should stay under 400 lines, so the smaller size was picked.
- The branch and worktree keep the old title in their names, because renaming them can break a running agent or an open pull request (default from the request).
- An open pull request's title is replaced even if someone edited it by hand on GitHub. Its body is not changed.
- If a rename lands while a command is creating the pull request, that pull request may get the old title. Running `fac rename` again with the same title fixes it, so renaming to the current title is allowed.
- A command or agent that is already running keeps the old title in its environment or prompt; only later ones get the new title.
- "Same rules as `fac new`" means trim and reject empty. No length limit or uniqueness check is added.
- Done and cancelled tasks can be renamed, because the request says "any state".
- A rename is not listed in `fac decisions` or the chat, and the command has no `--source` option.
- Onboarding tasks can be renamed like any other task.

## Original request
# fac rename: change a task's title

User request (2026-12-15), verbatim: "lets add task rename and dependencies so tasks need to finish in DAG order as well"

This is one of three tasks for that request: 1. rename a task, 2. edit a task's dependencies, 3. finish tasks in dependency order.

## Problem
A task's title is set by `fac new` and cannot change. When the scope changes or the title was wrong, the only way is to cancel the task and file it again, which loses its id, place in the queue and dependencies.

## Wanted
- `fac rename <id> <title>` changes the title of a task in any state, also while its agent works.
- Every place that shows the title shows the new one: `fac status`, `fac queue`, the TUI, the web dashboard, and FAC_TASK_TITLE for later commands.
- The id, the folder, the queue place and the dependencies stay.
- An empty title is rejected, with the same rules as `fac new`.

## Rule from the user: generic primitives
fac is generic: other repos define their own stages and personas, in their own order. Production code under src/ names no stage or persona of the shipped workflow.

## Not specified by the user
- The branch and worktree names contain the old title. Default: they stay, because renaming them can break a running agent and an open pull request.
- An open pull request. Default: its title changes too.
- The `# <title>` heading that fac writes at the top of brief.md. Default: it changes when it still holds the old title, and nothing else in the brief does.
- A key for it in the TUI. Default: CLI only in this task.

## Where to look
src/engine/factory-app.ts, src/engine/engine-contracts.ts, src/tasks/task-state.ts, src/cli, src/github/gh-pull-request-service.ts, skill/SKILL.md, README.

pnpm check and pnpm build must pass.
