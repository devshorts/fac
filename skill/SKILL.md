---
name: factory
description: Drive the fac software factory from a Claude session - list tasks, start new ones, present gates (plan, questions, design, review, merge approval) to the user, relay their answers, and watch runs. Use when the user mentions fac, the factory, a task id like T-001, or asks what the factory needs from them.
---

# factory

`fac` runs a per-repo software factory. Each task has its own branch and worktree, and a
background driver walks it through the stages in `.factory/factory.yaml`. Your job is to be
the user's hands and eyes: show them what the factory needs, carry their decisions back, and
never decide for them.

Run every command from inside the repo. `fac help <command>` prints usage and examples.

## See what is going on

```sh
fac status --json
```

This prints an array of TaskView objects. The fields that matter:

- `task.id`, `task.title`, `task.stage`, `task.status`, `task.branch`, `task.note`
- `task.parent`: the id of the task this one is a part of; absent when it has none
- `children`: the ids of the tasks that are parts of this one; empty when there are none
- `needsYou`: true when the task waits on the user (`awaiting_gate`, `brainstorming`, `blocked`, `failed`, a
  crashed driver shown as `stale`, or `awaiting_tasks` with a cancelled or split dependency)
- `waitsFor`: the ids of the tasks it depends on that are not done; empty when there are none
- `ended`: the ids in `waitsFor` that will never be done, as two lists: `cancelled`, and `split` for those that were split
  into other tasks
- `stageHold`: the task that keeps this one out of its stage, as `taskId` and `reason`: `conflict` while that task fixes
  a rebase conflict, `turn` while it is at the stage or goes first; absent when nothing does
- `gate`: the gate of the current stage (`auto`, `human`, `if-needed`)
- `driverAlive`: a driver process is working on it now
- `artifactUrl`: the published design canvas of the task, once recorded
- `boardsUnpublished`: the current gate has design boards that are not on claude.ai; `task.note` gives the reason when publishing failed

A task in `awaiting_tasks` has started and waits before its next stage until the tasks in `waitsFor` are done. It goes
on by itself, so it needs the user only when a list in `ended` is not empty: ask whether to drop that dependency with
`fac queue after <id> <dep> --remove`, to wait for the tasks it was split into (its `children`) instead, or to cancel
the task.

A task with `stageHold` waits before a stage with `waitForConflicts`, such as merge. It goes on by itself when the other
task has passed the stage or stopped, or after the stage's time limit (60 minutes by default), so do not resume it.

A failing base branch is not in the JSON. Run `fac status` without `--json` to see the warning, and tell the
user when it shows.

Lead with the tasks where `needsYou` is true. Summarize each in one line: id, title, stage,
status and the note.

`fac workflow` lists the stages; `fac personas` lists who runs them. `fac graph` shows which stages each
task size runs and where stages loop back; `fac graph --task <id>` shows the path one task took;
`fac graph --files` shows which stage reads and writes each task file. `fac graph --deps` shows which
open tasks wait for which.

## Show the dashboard

Run `fac web` to open a live, read-only dashboard in the browser. When one is already running,
`.factory/web.json` holds its URL; share that link instead of starting another.

## Set up fac in a repo

A request to "set up fac here", "onboard fac", "configure fac for this repo" or similar means
onboarding: an agent reads the repo and drafts context, persona notes and factory.yaml values for
the user to approve.

```sh
fac init --onboard   # the repo has no .factory/factory.yaml yet
fac onboard          # fac is already set up here
```

Both print the onboarding task id. Follow it as Watch runs describes. When it waits at its gate,
run `fac questions <id>` without `--json` and show the user its proposed values, failed checks and
the diff of each draft; `--json` leaves the diffs out. Then present the questions as Present a gate
describes. Approving copies the drafts into `.factory/`; after that, suggest the user commit
`.factory/`.

## Start a task

