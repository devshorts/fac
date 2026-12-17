# fac v1 implementation plan

Contracts are code, not prose: read `src/config/schema.ts`, `src/tasks/task-state.ts`, `src/tasks/task-store.ts`,
`src/git/git-service.ts`, `src/process/process-launcher.ts`, `src/runners/runner.ts`, `src/engine/engine-contracts.ts`,
`src/paths/factory-paths.ts`, `src/env/runtime-env.ts`, `src/engine/errors.ts`. Do not change those files; if a
contract is wrong, implement against it anyway and report the problem in your final message.

## What fac is

A per-repo software factory. `fac init` copies default personas + workflow into `<repo>/.factory/`. A task moves
through workflow stages; each stage is a persona run (claude or agy CLI, or claude against Ollama), a shell command, or cleanup. One git
worktree + branch per task under `.factory/worktrees/T-NNN`. A detached `fac drive T-NNN` process runs stages until
the task rests (gate, waiting for other tasks, paused, blocked, failed, done). The user watches and steers from the `fac` TUI or the
`/factory` Claude skill. All IPC is files: the TUI/CLI append to `inbox.jsonl` and start a driver; only the driver
mutates `state.yaml` after creation, except `dependsOn`, which fac edits under one lock shared by all tasks.

`.factory/.gitignore` contains `worktrees/` and `tasks/`. Only factory.yaml, personas/ and context/ are committed.

## Default workflow (defaults/factory.yaml)

