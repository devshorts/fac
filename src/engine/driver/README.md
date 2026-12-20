# driver

There is one task driver. It runs as a detached process per running task, holds that task's lock, and is the only
writer of the task's state while it lives. Its loop reads the inbox, refreshes the branch, runs the current stage,
applies the result through the transitions, and repeats until the task rests at a gate, blocks, pauses or ends.

## One stage run

The stage executor runs a single stage and reports its result; it never changes the task's status itself. A stage
that waits for its turn takes a turn lock first, so only one task at a time runs it.

- A command stage runs a shell command in the worktree with the `FAC_*` environment. A failing command may report a
  rebase conflict or a `BLOCKED:` line.
- A persona stage runs one or more agent personas. Each persona run goes from prompt to verdict and may resume a warm
  session from an earlier run. When a stage has several personas, they run as a group, possibly in parallel, and
  the stage passes only when every persona passes.
- A hook stage runs the steps that the touched scopes name: a command per scope or a persona shared by several.

While an agent runs, a run channel carries the person's messages from the inbox into the run, and a fan shares one
channel among parallel runs so each gets every message.

## After a run

The `checks` folder holds the checks around a stage run. Before a stage runs, the path-rule check holds the stage
when the diff touches paths a person has not approved, and the scope lookup picks the scopes the change touches.
After a run, the driver confirms that a "no changes" claim holds and applies the size cap to the planned size.

The `branches` folder keeps the task's branch current. An untouched branch moves to the newest base. A stacked branch
follows the task below it, and moves to the base when that task is done. A command log that reports a rebase conflict
is parsed here too.

The `limits` folder measures each run's cost and time, stops a run or task that reaches a limit, and records when a
runner's usage window resets so that every driver waits for it.