```sh
fac new "<what and why>"                   # the text is the brief; its first line becomes the title
fac new --brief-file <path>
fac new "<what and why>" --size small|medium|large
fac --linear <ticket>                      # title and brief from a Linear ticket, e.g. ENG-123; needs LINEAR_API_KEY
```

Write the brief from what the user told you: the problem, the desired behaviour, and any
constraints they named. Do not invent requirements. The task joins the queue at the bottom and
starts when a slot is free (`maxParallel` in `.factory/factory.yaml` caps how many tasks are at work at
once). Add `--after <id>` (repeatable) when it must wait for another task to be done, or `--hold`
to keep it from starting until it is released. Add `--brainstorm` when the user wants to settle the approach with the
agent before more work happens. Add `--parent <id>` when it is one part of an existing
task: its agents then see the parent and the other parts. It does not wait for the parent; order the
parts with `--after`.

## Order the queue

Unstarted tasks form a queue. fac starts the highest one that is not held and whose dependencies
are done whenever a slot frees. A part of a split task that waits for one other part starts once that part's
pull request is open, on top of its branch.

```sh
fac queue                                  # the queue in order with "waits for" and "held" markers, then started tasks that wait
fac queue move <id> --top                  # or --up, --down, --bottom, --before <id>, --after <id>
fac queue after <id> <dep>                 # <id> starts only once <dep> is done
fac queue after <id> <dep> --remove        # <id> no longer waits for <dep>
fac queue hold <id> --reason "<why>" --source skill
fac queue release <id>
```

When the user wants to change what an unstarted task will build, send their words with
`fac say <id> "<message>"`; do not edit `brief.md` yourself. An agent updates the brief and the task keeps its
place in the queue. Follow with `fac logs <id> -f`, then show the user the reply: it may ask a question, and
another `fac say` answers it. In `fac status <id> --json`, `briefChat.status` is `waiting`, `updating`, `idle`
or `failed` (with `briefChat.error`).

Use `fac queue after` instead of a pause when a task must wait for another one. It works on every open
task. A task that has already started goes on up to its next stage with `waitForDependencies` and waits there; the
command prints which stage that is, or that the task keeps going when no stage waits.

`fac resume <id>` refuses a task whose dependencies are not done. Like a gate answer, it never starts a task out of turn:
without a free `maxParallel` slot the task waits and goes on by itself. Run `fac force-run <id>` only when the user asks
to start a task now, ahead of the queue; add `--ignore-dependencies` only when the user also asks to start a queued task
before its dependencies are done. It still waits before a stage with `waitForDependencies`.

Pass `--source skill` whenever you hold or pause a task, so the queue and the note show that a
Claude session did it, and give the reason.

## Publish design boards

In the shipped workflow fac publishes the boards itself before the task waits, on a private canvas
of the task. So publish the boards only when that failed: `fac questions <id> --json` has
`artifact.boards` and no `artifact.published`, and `task.note` gives the reason. When `task.note`
gives no reason, fac did not try, because this repo may keep its boards local: ask the user before
you publish. The boards are `.factory/tasks/<id>/design/<name>.dc.html`, one per name in
`artifact.boards`, and `.factory/tasks/<id>/design/canvas.json` gives each board's title and
position.

1. Read `.factory/design-canvas.json` (`{"slug": "...", "url": "..."}`). When it is absent,
   create one design-canvas artifact for the repo from the task's boards, laid out by
   `design/canvas.json`, and write its slug and URL to `.factory/design-canvas.json`.
   Otherwise add the task's boards to that canvas, so every task of the repo shares one
   canvas.
2. Record the link:

   ```sh
   fac artifact <id> --url <url>
   ```

   This stores the link on the task (the TUI Overview and `fac status` show it) and sets
   `artifact.published` in gate.json.

3. Present the gate (next section) with the canvas link first. For a visual option that has no
   `preview` of its own and whose description ends with `(board: <name>)`, use the AskUserQuestion
   `preview` of that option when it helps the user compare.