| stage       | kind                                                                              | gate      | sizes         | notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------- | --------------------------------------------------------------------------------- | --------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| intake      | persona intake                                                                    | auto      | all           | skipWhen sizeSet, so a task created with --size skips it; turns the raw item (brief.md) into a structured brief: problem, scope, acceptance criteria; a request that clearly passes the planner's size limit for one pull request is large; ends with `SIZE: SMALL\|MEDIUM\|LARGE`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| plan        | persona planner (claude opus)                                                     | if-needed | medium, large | writes plan.md: approach, contracts first, files to touch, test plan; estimates the added lines without specs; above about 600 it plans part 1 only and writes part-2.md (and part-3.md when there are three subsystems) as the briefs of the next tasks, without asking; NEEDS_HUMAN: YES only before a step that destroys data or breaks a released contract; sizeCap stops it at the gate when the planned size is over 600 lines, missing or unreadable and no part file has content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| plan-review | persona plan-critic (agy, model gemini-4-hydrogen-high, captureTo plan-review.md) | auto      | large         | independent critique, ranked; ends with `FINDINGS: YES\|NO`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| synthesize  | persona synthesizer                                                               | if-needed | large         | skipUnless plan-review FINDINGS; merges critique into plan.md, settles open points itself and records them in plan.md; writes questions.md (and gate.json when it has questions) only for a step that destroys data or breaks a released contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| design      | persona designer                                                                  | if-needed | large         | NEEDS_HUMAN: YES only for new or changed screens, layout, interaction, or key bindings: drafts mockup boards in the task folder's design/ (one self-contained HTML board per UI state plus a decisions board, and design/canvas.json with their titles and positions), starts design.md with "Boards: design/", and writes gate.json with its open choices and `artifact.boards`. It cannot publish; the Claude session driving fac through the skill publishes the boards to one design canvas per repo and records the link with `fac artifact`. Copy-only changes (strings, notes, log lines, help text, README or docs copy) list the strings in design.md and end NEEDS_HUMAN: NO; nothing visible writes "No UI changes." and NEEDS_HUMAN: NO                                                                                                                                                                                                                                                                                                                                                                      |
| build       | persona builder (permissions full)                                                | auto      | all           | implements plan (or brief.md when there is no plan), writes tests and runs the affected ones, runs the full check once before its final commit, commits all work on the branch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| review      | personas structure-reviewer [medium, large] + reviewer (verdicts)                 | auto      | all           | onFail build, maxLoops 1; one failing verdict sends both reviews' findings back together. structure-reviewer reviews the diff plus neighbours for duplication, leaking abstractions, responsibility, types, organization, cleanliness; FAIL only on an open high finding; writes structure.md and lists its open medium findings in structure-followups.md. reviewer runs at the same time and runs no checks, which are left to the builder and CI; FAIL only on an open high finding, which includes an acceptance criterion without a test; writes review.md and, PASS or FAIL, pr-description.md (at most four short paragraphs describing the change); lists the open medium findings of review.md in followups.md. Both follow-ups files stay out of `writes` because there may be none                                                                                                                                                                                                                                                                                                                            |
| pr          | command                                                                           | auto      | all           | onFail build, maxLoops 1, conflictLoops 2 (default); refuses dirty tree or zero commits; fetches the base branch and rebases onto origin/<baseBranch>; when that stops and the branch has several commits, squashes them into one and rebases once more (on conflict: aborts, prints a line telling the builder to resolve the conflict only, `rebase conflict:`, the conflicting files and up to 20 base-branch commits since the merge base, fails; the driver treats this as a conflict failure, which loops back to build with that output as feedback, counts against conflictLoops, not maxLoops, and returns to pr after build without another review); push --force-with-lease through `fac git`, so a failed push blocks the task instead of going back to build; create PR if none (title FAC_TASK_TITLE, body from `fac pr-body`: pr-description.md, or the brief's first paragraph when there is none, then any claude.ai artifact links and a line pointing at the task folder, capped at 60,000 characters)                                                                                                |
| ci          | persona ci-shepherd (permissions full, verdict)                                   | human     | all           | `gh pr checks --watch`; fixes failures, pushes, repeats up to 3 times; PASS when green or when the repo has no checks. The gate is the merge approval: a person approves after CI is green; set `gate: auto` to merge automatically                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| merge       | command                                                                           | auto      | all           | runs once the ci gate is approved and every task it depends on is done (`waitForDependencies`); when the pull request is already merged (by hand, for example) and holds the branch's HEAD it skips the trial rebase and the merge and goes on, and when it lacks later commits it fails; onFail build, maxLoops 1, conflictLoops 2 (default); trial rebase onto origin/<baseBranch> in a throwaway worktree, retried on a squashed copy when it stops (on conflict: prints the same report as pr, fails; a conflict failure as in pr, so after build the task passes through pr and ci again); then `gh pr merge "$FAC_BRANCH" --squash`; then `fac queue-parts` queues part-2.md and part-3.md, when they have content, as parts of this task at the top of the queue, each waiting for the one before it (part-<n>.id records the task made, so a rerun makes no second one); then, when structure-followups.md or followups.md has content, it joins them in merged-followups.md and `fac new --hold` creates one held task with those findings as its brief (a failure there is logged and does not fail the stage) |
| deploy      | command                                                                           | auto      | all           | fetch, `git checkout --detach origin/$FAC_BASE_BRANCH`, then `sh -c "$FAC_VAR_DEPLOY"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| cleanup     | action cleanup                                                                    | auto      | all           | removes worktree                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Task size: `fac new --size` fixes it; otherwise the latest `SIZE:` line from a persona run sets it. A task with no
size runs every stage. `skipUnless: { stage, signal }` skips a stage only when every persona in the latest round of that
earlier persona stage reported `<SIGNAL>: NO`. A missing signal counts as YES, so the stage also runs when the earlier
stage never ran or was skipped. `skipWhen: sizeSet` skips a stage when `fac new --size` fixed the size; a size from a
`SIZE:` line does not skip it.

`vars.deploy` default: a command that prints "Set vars.deploy in .factory/factory.yaml" to stderr and exits 1.
`vars.check` default: empty. The builder runs it once before its final commit; the reviewer sets `runsCheck: false` and gets
no rule for it. When set, it must be plain commands joined by `&&`; config load rejects pipes, redirects, `;`, `$`, and other shell syntax.
`setup` default: unset (comment shows `pnpm install`). It runs again when the driver moves a task to a newer base, so
it must be safe to repeat.
Persona shipped for no stage: brief-editor (claude, permissions task-files), which updates the brief of a queued task.
The optional top-level key `briefPersona` names another persona for that work.
Extra persona shipped but unused by default: copy-pass (agy, reviews user-facing copy, captureTo copy-review.md).
Every persona and stage has a one-line `description` (used by help output).

## Task kinds

A task is a change (the default) or an onboard task. An onboard task starts from a copy of the live
.factory/ and runs a fixed workflow: the onboarder scans the repo and lists candidate setup and check
commands, fac runs each candidate in the task worktree and records whether it passed, and the onboarder
drafts files in the task folder from the passing checks. You review the drafts as diffs against the
copy, approve or reply at the gate, and fac copies the approved drafts into .factory/ in place, with no
branch or pull request.

## Permission mapping (verified against installed CLIs)

claude (`claude -p --input-format stream-json --output-format stream-json --verbose`):

- new session: `--session-id <uuid>`; resume: `--resume <id>` (never both).
- `--name "fac <task-id> <stage> (<persona>)"` on every run, new or resumed, so every turn of a stage shares one
  display name in `claude agents` and the `/resume` picker.
- task-files: `--permission-mode dontAsk --allowedTools Read Glob Grep "Bash(git diff:*)" "Bash(git log:*)"
"Bash(git show:*)" "Bash(git status:*)"`, plus one `Edit(//<folder>/**)` rule for the task folder, which covers Write
  too, so the persona cannot edit the worktree, plus one exact `Bash(<command>)` rule per `&&` segment of `vars.check`
  when it is set, plus persona.allowedTools.
- full: `--permission-mode <workflow.claudeFullMode>` (auto | bypassPermissions) plus `--allowedTools` persona.allowedTools if any.
- `--disable-slash-commands --strict-mcp-config --disallowedTools Agent` unless workflow.claudeExtensions is true, so a
  run starts without skills, MCP servers and subagents. Settings, hooks and CLAUDE.md files still load.
- `--append-system-prompt <systemPrompt>`, `--model`, `--effort` on a low-effort fix run, `--add-dir <dir>` per addDir.
- stdin messages: `{"type":"user","message":{"role":"user","content":"<text>"}}\n`. A `{"type":"result",...}` line
  ends a turn (`result` field holds the final text, `is_error` boolean, `session_id`).
- VERIFIED: a message written to stdin mid-turn (during a tool call) is folded into the SAME turn; there is not one
  result per message. So: keep reading results until exit; after each result, if messages arrived since that
  result, send them and wait for another result; otherwise close stdin. Process exit ends the run.
- A `--resume` whose session is not on this machine ends with a result line that has
  `"startup_failure_reason": "resume_target_not_found"` and no `init` line; the outcome then has `sessionMissing`. On a
  resume, messages stay in the inbox until the `init` line, so a failed start loses none.
- interactive: `['claude', '--resume', id, '--name', name]`.

agy (`~/.local/bin/agy`; resolve via PATH first, fallback `$HOME/.local/bin/agy`):

- One process per turn (no stdin streaming): `agy -p <text> --output-format stream-json --model <m>
--disable-slash-commands --print-timeout 0s`; follow-up turns add `--conversation <id>`.
- task-files: `--mode auto --sandbox` (the sandbox restricts the terminal; accept-edits and plan deny every shell command in print mode, and agy then ends the turn with an empty response); full: `--mode auto --dangerously-skip-permissions`.
- `--add-dir <dir>` per addDir. No system prompt flag: prepend systemPrompt to the first message.
- Events (NDJSON): `{"event":"init","conversation_id":"..."}`, then
  `{"event":"step_update","step_update":{"step_index":N,"state":"ACTIVE|DONE","step_type":"agent_response|tool|user_input","text_delta":"...","tool_name":"..."}}`.
  Turn text = concatenated text_delta of the highest step_index whose step_type is agent_response.
- Messages that arrive during a turn are sent as the next turn after the process exits (loop until none pending,
  honoring control()). pause -> stop after current turn; stop -> kill.
- interactive: `[agyPath, '--conversation', id]`.

ollama (runners/ollama-runner.ts): the claude CLI and flags above, with `ANTHROPIC_BASE_URL=<workflow.ollamaUrl>`,
`ANTHROPIC_AUTH_TOKEN=ollama`, an empty `ANTHROPIC_API_KEY`, and every claude model alias set to the persona's model.
claude prices unknown models as its own, so the runner reports a session cost of 0. interactive: `env <those> claude
--resume <id> --name <name> --model <model>`.

## Driver (engine/driver.ts, class TaskDriver)

```
drive(id):
  loop:
    while a brief update runs: poll every 100 ms      # it holds brief.lock
    lock = store.acquireLock(id) or return current state
    if a brief update began meanwhile: lock.release(); continue
    try: runUntilRest(id)
    finally: lock.release()
    if store.readInbox(id, state.inboxCursor).events is empty: return state   # lost-wakeup double check
runUntilRest:
  task = load; if status == running (stale from a crash): status = ready
  loop:
    drain inbox past inboxCursor through applyInboxEvent, persisting inboxCursor with each event;
      skip a `message` that the brief agent handled (its line is within brief-chat.yaml's handledCursor)
      execute effects (revise -> rerun current persona stage resuming its last session with the text;
      chat -> resume each session of the stage's latest round with the text, at the same time, record the runs, no
      state change; when one is missing, hold the text in pendingFeedback with a note)
    if the stage has waitForDependencies: status = awaiting_tasks while a dependency is not done, else running; save
    if status in RESTING_STATUSES or paused: return
    status = running; save
    if the branch is untouched and origin/<baseBranch> is ahead: fast-forward it; baseRef = new sha, setupDone = false
    if !setupDone and workflow.setup: run setup command (RunRecord kind setup); fail -> failed; pass -> loop again,
      keeping a revision for the stage
    result = execute stage; task = applyStageResult(...); save
```

- Base refresh: a branch is untouched when it is checked out in the task worktree, HEAD equals baseRef and the worktree
  is clean. Only then does the driver fetch, with a 30 s limit and no prompts. The branch only moves forward: when
  origin lacks baseRef, or the fetch or the move fails, the task continues on its current base. Moves and failures go
  to driver.log. Onboard tasks keep the commit they were cut from.
- Dependency wait: a stage with `waitForDependencies` starts only once every task in dependsOn is done, also when the
  task's size skips the stage. Until then the task rests in awaiting_tasks with no driver, so it uses no slot. The start
  policy starts it again when the last dependency is done. A cancelled dependency never is, so the task then needs the
  person, who removes the dependency.
- Skipped stage: before running anything, a stage whose `sizes` exclude the task's size, that a conflict fix skips, whose
  `skipWhen` holds, or whose `skipUnless` fails, appends a RunRecord of kind skipped (with skipReason, no log file) and advances to the next
  stage without its gate. note and pendingFeedback carry over to the next stage that runs. A reply at a gate runs
  the stage again without this check. A conflict fix
  (task.conflictFix) skips the stages between onFail and the first command stage after it; a gate reply,
  `resume --from` or a non-conflict failure ends it.
- Low-effort fix: a fail or conflict that goes back to onFail starts one for that stage, unless the stage's fixWith rules
  the cause out or the stage already had one in this task (task.lowEffortFixes). While it is active, every run of the
  stage uses the persona's lowEffort model and effort. It ends when the task leaves the stage, or on a gate reply or
  `resume --from`; pauses, errors and a plain resume keep it. loops, conflictLoops and cycles count as for any send-back; a conflict does not count toward cycles.
- Escalation: a fail that goes back to onFail, or a fail of a stage without onFail, adds one to
  task.stageFailures of the stage whose work failed, when that stage sets `escalate`. Its runs use the last step whose
  `after` is reached, ahead of lowEffort. A failing stage without onFail runs again while its count is below its last
  step, which spends no loop or cycle. Errors and conflicts do not count. A resumed session keeps the runner that owns it.
- Persona stage: fresh session unless revising. When the session to revise is missing, the same prompt runs once more in
  a fresh session, and that run's log and note say so; a pause or stop during the failed attempt prevents the second
  run. feedback = task.pendingFeedback. The prompt of a task with a parent names the parent, the siblings with their
  status when the run starts, and which come directly before and after it.
  Before the run: set the mtime of each existing output back by one to two seconds and record it, so that any write
  changes it even when the file clock is coarse. After the run: write captureTo from the last turn text; check each
  `writes` file exists with an mtime other than the recorded one (else fail "did not write X"). An unchanged file also
  counts when the run repeats one that passed, e.g. after a pause: RunRecord.delivery of the persona's last run names
  the file, no other stage ran since, and there is no new reply, message or feedback. A verdict persona with
  missing/FAIL verdict fails with failureContext = review file contents (writes) or last turn. needsHuman from
  signals. Non-zero exit -> error. stopped -> stopped. A `BLOCKED: <reason>` line in the last turn -> blocked, before
  the output and verdict checks; in a stage with several personas the others
  still finish, since all start at the same time.
- Size cap: after a persona stage with `sizeCap` passes, the driver reads the planned size from `sizeCap.file`. Over a
  cap, or without a readable number, and with every `splitFiles` entry blank or missing, the pass waits at the gate
  whatever the persona signalled, and the note gives the size, the cap and what approving does. A reply reruns the stage
  and the check. The run record keeps the needsHuman the persona reported. A stage with several personas is checked once.
- During a run, RunChannel.takeMessages() drains `message` events from the inbox (advancing inboxCursor in state);
  control() returns pause/stop when such events appear (consume them; pause then lands as status paused after the
  run, the stage is NOT advanced: re-run on resume). A `rename` event is applied as soon as the channel reads it, so
  the title is saved while the run goes on and the agent hears nothing.
- Command stage: ShellRunner in worktree with buildCommandEnv; exit 0 pass, else fail with failureContext = tail,
  or blocked when the run log has a `BLOCKED: <reason>` line (the setup command too), or conflict with failureContext = the conflict report when the run log has a `rebase conflict:` line.
- Blocked: the task waits for a person whatever onFail says, with the note `<reason>; fix it, then fac resume <id>`, and
  no loop is counted. `fac git -- <commit|push> ...` prints the line when git fails: a network failure after 3 attempts
  3 s apart, any other failure after one. Agents run git themselves, so their prompts carry the same rule.
- Cleanup stage: refuse if dirty -> fail "worktree has uncommitted changes"; else removeWorktree.
- SIGTERM/SIGINT on `fac drive`: launcher.killAll(), status paused note "driver interrupted", release lock, exit 130.
- Each RunRecord is appended to task.runs and saved as soon as it starts (so the TUI can tail it) and updated on end.
  On end it also records its wall time in milliseconds and, when the runner CLI reports them, the input, output,
  cache-read and cache-creation token counts and the run's cost. claude reports a cumulative cost per session, so a
  resumed run records only the increase over the session's earlier runs. All of these are optional, so older
  state.yaml files still load.

## Brief updates (engine/brief-updater.ts, class BriefUpdater)

A message to a queued change task goes to the agent that updates its brief. `say` appends it to the inbox and starts a
detached `fac update-brief <id>`, unless one runs already.

- The process holds brief.lock, never driver.lock, and never writes state.yaml. The task therefore stays queued, takes
  no `maxParallel` slot, and can still be moved, held, renamed and cancelled. The start policy skips it meanwhile.
- A driver writes driver.lock, then reads brief.lock; an updater writes brief.lock, then waits until no driver is alive
  or the task has left the queue. Each writes its own lock before it reads the other's, so both never run at once.
- brief-chat.yaml in the task folder records the conversation: its runs, `error` (why the last turn failed), and two
  inbox cursors. `handledCursor` covers the messages a successful turn handled; the driver delivers no such message to a
  stage. `readCursor` covers the messages given to any turn, so a failed turn does not retry itself.
- A turn resumes the session of the last turn that succeeded, else starts one. A message that arrives during a turn
  becomes the next turn. After a failure, the next message carries the failed ones along; if none comes, the first
  stage receives them.
- A pause, stop or cancel ends the update and stays in the inbox for the driver.
- When the update ends, it applies the start policy, unless a signal interrupted it or a cancel waits: the canceller
  needs the driver lock and applies the policy itself.
- TaskView.briefChat is `{ status, runs, error? }`, absent until someone talks to the agent. status is `waiting` (no
  agent has read the message), `updating`, `idle` or `failed`. `failed` lasts until the first stage has received
  the message. The chat shows these runs before those of the stages.

## FactoryApp (engine/factory-app.ts) implements FactoryAppApi

- `FactoryApp.open(cwd, deps)` resolves main repo root via GitService.mainRepoRoot, loads config. Throws FactoryError
  "No .factory here; run `fac init`" when missing.
- newTask: id = allocateId; branch = `${branchPrefix}${id}-${slug(title)}` (slug: lowercase, [a-z0-9-], max 40);
  baseRef = revParse(repoRoot, workflow.baseBranch), which the driver may move forward later; addWorktree; write
  brief.md (`# title\n\nbrief`); init state ranked at the bottom of the queue, then apply the start policy.
  An unknown parent or dependency is rejected before anything is created. Only the child stores the link, as `parent`;
  children and siblings are derived from it on each read, and the order of siblings is their dependencies.
- Queue: a task is queued while it is ready and has no runs. Queued tasks carry a fractional-index rank, dependency
  ids and an optional hold (who held it and why). The start policy starts the highest queued tasks that are not held
  and whose dependencies are done while fewer than `maxParallel` tasks have a live driver. fac applies it after
  `fac new`, after every queue write, at dashboard launch, and whenever a driver's task rests; no daemon runs.
  `resume` on a queued task starts it at once, but refuses while a dependency is open unless `ignoreDependencies` is
  set. It always refuses a task in awaiting_tasks with an open dependency, so a task never passes its wait stage before
  its dependencies are done. Dependencies can change on every task that is not done or cancelled, until its last stage
  with `waitForDependencies` has begun; a started task goes on up to the next such stage.
- Rename: the newest `rename` event in the inbox is the title the task should have. A live driver saves it; without one
  rename takes the driver lock and saves the title itself, so a queued task is not started. It also replaces the
  brief.md heading when that still holds the old title, keeping the file's modification time so the edit never counts
  as a persona's write, and then edits the title of the open PR.
- Mutating calls validate status and throw FactoryError with a hint (e.g. approve when not awaiting_gate).
- ensureDriver spawns `deps.driverArgv + ['drive', id]` (a brief update: `['update-brief', id]`) detached, cwd
  repoRoot, stdout/stderr appended to driver.log, `unref()`.

## CLI (src/cli.ts, commander)

Every command and option has a description and an example in its help.

`fac` (no args) -> start eligible queued tasks, then the TUI. `fac init [--force]`,
`fac new <title...> [--brief <text>|--brief-file <path>] [--after <id>]... [--parent <id>] [--hold|--no-start]`,
`fac queue` (the queue in order, then the started tasks in awaiting_tasks), `fac queue move <id> --up|--down|--top|--bottom|--before <id>|--after <id>`,
`fac queue after <id> <dep> [--remove]`, `fac queue hold <id> [--reason <text>] [--source cli|skill]`,
`fac queue release <id>`,
`fac status [id] [--json]`, `fac approve <id> [--source cli|skill]`, `fac reply <id> <text...> [--source cli|skill]`,
`fac answer <id> (--json <answers>|--file <path>) [--source cli|skill]` (answers to gate.json questions, sent like reply),
`fac questions <id> [--json]` (the gate.json questions of the gate the task waits on; gate.json may carry
`artifact: { boards, published? }`, and the text output says when boards are not published yet; an option may carry
`preview`, an https URL or a text block, which prints under it),
`fac decisions [id] [--json]` (answers, replies, approvals, pauses, stops, cancels and resumes with who sent each, read from
the inbox; one task oldest first, or every task newest first),
`fac artifact <id> --url <url>` (records the published design canvas in the task's artifact.json and marks the
current gate's boards published), `fac say <id> <text...>` (before a change task starts, an agent
updates its brief from the text),
`fac pause <id> [--reason <text>] [--source cli|skill]`, `fac stop <id>`, `fac resume <id> [--from <stage>|--ignore-dependencies]`,
`fac rename <id> <title...>` (changes the title in any status and the open PR's title; branch, worktree and folder
keep their names; exits 1 when the PR lookup or edit fails, rerun to retry), `fac clean <id> [--force]`,
`fac cancel <id> [--reason <text>] [--source cli|skill]` (stops the driver, marks the task cancelled, drops it from
its dependents, removes the worktree and branch, closes the open PR and deletes the remote branch; rerun to retry a
failed step), `fac delete <id>` (removes the folder of a cancelled or done task and names the local
branch it leaves; refused while its worktree exists), `fac logs <id> [-f] [--raw]`,
`fac open <id>` (interactive resume in the worktree), `fac workflow` (stages with gate + description),
`fac graph [--size <size>] [--svg [file]] [--task <id>] [--json] [--files [--check]] [--deps]` (the workflow as a text tree
with one branch per size, an SVG, or JSON; `--task` overlays one task's runs; `--files` shows which stages read and
write each task file, and `--check` exits 1 on a file read before any stage writes it or written and never read; `--deps`
shows which open tasks wait for which),
`fac personas` (name, runner, model, low-effort settings, description), `fac stats [id] [--json]` (per-stage wall time, tokens, cost,
runs, loops and models; with no id, every task plus the median time to merge and each stage's share of wall time),
`fac web [--port <n>] [--no-open]` (read-only browser dashboard),
`fac drive <id>` and `fac update-brief <id>` (internal, still documented),
`fac git -- <commit|push> ...` (internal; git for stage scripts, blocks the task when it fails),
`fac help [command...]`. Top-level help lists commands grouped (everyday / steering / inspect / internal) plus a short
"how it works" paragraph. Errors: FactoryError -> message to stderr, exit 1, no stack.

## TUI (src/tui/, Ink)

Task list (needs-you first, then running, then rest; done hidden unless `A`; each needs-you row says what it waits
for, and a row that waits for other tasks names them), and under it, at full width, a detail pane for the selected task written for the person: why it needs them (the failing stage, its
loop count and evidence such as review findings, rebase conflicts or the last stderr lines; or the gate summary and
every question with its options and their previews) or which tasks it waits for, a prompt that messages the task and grows with its text (resuming
a stopped one), the change size with uncommitted work shown apart, decisions, the PR and artifact links, and one status
line with time in stage. For a task that has not started (queued, or paused with nothing built) the pane opens instead
with the full title, why it has not started and the lead paragraph of its brief, cut to the rows left. The pane scrolls
as one text, with the wheel or from the gate questions, and its last row counts the lines above and below when they do
not fit. Its scroll belongs to one task and one set of questions, so a change of either starts at the top; focusing or
typing in the prompt brings the prompt into view. A key moves from the list into the gate questions, where up and down
highlight the options across questions and scroll past the last one; the keys return to the list when the questions
change. While the list has the keys, the footer starts with that key. There a person picks one option or several, or
types an answer of their own; each question says whether it is answered and the heading counts them. One key sends every
answer after a y/n prompt, as `fac answer` does, or approves a gate that asks nothing, and the dashboard stays on screen.
Picks and typed text are kept per task in memory until they are sent, the questions change or the task leaves its gate.
A pick key on an option that is scrolled out of view only brings it back. A key shows the driver internals (branch, worktree, session id, resume command, task files). enter opens a
full-screen task view: a header (title, stage strip with a status
pill, and a note line with the next keys when the task waits for the person or for other tasks, or has stopped) and six tabs: Overview (a
notice while design boards are unpublished, then cards for stage times, the sent-back reason (one line until the task
is sent back), what runs now, changed files, links and cost, the task's decision log with times and
senders, and the brief's lead), Chat (inbox events and agent turns with stage dividers
and folded tool runs, following the running agent, with a pinned message input), Brief, Context (the task
files stages write for each other, with a reader pane), Files (the files changed against the base, as a tree, with the
selected file's diff, uncommitted work marked, and an input that messages the agent about a hunk) and Log. Focus has
two levels: the tab bar, then the tab's panel (Context adds a reader level, Files a diff and an input level;
on Chat the panel level is the input; on Overview it is one of the seven cards, moved with tab, shift+tab or a click,
and up and down act on that card). In a small terminal the cards show in pages. Markdown renders through a parser into
styled lines. Approving from the list or the task view takes two keys: `a` opens a y/n prompt that shows the gate's file. `b` opens a one-row picker
of the stages a paused, blocked or failed task can go back to. `D` in the list opens an overlay with the decisions of
every task, newest first, which left and right filter to one task. It reads the inboxes on each poll, and only while it
is open. `v` switches the task list between the flat list and the dependency graph, whose lines come from the function
behind `fac graph --deps`. In the graph, `space`, a click on the row's marker and `z` collapse and expand the tasks that
wait only for one task; the collapsed rows are kept in memory, and the selection stays on the task the person picked,
shown as the row that hides it. Default keys live in one table (src/tui/key-bindings.ts). A feature can own its rows,
help sections and handlers in a module of its own, with its state in a hook, and the table places them. The table's
scopes are the dashboard list, its prompt, its gate questions with their text input and send prompt, each task view focus
level, the approve prompt, the stage picker, the new-task form's typed and pick-one steps, the graph, the decisions and
the help.
`fac` merges `~/.config/fac/keybindings.yml` over it at start and stops on an invalid file; the dispatcher, the footer, the ?
overlay and `fac keys` read the merged set.
Every screen sizes itself from the terminal's columns and rows through one layout module and re-lays out on
resize. The dashboard's list takes 40% of the rows, or more to hold the running tasks and the queue heading, and leaves
the detail at least 10; a divider between them moves by mouse or key, and its ratio is saved. Below 24 rows only the
list shows. `src/tui/layout/` describes the same arrangement as data: a tree of splits, tabs and panes per screen, where a
pane names a widget from a fixed catalog that holds each view's minimum size. It validates a tree and computes a box
for each pane and divider; no screen draws from it yet. Mouse mode (SGR reporting, on by default, `M` or `tui.mouse` turns it off) scrolls the pane under the
pointer and maps clicks through a hit-test model built from the same layout; links render as OSC 8 hyperlinks.
Reporting is switched off on every exit path and while a child process owns the terminal.
The task view's stage row uses only characters that ordinary monospace fonts have: a divider separates neighbors
with the same fill, and a change of fill marks every other boundary. `tui.powerline` (off by default) joins the
stages with powerline arrows instead. It is a setting because a program cannot ask the terminal which glyphs its
font has.
`tui.palette` picks the colors: `truecolor` (default) is the palette the web dashboard shares, and `terminal` draws
with the terminal's ANSI colors and default foreground, so the TUI follows the user's theme.
Spawning $EDITOR or an interactive agent: unmount Ink, setRawMode(false), spawnSync with stdio inherit, remount.
Status line shows the last action result or error until the next one or esc. The dashboard keeps one line above it for the web
dashboard: the URL of a live `fac web` server as a hyperlink, or the command that starts one.

## Web dashboard (src/web/, web/)

`fac web [--port <n>] [--no-open]` serves a read-only dashboard on 127.0.0.1 only, on a free port unless `--port`
names one, and opens it in the browser. The server answers GET only: the TaskView list of `fac status --json`, a
dashboard shape with one row per task (stage strip, persona, PR link, gate questions, the next command), one task's
detail, and a Server-Sent Events stream that names tasks whose state, inbox or run logs changed. It reads task state
only through FactoryAppApi. `.factory/web.json` records the running server so a second `fac web`, the TUI and the
skill find it; the file goes away when the server stops.

The page is React with TanStack Query and Table, built by Vite into dist/web-ui. Briefs render as markdown with raw
HTML kept as text. The API types are shared with the page, and the page's own typecheck rejects any import that
reaches Node built-ins.

A task's detail opens with its stage times: the timeline and the bar rules of the TUI's Stage times card, computed by
the server and fetched again every second while a run is in progress.

## Testing

vitest, colocated `*.spec.ts`. Use real git in temp dirs (`fs.mkdtempSync(os.tmpdir())`) and real files. A fake
AgentRunner (src/testing/fake-runner.ts, scripted turn texts + files to write) is acceptable because the real
runners call paid LLM CLIs. Runner parsing is tested with recorded NDJSON fixtures. Inject RuntimeEnv for time/ids.
`pnpm typecheck` and `pnpm test` must both pass.
