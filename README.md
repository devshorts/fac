# fac

A per-repo software factory. You describe a change; agent personas take it through intake,
planning, plan review, design, build, review, pull request, CI, merge and
deploy. The factory stops and asks you only when it needs a decision.

## A Little Local Software (Fac)tory

You already have a process for shipping code. Someone writes the ticket, someone plans it, someone
builds it, someone reviews it, CI goes green and it merges. With agents you can play every one of
those roles yourself, one chat window at a time. That works for a while, and then it's 11pm and
you're pasting a plan into a review prompt, wondering when you became the glue.

fac automates that persona pipeline. Each stage is a persona with its own prompt, model and gate.
An intake agent sizes the work, a planner writes the plan, a critic pokes holes in it, a builder
writes the code with red/green tests, reviewers check structure and correctness, and a CI shepherd
watches the pull request until it merges. You get pulled in only when a decision is actually yours.

![The fac web dashboard: tasks, their stages, status and the agent on each](docs/images/web-dashboard.png)

**Run a bunch at once.** Every task gets its own branch and worktree, so several agents work side
by side without touching your checkout. The queue starts the next task whenever a slot frees up.

**Make it yours.** The whole pipeline is one YAML file in your repo. Add a stage, drop one, swap a
model, point a stage at a shell script, or decide which gates need a human. Small tasks skip
planning and design while large ones get the full treatment, and you pick where that line sits.

**See where the time and money went.** Each task shows its time per stage, every run and
send-back, and what it cost so far.