If you cannot publish, say so and present the gate anyway. `fac questions <id>` prints a link to each local board.

## Present a gate

When a task is `awaiting_gate`, read `task.note` from `fac status <id> --json` and show it to the user first; it says what approving does. Then ask fac for its structured questions:

```sh
fac questions <id> --json
```

It prints a GateQuestions object: `stage`, `summary`, `questions`, each with `id`,
`header`, `question`, `multiSelect` and `options` (`label`, `description`, sometimes `preview`; the
recommended option comes first), and an optional `artifact`. When `artifact.boards` is not empty and
`artifact.published` is absent, follow Publish design boards above first. Then follow the
first case that fits, whether or not the command failed.

**It has questions.** Call AskUserQuestion with them verbatim: one entry per question, with
its `header`, `question`, `multiSelect`, and `options` (`label` and `description`) in file
order. Do not reword, reorder, add or drop options; AskUserQuestion adds "Other" itself.
When an option has a `preview`, pass it unchanged as that option's AskUserQuestion `preview`; it is
an https URL or a short monospace text block.
Send the user's picks back with:

```sh
fac answer <id> --json '{"answers":{"<question id>":"<chosen label>"},"notes":"<anything else they said>"}' --source skill
```

Key `answers` by question `id`. The value is the chosen label, a list of labels for a
`multiSelect` question, or the user's own words when they chose "Other". Leave out questions
the user skipped; put any other remarks in `notes`. For long or awkward JSON, write it to a
file and pass `--file <path>`.

After an answer the stage re-runs once, and a passing run goes past the gate. Use `fac reply` when the
user wants to see the revision first.

**`task.note` proposes tasks** (`Proposes 3 tasks: ...`). Show the `## Proposed split` section of `plan.md`
and, from `split.json` in the task folder, each title with what it waits for. Then ask: "Create these tasks,
build it whole, or change it?" Relay the answer with exactly one of:

```sh
fac split <id> --source skill              # create the proposed tasks; this one ends as split
fac approve <id> --source skill            # build it whole; creates no tasks
fac reply <id> "<answer>" --source skill   # change the split or the plan; the stage re-runs
```

**It has no questions.** Show the `summary` and the stage's key file (table below), then ask:
"Approve, or tell me what to change?"

**It exits 1** (no usable gate.json, or a command stage). Read the files the message names in
the task folder, `.factory/tasks/<id>/`:

| stage            | read                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------- |
| plan, synthesize | `plan.md`, then `questions.md` if present                                                                                 |
| design           | `design.md`: show the published canvas link first (the boards are in `design/` when there is none), then the Open choices |
| ci               | `ci.md` and the pull request (`gh pr view <task.branch>`); this is the merge gate, and approving merges the PR            |
| review           | `review.md`                                                                                                               |
| any              | `brief.md` for the original request, `task.note` for why it stopped                                                       |

Show the user the parts they must decide on: open questions word for word, the plan's
approach and contracts in short form, the design choices, or the review findings. Quote
the file; do not paraphrase a question into a different question. Then ask what they want.

In the last two cases, relay their answer with exactly one of:

```sh
fac approve <id> --source skill            # the user accepts as is
fac reply <id> "<answer>" --source skill   # the user wants changes or answered questions; the stage re-runs
```

Always pass `--source skill` to approve, split, reply and answer, so the decisions log shows that the choice
came through a Claude session. `fac decisions <id>` lists what was decided for a task and who sent
it; `fac decisions` lists every task's decisions, newest first.

Pass the user's words through. When they answer several questions from `questions.md`, keep
its question numbers so the persona can match them.

**Never approve on the user's behalf, and never answer a question for the user.** Pick an option only after the
user picks it, and approve or split only after the user says so in this conversation, for that task
and that gate. "Looks fine" about a different task, an earlier gate, or a general "keep
going" is not approval. When unsure, ask.

