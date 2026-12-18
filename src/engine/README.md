# engine

The engine runs tasks. A task is a piece of work with its own git branch and worktree that moves through the stages
of a workflow: an agent persona plans or builds, a command checks or pushes, a person approves at a gate. The engine
decides which stage runs next, runs it, and records what happened in the task's state.

## How the parts fit

Every caller (the CLI, the TUI and the web server) talks to one facade, the factory app. The app never changes a
running task directly. It creates tasks, reads them for display, and writes requests such as answer, pause or cancel
to the task's inbox. A separate driver process per running task reads that inbox and is the only writer of the task's
state.

The driver loops until the task rests: it picks the current stage, runs it, and turns the outcome into a stage result.
The transitions take the current state and either a stage result or an inbox event and return the next state. They are
pure functions with no I/O, so every rule about where a task goes next lives in one place and is tested without git or
processes. The workflow layer answers questions about the configured stages: which stage comes after which, which ones
a task of a given size skips, and where a resumed task picks up.

Prompts build the text an agent receives for a stage, and signals read the agent's final message back: verdicts,
sizes, `BLOCKED:` and `NO_CHANGES:` lines. Between them sit the contracts in `engine-contracts.ts`, which name the
shapes every layer shares.

## Layout

Folders go from general to specific.

- `app` holds the factory app and the work it does on behalf of a person outside a driver: chatting with a persona,
  updating a brief, publishing boards and linking stacked pull requests.
- `tasks` covers a task's life outside its stages: creating, renaming and cancelling it. Inside it, `queue` decides
  when a queued task may start (rank, holds, dependencies on other tasks, parts of a split), `split` replaces a task
  with the smaller tasks a stage proposed, and `view` builds the read-only task views the CLI, TUI and web show.
- `driver` runs one task. Its sub-folders are the parts of a stage run; see its own README.
- `transitions` holds the state machine. Inside it, `repair` decides how a task recovers from a failure or a rebase
  conflict.
- `workflow`, `prompts` and `signals` are the leaf layers described above.

## Failures, conflicts and repair

When a stage fails, the transitions send the task back to the stage's `onFail` target with the failure as feedback,
counting each loop against the stage's cap and the workflow's cycle limit. Over a cap, the task blocks and waits for
a person.

A rebase conflict is a special failure. The pr or merge script prints a `rebase conflict:` line and the conflicting
files; the driver reads that from the command log and reports a conflict result. The transitions send the task back to
the builder with the report and start a conflict fix: the persona stages between the builder and the stage that
conflicted are skipped, so the fixed branch goes straight back through the command stages to the push or merge. A
conflict counts only against the stage's conflict cap, since it comes from other merges and not from the task's own
work. When the conflict persists past that cap, the task blocks.

A stage can also be configured to fix on low effort: the repair run uses the persona's cheaper settings. Conflicts
always may; an ordinary failure gets at most one low-effort fix per stage per task.

## Limits

The driver checks each agent run and each task against the workflow's cost and time limits. Reaching one blocks the
task with a note saying which limit it hit. When a runner reports that its usage is exhausted, drivers wait for the
usage window to reset instead of failing.