![A task's overview in the TUI: stage times, changes and cost](docs/images/tui-overview.png)

**Review it like any other PR.** The Files tab shows the task's diff as a tree, and it follows the
agent as it works.

![The Files tab: a tree of changed files beside the diff](docs/images/tui-files.png)

**Everything is files.** Task state, plans, reviews and logs live in `.factory/tasks/<id>/`. Grep
them, diff them, commit them.

### Fair warning

fac is beta, and it runs on your machine. It uses your git, your `gh` login and your Claude
account, so the tokens it spends are yours (the cost per task on the overview keeps that honest).
Expect rough edges and the occasional task that needs a nudge. If a factory that ships small
changes while you're in meetings sounds like a good trade, read on.

## Install

Requires Node 24+, pnpm, git, and the `claude` CLI (the `agy` CLI too for personas with
`runner: agy`, and Ollama 0.14 or later for personas with `runner: ollama`). `gh` is used by the pr, ci and merge stages.

```sh
pnpm install
pnpm build
pnpm link --global      # or: npm link
```

To drive fac from Claude Code, install the skill:

```sh
ln -s "$PWD/skill" ~/.claude/skills/factory
```

## Quick start

```sh
cd ~/src/my-repo
fac init --onboard                         # writes .factory/, then tunes it to this repo
git add .factory && git commit -m "Add fac"
fac new "Add CSV export to reports. Users want a CSV button on the reports page."
fac                                        # watch and steer; queued tasks start when a slot is free
```

Answer or approve the onboarding gate (`fac questions <id>`, then `fac answer <id>` or `fac approve <id>`), then
commit `.factory/`.

When a task waits on you with questions, press `right` in the dashboard, pick an
option for each with `enter`, then press `a` and `y` to send the answers. The stage revises once with them, then the
task goes past the gate. To see the revision first, reply instead. To read the task's files first, press
`enter` in the list to open it. The task opens on its Input tab, which holds the same questions: press `down`, then
pick and send as in the dashboard. On the tab bar, `a` approves (confirmed with `y`) and `r` replies. From a shell, run
`fac answer <id>`, `fac approve <id>` or `fac reply <id> "..."`.

When the plan proposes separate tasks, `fac split <id>` (or `S`, confirmed with `y`) creates them in the task's
place in the queue, each linked to it and to the tasks it waits for; the task itself ends as `split`. `fac approve`
builds it whole instead. The shipped planner proposes tasks only when the brief or a reply asks for them.

To settle an approach with the agent before more work happens, create the task with `fac new "..." --brainstorm`, or run
`fac brainstorm <id>` on any open task. The task holds at its stage and uses no slot. Talk with `fac say <id> "..."`: the
agent answers and changes the stage's files when you ask. `fac brainstorm <id> --off` ends it: if you talked, the stage
runs once more to take in what you agreed, and then the task goes on, through the stage's gate if it has one.
In the dashboard, `H` turns the mode on or off for the selected task, and `ctrl+b` in the new-task form creates the
task with it.

`fac decisions <id>` lists what was decided for a task: answers with the options picked, replies,
approvals, splits, pauses, stops, cancels, resumes and tasks ended as done, each with who sent it. Without an id it lists
every task's decisions, newest first. A Claude session passes `--source skill` to `fac approve`, `fac split`, `fac reply`,
`fac answer` and `fac done`; from your terminal they record `cli`, and the dashboard records `tui`.

The line under the terminal dashboard's panes names the repo fac runs on, so several fac sessions are told apart.
`fac web` opens a live, read-only dashboard of every task in the browser. The terminal dashboard starts the same server
in its own process, unless one is already running for the repo, and stops it on exit; `tui: { web: false }` in
`.factory/factory.yaml` turns this off. The line below the repo line links to the running dashboard's URL, or names
`fac web` when none runs. In a task's stage times, hover or focus a
segment to read what that run did and why it ran, or a dotted time to read why the stage was skipped.

`fac help` lists every command; `fac help <command>` shows its options and examples.

## How it works

Each task gets a branch and a git worktree under `.factory/worktrees/<id>`, so tasks run in
parallel without touching your checkout. A background driver runs the workflow stages in
order. Before each stage, a task whose branch has no commits and whose worktree is clean moves to
the newest base branch on origin, so a task that waited starts from current code. A part of a split task can
build on the branch of the part before it instead (see [Queue](#queue)). A stage is an
agent persona (claude, agy or a local Ollama model), a shell command, or cleanup. After a stage passes, its gate decides
whether to continue or wait for you. Failed reviews and checks loop back to an earlier stage a
bounded number of times before the task blocks: each stage has its own limit, and `maxCycles` (default 2)
limits the total for the task. Rebase conflicts count only against their stage's `conflictLoops`, never `maxCycles`. Each task has a size, small, medium or large, that intake picks or
`fac new --size` sets. A task created with `--size` skips intake, so its brief goes to the next stage
as you wrote it. Small tasks skip planning and design, and medium tasks skip the plan critique and
design. One review stage checks the branch: the structure-reviewer persona (medium and large tasks)
looks for duplication, leaking abstractions and poor organization while the reviewer persona (every
task) checks correctness and tests. When either fails, the task goes back to build with the findings
of both, at most once (onFail build, maxLoops 1) before the task blocks.

A task that turns out to need no change ends early. An agent ends it with a line `NO_CHANGES: YES <reason>` in its final
message, in any repo and at any persona stage; you end it with `fac done <id> --reason "<why>"` while it waits at
a gate, is paused, or has blocked or failed. fac then skips the remaining stages, gates included, does not wait for
dependencies, pushes nothing, removes the worktree and the branch, and marks the task done with a note that says who
ended it, at which stage and why. A task with an open pull request, commits or uncommitted changes is refused: merge the
work, or run `fac cancel <id>`.

Everything is files. Task state, the inbox of your messages, run logs and the documents the
personas write (`plan.md`, `questions.md`, `design.md`, `structure.md`, `review.md`) live in
`.factory/tasks/<id>/`. The dashboard, the CLI and the skill only append to the inbox and start
a driver; the driver alone changes task state, except for a task's dependencies, which fac writes
itself under one lock for all tasks.

## Configure

`fac init` writes three things you own and commit:

- `.factory/factory.yaml`: the workflow. Stages, gates (`auto`, `human`, `if-needed`) and gate
  notes (`gateNote`), loops (`onFail`, `maxLoops`, and
  `maxCycles` for the whole task), the model of fix runs (`fixWith`; see
  [Low-effort fix runs](#low-effort-fix-runs)), moves to a stronger model after failures (`escalate`; see
  [Escalation](#escalation)), stage sizes (`sizes` lists the task sizes a stage
  runs for, `skipUnless` skips a stage when an earlier stage reported `<SIGNAL>: NO`, and
  `skipWhen: sizeSet` skips a stage when `fac new --size` set the size), the cap on the planned size
  (`sizeCap`; see [Size cap](#size-cap)), the cost and time of a run and a task (`limits`; see
  [Spend and time limits](#spend-and-time-limits)), the files whose changes need your approval (`pathRules`; see
  [Path rules](#path-rules)), which tasks merge without you by risk tier (`riskPolicy` and `gateByRisk`; see
  [Risk tiers](#risk-tiers)), where a task created with `--brainstorm` holds (`brainstormStop: true` on one
  persona stage), the base
  branch, a `setup` command for new worktrees (it runs again when a task moves to a newer base, so it
  must be safe to repeat), and `vars` (exported as `FAC_VAR_<NAME>`). Set `vars.deploy` before the
  deploy stage can pass, or remove the stage. Set `vars.check` to your check command, such as
  `pnpm check && pnpm build`: the builder runs it once before its final commit. The reviewer does not
  run it, so have CI run the same checks on the pull request. The merge stage runs `setup`, `vars.mergeCheck` (a quick check, optional) and `vars.check`
  again on the branch merged with the current base branch, unless the base has not moved and CI passed. Leave
  both vars empty and nothing checks that combination; set `vars.skipMergeChecks: 'true'` to check it only for
  conflicts and leave the rest to CI. Set `vars.updateBranch` to `merge` or `rebase` to have GitHub update the pull
  request branch with the moved base (`gh pr update-branch`) and merge once CI passes on the new head; conflicts, the
  checks of scopes and a pull request without CI are still checked locally. `exclusive: true` on a command stage lets one task
  at a time run it. A stage that waits for its `exclusive` turn counts as running, so brainstorm mode takes effect
  after it; `fac pause` stops it sooner. Claude
  agents start without your skills, MCP servers and subagents, which saves tokens on every run; set
  `claudeExtensions: true` to load them. The file's header comment documents every field.
- `.factory/personas/<name>.yaml`: who runs each persona stage. Runner, model, low-effort settings, permissions
  (`none`, `task-files` or `full`), the files it reads and must write, and its prompt. `none` gives the agent no tools, so
  it sees only its prompt; it needs runner `claude` or `ollama`. Put
  repo-specific notes for one persona in `<name>.local.md` next to it.
- `.factory/context/*.md`: facts every persona gets on every run: architecture, conventions,
  commands, product voice. Keep them short.

For Claude personas with `full` permissions, fac blocks direct `sleep` commands in Bash. Claude runs checks in the foreground or does independent work while a background check runs. When Claude replies `WAITING_FOR_COMMANDS`, fac waits up to 30 minutes for the background commands to finish. The stage still needs a final answer.

Completion notifications appear in `fac logs` and task chat. `fac logs -f` watches the selected task's state, inbox and active run logs. It also checks once a second in case the filesystem misses an event.

`fac workflow` and `fac personas` show what fac loaded. `fac graph` draws the workflow as a tree with one
branch per task size; `fac graph --svg` writes it to `.factory/workflow.svg`. `fac graph --files` shows which
stage reads and writes each task file, and `fac graph --files --check` exits 1 when a stage reads a file no stage
writes or a stage writes a file no stage reads. `fac graph --deps` draws the open tasks instead; see
[Queue](#queue).

### Low-effort fix runs

A fix run is a stage that runs again because the task was sent back to it: a later stage failed and names it in
`onFail`, or a rebase hit a conflict. Give its persona a `lowEffort` block, and its fix runs use a cheaper model with
the same prompt, tools and permissions. Without the block, a fix run uses the same model as the first run.

```yaml
# .factory/personas/builder.yaml
model: opus
lowEffort:
  model: sonnet # absent: the persona's model
  effort: low # absent: no --effort flag
```

```yaml
# .factory/factory.yaml, on the stage that runs again
- name: build
  persona: builder
  fixWith: { conflict: low-effort, failure: default }
```

- **`fixWith`** picks which fix runs use `lowEffort`: `low-effort` (the default) or `default`, the persona's own model,
  for every fix run, or one value for `conflict` and one for `failure`. A cause you leave out is `low-effort`.
- **A stage gets one low-effort fix per task.** When the task is sent back to it again, for either cause, the fix runs
  on the persona's own model. Each send-back counts against `maxLoops` (or `conflictLoops`) as before, so
  with `maxLoops: 1` a second failure of the same stage blocks the task before that second fix.
- **Your own reruns use the persona's model**: a reply at a gate and `fac resume --from` are not send-backs. A plain
  `fac resume` of an interrupted fix run keeps low effort.
- **`effort`** goes to `claude --effort` as you write it. agy and ollama take no effort flag, so fac ignores `effort` for
  their personas and prints a warning on stderr; `model` still applies.

`fac personas` shows each persona's low-effort settings, and `fac stats <id>` lists the models each stage ran on.

### Local models with Ollama

A persona with `runner: ollama` runs on a local model. fac sends its requests to the Ollama API at `ollamaUrl`; the
`claude` CLI only supplies the agent loop and tools, and the persona's runs use no Claude model. It keeps the same
tools, permissions, sessions and logs, and costs nothing per token, so `fac stats` shows $0.00 for it.

```yaml
# .factory/personas/intake.yaml
runner: ollama
model: qwen3-coder:30b # required; any tag from `ollama list` that supports tools, this is one example
```

```sh
ollama pull qwen3-coder:30b
OLLAMA_CONTEXT_LENGTH=64000 OLLAMA_KEEP_ALIVE=-1 OLLAMA_NUM_PARALLEL=2 ollama serve
```

- **Context length**: Ollama recommends at least 64,000 tokens for coding agents, and its default is lower on machines
  with less than 48 GiB of VRAM. A model that does not fit in VRAM runs slowly.
- **`OLLAMA_KEEP_ALIVE=-1`** keeps the model loaded between tasks. **`OLLAMA_NUM_PARALLEL`** sets how many agents it
  serves at once; more of them need more memory.
- **`ollamaUrl`** in `factory.yaml` names another server; the default is `http://localhost:11434`.
- **Pick simple work**: this repo runs intake and brief updates locally (`.factory/personas/`) and keeps planning,
  building and review on claude.

### Escalation

`escalate` on a stage in `factory.yaml` lists the runner and model to move to as the stage's work fails. It works for
any runner, so a stage can start on a local model and end on a frontier one.

```yaml
- name: build
  persona: builder # runner: ollama, model: qwen3-coder:30b
  escalate:
    - { after: 1, runner: claude, model: sonnet }
    - { after: 2, runner: claude, model: opus }
```

- **What counts**: a later stage that fails and names this stage in `onFail`, such as a review that rejects the build.
  For a stage without `onFail`, its own failure counts too, such as a persona that did not write its file; the stage then
  runs again until its last step has failed, and only then blocks.
- **A run error counts too**: a stopped Ollama server or a model it does not have fails the run at once, and the stage moves to its next step. A rebase conflict never counts.
- **The count lasts for the whole task.** The last step reached stays in force, ahead of `lowEffort`, also after a resume.
- **Loop limits still apply**: `maxLoops` and `maxCycles` (default 2) can block the task before a later step is reached.
- **A step** sets `runner`, `model`, `effort` or several of them. Without `runner` it keeps the persona's; a step that
  changes the runner and sets no `model` uses that runner's default. In a stage with several personas, set `escalate` on
  an entry of `personas`.

`fac workflow` lists the steps of every stage.

### Size cap

`sizeCap` on a persona stage stops a task whose plan is too large. The shipped workflow sets it on the plan stage:

```yaml
- name: plan
  persona: planner
  gate: if-needed
  sizeCap: { file: plan.md, maxLines: 600, splitFiles: [part-2.md, part-3.md] }
```

- **`file`** is the task file that states the size, one line per cap: `PLANNED_LINES: 240`, `PLANNED_FILES: 8`. fac
  tells the persona that writes it the format and the cap. A missing or unreadable number counts as over the cap.
- **`maxLines`** caps the production lines a change adds, **`maxFiles`** the production files it touches, both without
  specs. Set one or both.
- **`splitFiles`** lists the task files that hold a proposed split. When one has content, the task goes on.
- **Over the cap, the task waits at the stage's gate**, even when the persona reported `NEEDS_HUMAN: NO`, so the stage
  needs `gate: human` or `gate: if-needed`. The note gives the planned size and the cap. `fac approve` continues with
  the task as it is; `fac reply` asks for a split or a smaller plan, which fac checks again.

Small tasks skip the plan stage, so fac does not check them. It does not compare the finished change with the cap.

### Provider usage limits

When Claude rejects a run and reports a reset time, fac records that time for the repo. Persona runs
using the same runner wait until the reset and retry automatically. The run log shows the retry time.
A waiting driver keeps its task slot and responds to pause and stop. The wait does not count toward
the next attempt's time limit. Without a reset time, fac reports the failure as usual.

### Spend and time limits

`limits` stops an agent run, or a whole task, that costs too much or takes too long. Every key is optional, and the
shipped workflow sets none:

```yaml
limits:
  run: { maxCostUsd: 10, maxMinutes: 60 }
  task: { maxCostUsd: 50 }
stages:
  - name: build
    persona: builder
    limits: { maxCostUsd: 20, maxMinutes: 120 }
```

- **`limits.run`** caps each agent run, chats and brief updates included. `maxCostUsd` is in US dollars. `maxMinutes`
  counts only while the agent runs, not while the task waits at a gate, in the queue or for other tasks. It is clock
  time, so a laptop that sleeps during a run uses it up.
- **`limits` on a persona stage** replaces `limits.run` as a whole: a stage that sets only `maxMinutes` has no cost
  limit.
- **`limits.task`** caps the cost of all runs of a task. A run may spend its own limit or what is left of the task's,
  whichever is less. Brief updates do not count.
- **At a limit the task is `blocked`**, with a note that names the limit, its value and what was used. The worktree and
  the work in it stay. A limit is not a failure: the task does not go back through `onFail`, and `escalate` does not
  count it.
- **`fac resume <id>` runs the stage again.** After the task limit it also allows as much again. A run that finished
  over its limit blocks too, and its stage runs again.
- **At a gate**, a chat that reaches a limit ends and the gate stays open. Once the task limit is reached, fac holds
  your messages for the next agent run.

**Cost limits apply only where the runner reports a cost**: `claude`. `agy` reports none and `ollama` costs nothing, so
only `maxMinutes` stops them. fac passes the budget to `claude` as `--max-budget-usd`, which counts the run's own spend
and not that of earlier runs of a resumed session. `claude` stops after the response that crosses the budget, so a
run, and the task's total, can pass a limit by that one response. Personas that run at the same time each get all that
was left when they started, so together they can pass it by more. A `claude` run that is killed in the middle of a turn,
by `maxMinutes` or by you, reports no cost for that turn, and the task total misses it.

### Scopes

In a monorepo, a folder can add its own checks and context to every task that touches it. Put a scope file in the folder:

```yaml
# services/billing/.factory/scope.yaml
checks:
  - make -C services/billing test
context:
  - docs/ledger.md
review: |
  - Every ledger write goes through LedgerService.
  - Money amounts use integer cents.
```

- **`checks`** are shell commands that must pass. They run from the root of the checkout with the `FAC_*` variables, after
  `vars.check`: the builder runs them before its final commit whenever the repo holds a scope file, and the merge stage
  runs them on the branch merged with the current base before it merges. A failure names the scope. Set `vars.check` too; without it, the builder and the merge stage run the scope checks alone.
- **`context`** lists files in the folder, relative to it, that every persona gets. Each must be UTF-8 text of at most
  64 KiB.
- **`review`** holds notes or a checklist for this folder's reviewer. When a stage's persona entry sets `perScope`, each
  touched scope with `review` gets one more run of that persona, at the same time as the stage's other runs, with the
  notes in its prompt. Every run must pass. A scope run writes the files in `perScope.writes` under a scoped name, such
  as `review.services+billing.md`, and leaves the persona's other files to the root run. A failing scope run fails the
  stage and sends the task back with feedback that names the scope. The views show the run as
  `reviewer for services/billing`. `perScope` needs `gate: auto`. A scope with `review` in a workflow without
  `perScope` fails the task and names the scope file. The shipped workflow sets `perScope: { writes: [review.md] }` on
  the reviewer, and its merge script adds the open medium findings of every `followups.*.md` to the follow-up task.
- **Which scopes apply**: every folder with a scope file that holds a changed file. `services` and `services/billing` both
  apply to a change in `services/billing`, and their checks and context add up, outermost first. Until the branch has
  changes, the paths in the file that `plannedFilesIn` names (`plan.md` in the shipped workflow) pick the scopes.
- **`steps`** attach work to a hook point that `factory.yaml` declares (see below). Each step names the hook point and
  either a shell command (`run`) or an existing persona (`persona`).
- **What a scope cannot do**: add or change personas, stages, gates, hook points, `maxParallel`, merge or deploy, or turn
  off a root check. `review` adds runs of an existing persona only where the workflow sets `perScope`. fac rejects other
  keys.
- **An invalid scope file** fails the task that changed it. Other tasks skip that scope with a warning until the file is
  fixed. A committed step that names a hook point the workflow does not declare, an unknown persona or a persona with
  `permissions: full` stops every `fac` command until you fix the file.
- **Permissions**: a persona with `permissions` other than `full` runs `vars.check` without the scope checks. The merge
  stage still runs them.
- **Your own merge script**: if your `factory.yaml` holds an older copy of the merge stage, run
  `eval "$FAC_CLI"' check-scopes "$FAC_TASK_ID"'` where it skips the checks because CI passed, and after `vars.check`
  unless `FAC_CHECK_RUNS_SCOPES` is `true`, which says that `FAC_VAR_CHECK` already runs it. CI does not know scope
  files.
- **Owners**: fac does not ask folder owners for approval. Use CODEOWNERS and required reviews on GitHub, or
  [path rules](#path-rules) to approve changes to a folder yourself.

`fac status`, the task view and the web page show the scopes of a task.

#### Hook points and scope steps

The root workflow decides where scopes may add steps. A stage with `hook: true` is a hook point named for the stage, at
its place in `stages`:

```yaml
# .factory/factory.yaml
stages:
  # ...
  - name: pre-merge
    description: Steps of the touched scopes
    hook: true
    onFail: build
  - name: merge
    # ...
```

```yaml
# services/billing/.factory/scope.yaml
steps:
  - hook: pre-merge
    run: make -C services/billing contract-check
  - hook: pre-merge
    persona: reviewer
```

- **When a task reaches a hook point**, the steps of every scope it touches at that hook point run at the same time,
  nested scopes included, and the stage passes only when all pass. A task that touches no scope with steps there skips
  the stage.
- **A command step** runs from the root of the checkout with the `FAC_*` variables, like a command stage. A `BLOCKED:`
  line blocks the task.
- **A persona step** runs that persona with its own runner and settings, in a new session, and its prompt gains the
  context of the scopes that name it. Several scopes that name one persona at a hook point share one run. The persona
  needs `permissions` other than `full`, since the steps share the worktree. It writes its `writes` files into the task
  folder, where they replace the files of a stage that ran the same persona.
- **A failing step** names its scope and hook point, such as `services/billing at pre-merge`, in the task note and in
  `driver.log`. The stage then fails like any other: back to its `onFail`, or blocked.
- **The stage's other keys** work as on a command stage: `gate`, `sizes`, `skipUnless`, `onFail` and `maxLoops`. A rebase
  conflict fix never skips a hook stage. `fac stages` shows its runner as `hook`.

### Path rules

`pathRules` makes a task wait for you before it merges when it changes files you list, even when every gate is `auto`:

```yaml
pathRules:
  needs-human: ['.github/**', '.factory/**', 'migrations']
stages:
  - name: merge
    enforcesPathRules: true
    # ...
```

- **`needs-human`** lists files, directories and globs relative to the repo root. `migrations` and `migrations/**` both
  cover everything in that folder; `**/*.sql` covers the files in every folder. A rename or a deletion counts as a change.
- **`enforcesPathRules: true`** marks the stage that fac checks before it runs. The shipped merge stage has it. If your
  `factory.yaml` holds an older copy of the merge stage, add it there: fac rejects rules that no stage enforces.
- **What fac checks**: the branch's real diff against the newest `baseBranch`, uncommitted files included, and not what the
  plan or the agent says.
- **`fac approve <id>`** accepts the files in the gate note, as they were when the task stopped, and runs the stage. fac
  checks again each time the task reaches it, so a matching file that a later fix adds needs another approval. An
  approval covers the content you saw: a later change to an approved file, committed or not, a deletion or a rename,
  needs another approval.
- **`fac reply <id> "<text>"`** sends the task back to the stage's `onFail` with your text. Without `onFail` you can only
  approve or cancel.
- **The rules come from `factory.yaml` on the base branch**, so a task that edits its own copy is still held, and a new rule
  applies once it is merged. If `.factory/` is not committed there, fac uses the copy in your main checkout. Edits to
  that copy change the rules at once, so commit `.factory/factory.yaml`. A task whose base branch has invalid rules
  fails and does not merge.

Path rules stop fac, not an agent that pushes or runs `gh` itself. Protect the branch on GitHub with CODEOWNERS and
required reviews as the backstop.

### Risk tiers

Intake gives each task a risk tier, `low`, `medium` or `high`, with a `RISK: LOW|MEDIUM|HIGH` line beside its `SIZE:`
line. Only a stage with `scoresRisk: true` (the shipped `intake`) sets the tier; a `RISK:` line from any other stage is
recorded on its run and changes nothing. A task without the line, such as one created with `fac new --size`, is unscored. The tier opens a human gate for
the tasks your policy trusts:

```yaml
riskPolicy:
  low: auto # default auto
  medium: human # default human
  high: human # default human
  unscored: human # default human
  everyTaskAuto: false
stages:
  - name: ci
    gate: human
    gateByRisk: true
    # ...
```

- **`gateByRisk: true`** on a stage with `gate: human` lets a task whose tier maps to `auto` pass that gate without
  waiting; the others wait for `fac approve` as before. The shipped `ci` stage has it. A stage without it ignores the tier.
- **`riskPolicy`** maps each tier, and `unscored`, to `auto` or `human`. Without it, `low` is `auto` and the rest wait.
- **`everyTaskAuto: true`** opens every `gateByRisk` gate, whatever the tier.
- **Path rules still hold** a task that changes a listed file, whatever its tier.

### Before a gate

`beforeGate` on a persona stage runs a shell command after the stage passes and before the task waits for you. It does
not run when the task goes on without waiting. The shipped workflow sets it on the design stage, to publish the boards:

```yaml
- name: design
  persona: designer
  gate: if-needed
  beforeGate:
    maxMinutes: 10
    run: eval "$FAC_CLI"' publish-boards "$FAC_TASK_ID"'
```

- **`run`** runs in the worktree with the same `FAC_*` variables as a command stage.
- **`maxMinutes`** is how long it may take before fac stops it; the default is 10.
- **When it fails or runs too long, the task still waits.** The gate note ends with the last line it printed.

The shipped command, `fac publish-boards`, asks a headless `claude` to put the boards on a private claude.ai canvas
under your login and records its link. It needs `claude` logged in to claude.ai. Delete `beforeGate` from the design
stage to keep the boards on your machine.

### Keybindings

Change any dashboard key in `~/.config/fac/keybindings.yml`, or `$XDG_CONFIG_HOME/fac/keybindings.yml` when
`XDG_CONFIG_HOME` is set. `fac keys --init` writes one with every action and its default keys commented out, and
`fac keys` prints the keys in effect, with `(user)` after the ones you set. fac reads the file once, at start.

```yaml
dashboard:
  approve: ['g'] # g replaces a
  graph: ['G'] # g is taken now, so move the graph
  reply: [] # no key
tabs:
  approve: ['g', 'ctrl+a']
```

- **Contexts** are where a key applies: `dashboard` (the task list), `prompt` (the prompt in its detail pane),
  `prompt-lost` (the task list after a reload took the task of the prompt off it), `gate` (the gate questions in the
  detail pane), `gate-tab` (the gate questions in the task view), `gate-tab-prompt` (the prompt under
  them), `gate-input` (your own answer to one), `gate-confirm` (the prompt before the answers are sent),
  `gate-talk` (the message input under the gate questions), `tabs`,
  `overview`, `text` (Brief and Log), `context` (the list of task folder documents), `reader` (the document you opened from it), `timing` (the Timing tab's list of tool calls), `files` (the list of files the task changed), `diff` (the
  diff of the selected one), `files-input` (the message input under the diff) and `input` (the Chat input) in the
  task view, `confirm` (the approve prompt), `help`, `graph`, `decisions`, `stage-pick`, `new-task-text`
  (the text input of the new-task form), and `control` and `control-ended` (the control tab while its session runs,
  and after it ended). A key changes only in the context you name,
  so moving `approve` everywhere takes an entry in each context that has it. If you remap `confirm`, remap
  `gate-confirm` too, and if you remap `gate`, remap `gate-tab` too.
- **A listed action replaces its default keys**; `[]` unbinds it. Actions you leave out keep their defaults.
- **A key** is optional modifiers (`ctrl`, `alt`, `shift`, `meta`; `meta` is the same as `alt`) joined with `+`,
  then one printable character or one of `up`, `down`, `left`, `right`, `enter`, `esc`, `tab`, `space`,
  `backspace`, `delete`, `home`, `end`, `pageup`, `pagedown`. Write Space only as `space`, and a shifted
  character as itself: `K`, `?`. Modifiers must match exactly: `up` does not match shift+up.
- **Quote the keys.** YAML reads some characters, such as `?`, `>` and `#`, as syntax.
- **One key, one action** per context. The same key may do different things in different contexts.
- **In `prompt`, `gate-tab-prompt`, `gate-input`, `gate-talk`, `files-input`, `input` and `new-task-text`, letters are
  text**, so a character or `space` there needs `ctrl` or `alt`.
- `help-close` is any key the help does not use, so you cannot remap it.

An invalid file stops `fac` before the dashboard opens and lists every problem.

Some keys depend on the terminal. macOS terminals keep `cmd`, so it never reaches fac. `alt` needs "Use Option as
Meta key" in Terminal.app or "Esc+" for the Option key in iTerm2. `shift` works with letters, the arrows, `tab`,
`home` and `end`. Terminals send `ctrl+h`, `ctrl+i` and `ctrl+m` as `backspace`, `tab` and `enter`, and `ctrl+j` as a line
feed, so a binding to any of these four never fires. Most terminals send no distinct key for `ctrl` with a digit or
with punctuation such as `/`, so bind `ctrl` with a letter instead. `ctrl+c` always quits fac.

### User config

`~/.config/fac/config.yaml`, or `$XDG_CONFIG_HOME/fac/config.yaml` when `XDG_CONFIG_HOME` is set, holds your own settings
for every repo. fac reads it once, when the dashboard opens, and never writes it.

```yaml
editMode: vim # vim or emacs; the default is emacs
```

- `emacs` is plain typing: text goes in at the end, and backspace deletes from the end. It adds no emacs keys.
- `vim` gives the text inputs the [vim keys](#vim-keys). Your own answer to a gate question stays plain typing.

`V` switches the mode for the session. An invalid file stops `fac` before the dashboard opens.

Longer texts open in your editor: `$VISUAL`, then `$EDITOR`, then `vi`. An empty variable counts as unset.

### Layout

`fac layout` prints how the TUI arranges its widgets: a tree of panes, splits and tabs. To change it, say what you want:

```sh
fac layout ask put the task list on the bottom and make the detail wider
fac layout ask a bit wider still    # builds on the last request
```

An agent answers with a new tree, and fac prints what changed. The agent has no tools: it sees your request, your last
5 requests, the tree on screen, the default and the schema. fac sends an invalid tree back to it with the problems, for
at most 3 tries in total, and changes nothing until one is valid. When you ask for a widget that fac does not have, the
command changes nothing, exits 1 and prints the `fac new` command that files a task for it. `fac layout ask` needs a repo
with `.factory/`; the agent is its `layout-editor` persona, or the one that `layoutPersona` at the top level of
`.factory/factory.yaml` names. That persona must have `permissions: none`.

In the TUI, `E` asks for a change, `U` undoes the last one and `0` restores the default; see
[Dashboard keys](#dashboard-keys). The TUI stays usable while the agent works, and `E` then stops it. When fac has no
widget for your request, the next new-task form (`n`) opens with text for it.

To change the tree by hand, save it to a file, edit it and apply it:

```sh
fac layout show > layout.json
fac layout apply --file layout.json # JSON or YAML
fac layout undo                     # the layout before; repeat to go back further
fac layout reset                    # the default
```

`fac layout schema` prints the JSON Schema, with what each widget shows and its minimum size. fac checks the whole tree
before it saves it: an invalid one changes nothing, and the error lists each problem with its path. A running TUI shows
a new layout within a second.

The layout is yours, for every repo, and lives under `layout` in `ui.yml`, beside `keybindings.yml`. If you edit that
file and the layout becomes invalid, the TUI shows the last valid layout, or the default, and says so.
`fac layout undo` restores the last valid one. If the file is no longer valid YAML, fix it or move it aside first.

## Dashboard keys

Run `fac` and press `?` for this list. These are the defaults; see [Keybindings](#keybindings) to change them.

| key                          | action                                                                                                                                                                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| up/k, down/j                 | select a task in the list                                                                                                                                                                                                                                         |
| enter                        | open the selected task in the task view; with text in the prompt, send the text                                                                                                                                                                                   |
| right/l/tab                  | answer the gate questions in the detail pane; up/k and down/j move through the options, and esc, left or h returns to the list, or to the tab bar in the Input tab                                                                                                |
| enter/space, a               | gate questions: enter or space picks or clears an option, or types your own answer on Other (enter or esc ends typing); a asks to send the answers, or to approve a gate that asks none                                                                           |
| /                            | find tasks by id or title as you type; enter keeps the search, esc clears it, and the reorder keys wait until it is cleared                                                                                                                                       |
| K/shift+up, J/shift+down     | move the selected queued task up or down one place (option+up/down too)                                                                                                                                                                                           |
| T/shift+home, B/shift+end    | move the selected queued task to the top or bottom of the queue                                                                                                                                                                                                   |
| x                            | cancel (task view too): press twice; removes worktree, branch and PR. The first press names them; any other key, or a 3 s wait, aborts                                                                                                                            |
| <, >, =                      | move the divider between the task list and the detail, or return it to where the layout puts it                                                                                                                                                                   |
| left/h, right/l              | task view, tab bar: show the previous/next tab: Input (at a gate), Overview, Chat, Brief, Context, Files, Log, Timing                                                                                                                                             |
| down/j, enter                | task view, tab bar: focus the tab; on Chat, focus the message input                                                                                                                                                                                               |
| up/k, down/j                 | Brief and Log: scroll; up at the top returns to the tab bar                                                                                                                                                                                                       |
| tab, shift+tab               | Overview: focus the next or previous card: Stage times, Sent back reason, Now, Changes, Links, Decisions, Brief                                                                                                                                                   |
| tab, shift+tab               | a tab with several panes: focus the next or previous pane, through the Overview cards on the way; in the Chat input only shift+tab does, and a click focuses any pane                                                                                             |
| up/k, down/j                 | Overview: scroll the focused card, or select a link in Links when it has any; esc returns to the tab bar                                                                                                                                                          |
| esc                          | step back one level: task file or diff, its list, tab bar, task list; clear the search and the status message or error; close overlays, any prompt, the stage picker and an input; in vim mode, the first esc in an input goes to NORMAL and the second closes it |
| up/k, down/j, right/l, enter | Context: pick a task file, then right/l or enter reads it; esc returns to the list                                                                                                                                                                                |
| up/k, down/j, right/l, enter | Files: pick a changed file or a folder, then right/l or enter shows the diff, or expands or enters the folder; esc clears the search, then returns to the tab bar                                                                                                 |
| space                        | Files: collapse or expand the selected folder                                                                                                                                                                                                                     |
| /                            | Files: find changed files by path as you type; enter keeps the search, esc clears it                                                                                                                                                                              |
| up/k, down/j, /              | Timing: scroll the tool calls; / finds them by tool name or input as you type, enter keeps the search, esc clears it, then returns to the tab bar                                                                                                                 |
| [, ]                         | Files, in a diff: select the previous or next hunk                                                                                                                                                                                                                |
| e                            | Files, in a diff: show more lines of a long diff                                                                                                                                                                                                                  |
| u                            | Files and Overview: read the changes from git again                                                                                                                                                                                                               |
| m                            | Files: ask the agent about the selected lines; enter sends, esc closes the input (the draft stays)                                                                                                                                                                |
| enter, up/down, tab, esc     | Chat input: enter sends like `fac say`, up/down scroll the history, tab expands folded tool runs, shift+tab focuses the previous pane, esc leaves the input (the draft stays)                                                                                     |
| L                            | task view: show the Log tab at the end of the output                                                                                                                                                                                                              |
| Z                            | task view: show the Timing tab, longest tool calls first                                                                                                                                                                                                          |
| M                            | mouse mode on or off                                                                                                                                                                                                                                              |
| V                            | switch text inputs between vim and plain editing for this session; `editMode` in config.yaml sets the mode fac starts in                                                                                                                                          |
| E                            | ask an agent to change the layout; while it works, stop it. Type the change on the status row: enter sends, esc cancels                                                                                                                                           |
| U                            | undo the last layout change or reset; repeat it to go back further                                                                                                                                                                                                |
| 0                            | restore the default layout and divider; U takes it back                                                                                                                                                                                                           |
| a                            | ask to approve the gate the task waits on; y approves, n or esc cancels                                                                                                                                                                                           |
| up/k, down/j                 | approve prompt: scroll the file it opened                                                                                                                                                                                                                         |
| S                            | create the tasks the gate proposes to split into; y confirms, n or esc cancels                                                                                                                                                                                    |
| r                            | reply to the gate with a one-line answer                                                                                                                                                                                                                          |
| R                            | reply to the gate with a longer answer written in $EDITOR                                                                                                                                                                                                         |
| m                            | dashboard: message the selected task. At a gate whose agent can hear you it talks and the gate stays open, else it replies; a paused, blocked or failed task resumes and its next agent run gets the text; a queued task gets its brief updated                   |
| t                            | in the gate questions, type a message to the agent; the gate stays open. In the task view, focus the Chat input to message the agent without changing the task state                                                                                              |
| enter, up/down, esc          | talking at a gate: enter sends like `fac say` and the gate stays open, up/down scroll the conversation, esc leaves the input (the draft stays)                                                                                                                    |
| n                            | new task: type what it should do                                                                                                                                                                                                                                  |
| ctrl+b                       | start the task in brainstorm mode, or not: in the new-task form, like `fac new --brainstorm`                                                                                                                                                                      |
| o                            | open the latest agent session in claude/agy (pause or stop the task first); in Links on Overview, open the selected link                                                                                                                                          |
| c                            | copy the command that resumes the latest agent session; in Links on Overview, copy the selected link                                                                                                                                                              |
| f                            | open a task file in $EDITOR; press again for the next                                                                                                                                                                                                             |
| w                            | open the design canvas of the gate, else the board of the highlighted option, else the first board, in the browser                                                                                                                                                |
| p                            | pause after the current turn, or a task that waits for other tasks; start a queued task, or resume a paused, blocked, failed or stale one; `ctrl+p` in the prompt                                                                                                 |
| b                            | pick the current or an earlier stage to resume a paused, blocked or failed task from; left/right move, enter resumes, esc cancels                                                                                                                                 |
| H                            | brainstorm: hold the task and talk with its agent, or end the talk; m or t then talks, like `fac say`                                                                                                                                                             |
| s                            | kill the running stage now; the task pauses                                                                                                                                                                                                                       |
| W                            | remove the task worktree (the branch is kept)                                                                                                                                                                                                                     |
| A                            | show or hide done, cancelled and split tasks                                                                                                                                                                                                                      |
| v                            | switch the task list between the flat list and a graph of which task waits for which                                                                                                                                                                              |
| g                            | show the workflow graph; up/down scroll it, left/right switch between the workflow and files tabs                                                                                                                                                                 |
| space                        | in the graph, collapse or expand the tasks under the selected one                                                                                                                                                                                                 |
| z                            | in the graph, collapse everything, or expand everything while a task is hidden                                                                                                                                                                                    |
| D                            | show the decisions on every task, newest first; up/down scroll them, left/right show one task or all tasks                                                                                                                                                        |
| ?                            | show help                                                                                                                                                                                                                                                         |
| q                            | quit (tasks keep running)                                                                                                                                                                                                                                         |

In the Chat and Files inputs, in the message input at a gate, and in your own answer to a gate question, letters are
text, so the one-letter keys above work everywhere else.

The Chat and Files inputs, the message input at a gate, and the prompt in the detail pane and the Input tab wrap long
text and grow with it, up to eight rows, or fewer in a short terminal. A longer draft shows its end, or in vim mode the rows from the cursor, and `^` at its start means that
earlier rows are hidden. Enter sends all of it.

Which reorder keys reach fac depends on the terminal:

```text
K, J, T and B reorder in every terminal.
shift+up/down send ESC[1;2A and ESC[1;2B.
option+up/down send ESC[1;3A and ESC[1;3B, or ESC ESC[A/B.
shift+home/end send ESC[1;2H and ESC[1;2F.
iTerm2: not yet confirmed; use K/J/T/B if a key does nothing.
Terminal.app: not yet confirmed; use K/J/T/B if a key does nothing.
Cmd+arrow never reaches fac; macOS terminals keep it.
```

The footer shows at most four keys; `?` lists the rest. Moving onto a blocked or failed task puts the keys in its
prompt, where letters are text, so there `ctrl+p` does what `p` does in the list, and the footer says whether that is
`pause`, `resume` or `start`. It resumes the task without sending the draft.

The list shows tasks that need you or have an agent at work first, then the queue numbered in the
order fac will start it, then done, cancelled and split tasks (press `A`). Tasks that wait on you show how many questions
they ask, such as `2 questions`, or what they wait for, such as `approve plan`. A task that
waits for other tasks names them after its title, such as `(waits for T-001)`, whether it is queued or has started. In a
narrow list, the size column hides while a question count shows.

Press `O` to sort the active and done tasks by id, status or title, and again to return to the default order; the queue
keeps its start order, and the list title names the sort. `fac status --sort id|status|title` sorts its table and
`--json` output the same way. Status order follows the task lifecycle: ready, running, awaiting_gate, awaiting_tasks,
brainstorming, paused, blocked, failed, done, cancelled, split.

Press `v` to show the list as a tree. The tasks that wait for a task sit indented beneath it, and a task that waits for
nothing starts at the left edge. A task that waits for several sits under the first and names the others after its
title, such as `(also waits for T-040)`. The mark of a row shows its state: `●` running, `◐` waiting at a gate, for
other tasks, paused, blocked or stale, `○` queued, `✓` done or split, `✗` failed. It has the color of the status: green
while an agent works, yellow when the task needs you, dim when it is done. The tasks linked to the selected one, in
either direction, show in cyan. `(part of T-008)` after a title names the task it was split from, once that task is done
or split. A done task shows only while an open task waits for it. While a search is active the list is flat. fac starts with the
flat list.

A row marked `▾` has tasks beneath it. Press `space` on it, or click the marker, to hide them all, also those that wait
for another task too. The row then shows `▸` and how many tasks it hides, such as `3 hidden`, or `3 hidden !` when one
of them needs you. `z` collapses every row, or expands them all again.
If the selected task gets hidden, the row that hides it shows as selected until you expand it. When a hidden task
reaches a gate while you are in the list, fac expands the row and selects the task. Collapsed rows stay collapsed until
fac closes.

The selected task's detail shows under the list. The list takes two fifths of the rows, or more when the running tasks
need them, and the detail keeps at least 10. A terminal shorter than 24 rows shows only the list, and enter opens the
selected task.

When the newest finished GitHub Actions run on the base branch failed, a red row under the panes says so and
names the task that merged last, which may not be the cause. `fac status` prints the same warning after its
table. Both read the runs with `gh`, so no warning does not prove that the base branch passes.

The task view fills the terminal. Its header shows the task id and title, every workflow stage with the
status pill. A task that waits for you or has stopped (a gate, blocked, failed, paused or stale) also gets a note line
that says what happened and which keys come next, and so does a started task that waits for other tasks. `tui: { powerline: true }` in
`.factory/factory.yaml` joins the stages with powerline arrows (U+E0B0 and U+E0B1). It is off by default, because
only powerline and Nerd Fonts have those characters; iTerm2 can also draw them itself with any font, through its
built-in powerline glyphs setting. A change applies the next time fac starts.

Focus starts on the tab bar, where the selected tab is filled; inside a tab the selected tab is underlined and the
focused pane has a cyan border. On Overview that pane is one of its seven cards: going in focuses Stage times, and tab,
shift+tab or a click moves the focus. A small terminal shows the cards in pages, and tab moves on to the next page.
The tabs:

- Input: the gate questions with their options and the prompt, the same as in the dashboard's detail pane, with the same
  picks and text. It comes first and exists only while the task waits at a gate, so a waiting task opens on it. `down`
  goes in, and the footer names the main keys.
- Overview: how long each stage took and what it cost, as in `fac stats <id>` (a `+` marks a stage whose run in progress
  adds its cost when it ends), with a bar split by run, how often it sent the task back, and the run count and tokens
  of the current stage, with the models of a stage that ran on more than one; why the task last went back; what runs now; the files changed so far; links (the pull request
  and its state when a log or file states it, the branch, design files and other links, then the task size and agent
  session) with the cost so far; the
  decisions made so far; and the first paragraph of the brief. Decisions lists every entry that `fac decisions <id>`
  prints, oldest first: its UTC time, stage, action, sender (the TUI, a Claude session, the CLI or the queue) and
  detail. After them come the `- <decision> (<who>)` lines from an optional `decisions.md` in the task folder.
  The designer drafts mockup boards in the task folder, and fac publishes them before the design gate (see
  [Before a gate](#before-a-gate)). The gate, `fac questions` and `fac web` link the canvas, or each local board when
  publishing failed; `w` opens it. The canvas link also leads the Links card and shows as
  `canvas` in `fac status <id>`. Decisions follows new lines while it is at the bottom.
- Chat: the whole conversation, oldest first, with a divider at each stage and runs of tool calls folded into
  one line, and a message input at the bottom. For a queued task, the input updates the brief and does not start the
  task.
- Brief: brief.md rendered as markdown.
- Context: the task files each stage writes for the next ones, with a reader pane for the selected one.
- Files: the files the task changed against its base branch, with the selected file's diff. `*` marks
  uncommitted edits. `m` sends the agent a message about the selected lines. A folder collapsed with `space`
  shows how many changed files it hides, and a `/` search shows its matches in collapsed folders too.
- Log: the output of the latest run, under a title that names the model and effort of a persona run.
- Timing: every tool call of the task's runs, longest first, with its duration and stage. Calls still running, and
  calls in logs written before fac stamped them, show `-` and come last.

Every screen re-lays out when the terminal is resized.

Mouse mode is on by default: the wheel scrolls the pane under the pointer, and a click selects a tab,
focuses a pane, folds a graph row at its marker or opens a link. Dragging the border between the task list and the detail moves it.
While the approve prompt is open, the wheel scrolls the file it opened and clicks do nothing.
While mouse mode is on, Option-drag selects text in iTerm2; `M` turns it off for the session, and
`tui: { mouse: false }` in `.factory/factory.yaml` starts with it off. fac keeps the split and the [layout](#layout) in `ui.yml`
under `$XDG_CONFIG_HOME/fac/` (default `~/.config/fac/`). Links are also terminal hyperlinks, so
cmd-click opens them in terminals that support them.

`tui.palette` in `.factory/factory.yaml` picks the TUI's colors. A change applies the next time the TUI starts,
for everyone who uses the repo.

- `truecolor` (the default): fac's own colors, chosen for a dark background.
- `terminal`: the terminal's own colors, so the TUI follows a light or custom theme. Cyan, yellow, green, red,
  magenta, bright blue and bright green are the theme's ANSI colors. Normal and bright text use the default
  foreground; dim text and borders are the same color, faint. Text on colored fills is black. The stages still to
  come, and the pill of a ready, paused or cancelled task, invert the default colors.

```yaml
tui:
  palette: terminal
```

### Control tab

The bottom row of the TUI holds two tabs: `tasks`, the dashboard, and `control`, a Claude session in the repo root
that runs the `/factory` skill. fac starts the session with the TUI and stops it, with every process it started,
when the TUI quits. ctrl+\ switches between the tabs from anywhere in the dashboard. The dashboard keeps its
selection and drafts while the control tab shows.

On the control tab every key goes to the session, ctrl+c and esc included, except ctrl+\ and mouse reports. When
the session exits, the tab bar shows `session ended (exit N)` or `could not start: <reason>`, and enter starts it
again. `tui.control` in `.factory/factory.yaml` sets the program and its arguments:

```yaml
tui:
  control:
    command: claude
    args: ['/factory']
```

`switch-tab` in the `control` and `control-ended` contexts of `keybindings.yml` changes the switch key. A ctrl
chord such as `ctrl+g` stays with fac; any other key also reaches the session.

### Vim keys

In vim mode an input opens in INSERT and shows `-- INSERT --` or `-- NORMAL --`. Enter sends from both modes.

- INSERT: type at the cursor; backspace deletes before it, left and right move it, esc goes to NORMAL.
- NORMAL, move: `h`, `l`, `0`, `$`, `w`, `b`, `e`.
- NORMAL, edit: `x`, `dw`, `cw`, `dd`, `cc`, `D`, `C`; `u` undoes.
- NORMAL, back to INSERT: `i`, `a`, `I`, `A`, `o`. An input has one line, so `o` acts as `A`.
- NORMAL, esc: close the input. Chat, Files, the message input at a gate and the prompt keep the draft.

Counts, visual mode, registers, `.`, redo and search are not supported.

## Queue

`fac new` puts a task at the bottom of the queue. fac starts the highest queued task that is not held
and whose dependencies are done whenever fewer than `maxParallel` tasks are at work (top level of
`.factory/factory.yaml`, default 3). Tasks waiting at a gate do not count. Neither do tasks held in a brainstorm. Each driver starts the next
tasks when its own task rests; `fac` and every queue command do the same.

Answering, approving or replying to a gate, and `fac resume`, never push the number of tasks at work past
`maxParallel`. Without a free slot the task waits: `fac status`, the TUI and `fac web` show `waits for a free slot`, and
it goes on once a slot frees. Started tasks that wait go first, in id order, ahead of the queue.

```sh
fac queue                                  # list the queue, then started tasks that wait for a slot or other tasks
fac queue move T-005 --top                 # or --up, --down, --bottom, --before <id>, --after <id>
fac queue after T-012 T-008                # T-012 starts only once T-008 is done
fac queue after T-012 T-008 --remove       # T-012 no longer waits for T-008
fac queue hold T-014 --reason "waits for design"
fac queue release T-014
fac new "Add export" --after T-008 --hold  # queue a task that waits and is held
fac new "Add export API" --parent T-008    # queue a part of T-008
fac --linear ENG-123                       # queue a task from a Linear ticket
fac pause T-001 --reason "waits for T-011" # the note records who paused and why
```

`fac --linear <ticket>` makes the ticket's title the task's title and its description the brief, then queues the task as
`fac new` does. It takes `--hold`, `--no-start`, `--after`, `--parent`, `--size` and `--brainstorm`. The ticket link
shows with the task's other links in the TUI and `fac web`, and as `ticket` in `fac status <id>`. Put a Linear personal
API key in `LINEAR_API_KEY`. fac removes that variable from its own environment at the start, so agents, stage commands
and the editor do not receive it; an agent that needs a Linear key must get it another way.

`fac queue after` works on every task that is not done, cancelled or split. A task that has already started goes on
up to its next stage with `waitForDependencies: true`, the merge stage in the shipped workflow. There it waits in the
status `awaiting_tasks` until every task it depends on is done, uses no slot, and goes on by itself once a slot is free.
A workflow without such a stage never holds a started task. `fac status <id>` lists what a task waits for and which tasks wait for it.
`fac graph --deps` draws all open tasks as the same tree, each task above the tasks that wait for it.

A stage with `waitForConflicts: true`, also the merge stage in the shipped workflow, takes one task at a time, in id
order. While a task fixes a rebase conflict, the others wait before that stage in `awaiting_tasks`, so the fix does not
conflict again with their merges. They go on once the conflicted task has merged, is cancelled or stops for you (blocked,
failed or paused). When two tasks conflict, the one that conflicted first goes first. `fac status <id>`, the TUI and
`fac web` show what a task waits for, such as `waits for T-126 to merge its conflict fix`. After 60 minutes a held task
goes ahead and says so in its note; `waitForConflicts: { maxMinutes: 30 }` sets another limit.

`fac resume <id>` releases the hold of a queued task, which keeps its place and starts in its turn. It refuses a task
whose dependencies are not done and names them. `fac force-run <id>` is the only command that starts a task at once,
ignoring `maxParallel` and the queue order: a queued or held task, one that waits for a slot, a paused, blocked or failed
one, or one whose driver died. `fac force-run <id> --ignore-dependencies` starts a queued task whose dependencies are not
done. That task still waits before a stage with `waitForDependencies`, and the flag does not end that wait: to finish a
task without a dependency, remove it with `fac queue after <id> <dep> --remove`.

`fac cancel <id>` drops the task from its queued dependents and names each started task that still waits for it, with
the command that releases it. `fac delete <id>` refuses a cancelled task until no started task waits for it.

fac keeps every task until you delete it. With `pruneAfterDays: 7` at the top level of `.factory/factory.yaml`, it
deletes each done task that last changed more than 7 days ago, as `fac delete` does: the task folder goes for good and
the branch stays. This happens when you open `fac` and when a driver's task rests. Renaming or messaging a task restarts
the count. Cancelled and split tasks stay, and so does a done task whose worktree is left.

`--parent` records the task a new one is a part of: agents on the part see the parent and its other parts, and
`fac status <id>` shows the link. The part does not wait for its parent; order parts with `--after`.

A part that waits for one other part of the same task starts as soon as that part's pull request is open, on top of
its branch. A part that waits for two starts once all but one are done. Before each stage fac moves the branch
onto new commits of the branch below, and onto the base branch once the part below is done; reviews and diffs show
only the part's own work. When the part's branch has new commits on GitHub, such as the rebase GitHub makes after a
merge below, fac puts the local branch on them first and never overwrites them. The part still merges after the one
below. The stage that opens the pull request says so
with `publishesBranch: true` in `.factory/factory.yaml`; without it, parts wait until the one before is done.

The pull request of such a part targets the branch of the part below. The pr stage then runs `fac link-stack <id>`,
which links the open pull requests of the parts as a
[GitHub stack](https://docs.github.com/en/pull-requests/reference/stacked-pull-requests) and adds a Stack section to
each description with the parent task and the pull requests below and above. Text outside that section stays as it is.
Linking needs the `gh stack` extension (`gh extension install github/gh-stack`) and a repo where GitHub allows stacks.
Without them the pull requests still target the branch below, and the log of the pr stage says that the stack was not
linked.

When GitHub requires an asynchronous merge for a stacked pull request, fac checks that the pull request targets
the configured base branch and requests a squash merge of the checked commit. It waits for GitHub to confirm
the merge before queuing follow-up tasks. If the request times out, check the pull request before resuming.

When fac moves a branch after its CI stage has passed, the merge stage waits for the checks of the new head. If none
appear within 5 minutes, the task blocks: close and reopen the pull request to start them and run `fac resume <id>`, or
run `fac resume <id> --from ci` to go on without them. With `vars.autoMerge`, GitHub waits for the required checks
instead. A `.factory/factory.yaml` from an older fac needs the merge stage of `defaults/factory.yaml` for this.

Talk to a queued task to change what it will build:

```sh
fac say T-014 Support SSO too   # an agent updates brief.md from your message, or asks a question
fac logs T-014 -f               # read its reply; exits when the update ends
```

The task keeps its place, uses no `maxParallel` slot, and starts only after the update ends. When the
update fails, `fac status T-014` shows why; send another message to try again. The agent is the
`brief-editor` persona; set `briefPersona` at the top level of `.factory/factory.yaml` to use another.

In the TUI, press `m` on the queued task, or type in its Chat tab. The detail pane says when the agent is at work, then
shows its reply above the prompt and the new summary of the brief. Chat shows the whole conversation. When the update
fails, the error shows in both places and the last message you sent returns to its input, unless you have typed
something new there.

`fac rename T-001 New title` changes a task's title in any status, also while its agent works, without
starting a queued task. It also changes the title of an open pull request, and the heading of `brief.md`
while that still holds the old title. The id, the place in the queue, the branch, the worktree and the
task folder stay the same. When it exits 1 with a `gh` error, the task has its new title, but an open
pull request may still have the old one; run the same command again.

## Troubleshooting

- **"No .factory/factory.yaml here; run `fac init`"**: run fac inside a repo where `fac init` has run.
  Worktrees work too; fac finds the main checkout.
- **A task shows `running (stale)`**: its driver died. `fac resume <id>` starts a new driver once a slot is free,
  which re-runs the current stage; `.factory/tasks/<id>/driver.log` shows the crash.
- **`fac say` fails with "brief-editor.yaml is missing"**: the repo was set up before fac shipped that persona.
  `fac init` adds it and keeps your other files. The same goes for `fac layout ask` and "layout-editor.yaml is missing".
- **A task stays on an old base**: `.factory/tasks/<id>/driver.log` says why when the fetch failed or
  origin does not contain the task's base commit. A task with commits or uncommitted changes is never
  moved, and neither is one whose `setup` leaves changed or untracked files.
- **A task blocks after its on-fail loops run out** (for example a pr rebase conflict that build must
  fix): `fac resume <id> --from build` sends it back to build with the loop counters reset and the last
  failure in build's first prompt.
- **A task blocks with "fix it, then fac resume <id>"**: a git commit or push failed, or a stage printed another
  `BLOCKED: <reason>` line. The note quotes the first error line, and `fac logs <id>` shows the rest. fac tries a
  network failure 3 times before it blocks. Fix the cause, then run `fac resume <id>` to run the stage again.
  A repo set up by an older `fac init` needs `fac git` in its own `pr` script, and the stop rule in its own personas;
  copy both from this repo's `defaults/`.
- **The pr stage blocks with "nothing to push"**: the branch has no commits. When no change is needed, run
  `fac done <id> --reason "<why>"`; otherwise run `fac resume <id> --from build`. A repo set up by an older `fac init`
  fails twice instead; copy the `pr` script from this repo's `defaults/factory.yaml`.
- **A task waits for its turn and nothing moves**: the note names the task that runs the stage. If its check
  hangs, `fac stop <id>` frees the turn.
- **A stage fails at once**: `fac logs <id>` shows the last run. A missing `claude`, `agy` or
  `gh` on PATH shows up there.
- **An ollama stage fails at once or after several minutes of retries**: the server is not running, or it lacks the
  model. Check `ollama --version` (0.14 or later), start `ollama serve` and run `ollama pull <model>`, then
  `fac resume <id>`.
- **`fac open` refuses**: a driver is running. `fac pause <id>` (finish the turn) or
  `fac stop <id>` (kill it) first.
- **Deploy fails with "Set vars.deploy"**: set `vars.deploy` in `.factory/factory.yaml`.
- **`fac: command not found` after building**: rerun `pnpm link --global` and check that
  pnpm's global bin directory is on PATH (`pnpm bin --global`).

## Evals

Evals measure a persona: they run it on saved cases where the right answer is known. Run them after you edit a persona,
or to compare models. They call paid models.

`fac evals` starts [promptfoo](https://www.promptfoo.dev/docs/configuration/guide/) on a folder with a
`promptfooconfig.yaml`; options after `--` go to `promptfoo eval`. fac adds two providers: one runs a persona on a
case, and one lets promptfoo's `llm-rubric` judge through the Claude CLI. Copy [this repo's config](evals/promptfooconfig.yaml)
to start your own.

```sh
fac evals evals
fac evals evals -- --filter-metadata persona=reviewer --repeat 3
fac evals view    # compare past runs in the browser
```

A case is a promptfoo test plus the files that the persona works on:

```
evals/reviewer/footer-still-cut/
  case.yaml      the test: vars (case, persona, base commit) and assertions
  task/          files for the task folder, e.g. brief.md
  change.patch   the work to review; leave it out for a persona that runs before the build
  hidden/        files copied over the worktree after the persona is done, e.g. specs that judge its code
```

fac runs the persona in a temporary repository that holds only the base commit and the patch, so it cannot read the
later fix. The prompt, model, setup and limits are those of the persona's stage in the `.factory` of the checkout that
holds the cases. Two optional vars: `factoryVars` replaces workflow vars, and `verify` is a command to run at the end.

The assertions see one text: a `# FILE: <name>` section for each task file the persona wrote, `# CHANGES` with its diff,
`# VERIFY: exit code <n>`, and `# FINAL MESSAGE`.

`fac evals` exits with 100 when a run fails an assertion. Set `PROMPTFOO_PASS_RATE_THRESHOLD=80` to accept 80%. In CI,
check out the full history, because the cases start from old commits. History and logs are in `.factory/eval-runs/`,
which git ignores.

To run the Claude personas and the judge on Amazon Bedrock, set `CLAUDE_CODE_USE_BEDROCK=1`, AWS credentials and the
model ids. Pin the ids, or Claude Code picks older models.

## Tests

`pnpm test` runs one suite at a time across the worktrees of this repo: a second run waits until the first ends, or
starts anyway after 7 minutes. A waiting suite prints the holder's process ID when available, then the
wait in milliseconds and whether it acquired the lock. `pnpm test:changed` selects specs against
`origin/main`. Changing the checkout's own `.factory` files triggers the full suite. `pnpm exec vitest run <file>` does not wait.

## Live tests

`pnpm test:live` runs the real `claude` and `agy` CLIs through fac's runners and driver. It checks that
fac still works with the installed CLIs. Claude runs use model `haiku`; agy runs use model
`gemini-4-hydrogen-high`.

```sh
pnpm test:live
```

- **Opt-in only**: the live tests call a model only when `FAC_LIVE=1`, and only `pnpm test:live` sets it.
  `pnpm test`, `pnpm check` and CI do not collect them, and running a live file any other way skips it.
- **Run by a person**: run the live tests yourself. fac's agents do not run them or set `FAC_LIVE`.
- **Needs**: `claude` and `agy` installed and logged in. fac looks for `agy` on PATH, then at
  `~/.local/bin/agy`. If a CLI is missing, its suites are skipped, and the skip message names that CLI.
- **Costs**: every run makes real model calls, which your accounts are billed for. A full run takes a few
  minutes.