## Steer a running task

```sh
fac say <id> "<message>"   # talk to the agent; the task state does not change (before the start: updates the brief)
fac pause <id> --source skill --reason "<why>"   # stop after the current turn; the stage re-runs on resume
fac stop <id>              # kill the run now; the task pauses
fac resume <id>            # continue a paused, blocked, failed or stale task, or release a held one, in its turn
fac force-run <id>         # start a task now, ignoring maxParallel and the queue; only when the user asks
fac force-run <id> --ignore-dependencies   # also before its dependencies are done; only when the user asks
fac resume <id> --from <stage>   # send a paused, blocked or failed task back to this or an earlier stage
fac rename <id> <new title>   # change the title in any status, also while the agent works; never starts a queued task
fac cancel <id> --source skill --reason "<why>"   # end a task for good: removes worktree, branch, PR and remote branch
fac done <id> --source skill --reason "<why>"   # end a task that needs no change as done: removes worktree and branch
fac delete <id>            # remove the folder of a cancelled, done or split task; its worktree must be gone
```

Cancel discards the task's uncommitted and unmerged work, so run it only when the user asks to cancel that task.
Rerun `fac cancel` when a step failed (it exits 1 and names the step); it repeats only what did not finish.
Its `queue` line names each started task that still waits for the cancelled one and the `fac queue after ... --remove`
command that releases it; tell the user, and run it only when they agree. `fac delete` refuses the
cancelled task until then.

Run `fac done` only when the user asks to end that task. Pause or stop a running task first. It refuses a task with an
open PR, commits or uncommitted changes, and says what to do. A note that starts with "no change needed" means the task
ended this way, through `fac done` or because an agent found nothing to change; tell the user the reason.

Rename also changes the title of the open PR and the `brief.md` heading that still holds the old title. The branch,
worktree and task folder keep their names. When `fac rename` exits 1 with a `gh` error, run the same command again.

For `blocked` or `failed` tasks, read `task.note`, the last log (below) and the stage's
files, explain the cause, and let the user choose: resume, resume from an earlier stage, reply with guidance, or
stop. When the failure needs an earlier stage to run again (a pr rebase conflict needs build), offer
`fac resume <id> --from <stage>`.

When the note says that the base branch fails on its own, resuming at once only blocks the task again. The base
branch needs a repair first, then `fac resume <id>` for each task it blocked.

## Brainstorm with a task's agent

```sh
fac brainstorm <id>         # hold the task; a running one finishes its current turn first
fac say <id> "<message>"    # talk with the stage's agent; the task stays held
fac logs <id> -f            # read the answer
fac brainstorm <id> --off   # end it; the task goes on
```

A task with the status `brainstorming` is held for the user. Go by `task.status`: `task.note` may still be the note of
the gate it was held at. Pass the user's words to the agent as they are, and show them the answer. When the agent has
changed a file, show what changed. Approve and reply are refused until the brainstorm ends.

**End the brainstorm only when the user says they are done.** An answer that looks final is not a reason to end it.

## Watch runs

```sh
fac logs <id>        # latest run, formatted
fac logs <id> -f     # follow until the task rests (gate, brainstorming, waiting for other tasks, paused, blocked, failed, done, cancelled) or its brief update ends
```

`fac logs <id> -f` can run for a long time. Start it in the background or under the Monitor
tool and wait for it to exit instead of polling in a loop; when it exits, run
`fac status <id> --json` and report the new state. Do not block the conversation on a stage
that may take many minutes.

## Hand the session to the user

`fac open <id>` resumes the agent's session interactively in the worktree. It is for the
user's terminal, not for you; suggest it when they want to talk to the agent directly. The
task must be paused or stopped first.

## When something fails

`fac` prints errors as one line on stderr and exits 1. The message says what to do (for
example "run `fac init`" or "pause or stop first"). Show it to the user; do not retry with
different flags to work around it.
