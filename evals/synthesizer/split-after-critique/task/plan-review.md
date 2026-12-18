# Plan review

## Findings

1. **Medium: the estimate of 480 production lines is not credible, and the plan skips the split the brief asks for.**
   - Evidence: brief.md Assumptions say "likely over 600 lines" and propose a split. The plan's Files section touches about 40 files:
     - store, driver, start policy, queue service and canceller;
     - 3 CLI files, 5 view files, 4 TUI files and 3 web files;
     - 3 docs, 2 YAML files and the fake app.
   - Several steps are large on their own: a new `TaskLinkIndex` and a `viewOf` signature change, the `settle` plumbing through `TaskStore`, `TaskRecord` and the driver, a new `fac queue` section, and the web contract. The plan also adds a `fac delete` refusal and a `fac queue after` message rewrite.
   - The repo's rule (project memory "fac split choice") is one PR under about 600 added core lines, otherwise two or three in order.
   - Fix: re-estimate by file. Then split into the brief's suggested parts:
     - Part 1: schema flag, `awaiting_tasks`, `settle`, driver, start policy and slot accounting, with specs 3 to 6.
     - Part 2: resume refusal and override, plus status, queue, TUI and web display.
     - Part 3: cancel notification and the `delete` refusal.
   - Each part must leave main working. Part 1 alone must still show the status and the waiting ids in `fac status`, or `awaiting_tasks` is an invisible state.

2. **Medium: `needsYou` for a waiting task whose dependency is cancelled is placed where it will be stale or undefined.**
   - Evidence: plan step 6 and the Contracts say "needsYou is also true when ... waitsForCancelled is not empty" and that `TaskEntry` omits the two new fields.
   - In `src/engine/task-entry-cache.ts:14`, `TaskEntry` already omits `needsYou`, `stale` and `children`, so `needsYou` is computed outside the cache. That is fine only if the rule is applied after the `TaskLinkIndex` join.
   - The plan does not say where. The fake app computes `needsYou` from status alone (`src/testing/fake-factory-app.ts:109`), and the plan gives it a second code path.
   - Fix: name the single function that computes `needsYou`, with a signature that takes `TaskLinks`. State that the fake app calls it too, rather than duplicating the rule.

3. **Medium: `settle` runs a callback inside the state lock and relies on a comment to keep it safe.**
   - Evidence: the `SettleState` doc says "Must not call the store"; `save` already holds `stateLock`, and the callback is given `this.list()`.
   - This breaks the repo's own principle of enforcing invariants with types. A future caller that calls `store.load` or `store.save` inside the callback re-enters the lock.
   - Fix: add a dedicated store method, for example `settleDependencyWait(taskId, decide: (task, tasks) => TaskState)`, with its own spec. Alternatively, mirror `editDependencies`. Do not widen `save` and `TaskRecord.replace` for every caller to serve one.

4. **Medium: the "dependency added after start" rule refuses the edit instead of making the task wait, and it changes every caller of `addDependency`.**
   - Evidence: brief.md scope says the guarantee holds "including dependencies added after it started". The plan's late-dependency assumption refuses additions once the task is "running or awaiting_gate" at the last wait stage, or past it.
   - The invariant (no early finish) does hold. But `fac queue after`, the TUI and the web now raise a new error, and `src/cli/queue-commands.ts:125-134` still says "it has already started, so it keeps going".
   - A task that failed or was paused mid-`merge`, after the PR merged, passes `isPastDependencyWait` as false. It accepts the dependency and then waits to re-run an already-landed merge.
   - Fix:
     - Record this as an explicit question to the user, as with cancel.
     - Make `isPastDependencyWait` also treat a task whose current wait stage has a run record of kind `run` (for example `runs.some(run => run.stage === task.stage && run.kind !== 'skipped')`) as past. Status alone is not reliable.
     - Add a test for a `failed` task at the wait stage.

5. **Medium: the cancel question is flagged but not made answerable.**
   - Evidence: the plan's first Assumption says "Question for the user" but gives the user no concrete choice or consequence.
   - The brief requires the plan to put the question to the user and to keep today's release behaviour until it is answered. The plan then builds its refusal and notification features on the default (started dependents keep the dependency, and queued ones are released).
   - The default is also inconsistent for the user. A queued B is released and can start; a started B waits forever for a person.
   - Fix: restate the question at the top of the plan as a two-option block with the one-line effect on each of criteria 9 and 5. Say plainly that the plan's behaviour for started dependents is already today's (`dropDependency(taskId, 'queued')` in `src/engine/task-canceller.ts:162`). Say also that only the delete refusal and the notification text are new.

6. **Low: the delete refusal (step 9) and the `startedWaiters` / `workflowOf` dependencies are scope beyond brief.md.**
   - Evidence: brief criteria 1 to 11 and the Out list. `deleteTask` today calls `dropDependency(taskId, 'open')` (`src/engine/factory-app.ts:281`), which does release a started waiter.
   - Today's behaviour is arguably a bug that this change makes visible. If it is kept, it needs its own spec in `file-task-store` or the app spec.
   - Fix: keep it, but list it in the brief-deviation notes and put it in the cancel part (Part 3). The test plan covers it only inside a `task-canceller.spec.ts` line.

7. **Low: the web surface and `skill/SKILL.md` are not in the brief.**
   - Evidence: the brief names `fac status`, `fac queue` and the TUI. The plan adds `src/web/task-row.ts`, `web-api-contracts.ts` and `web/src/task-row-view.ts`.
   - Required `TaskView` fields do reach the web, so a status word there is the minimum. A new `waitingLabel` or contract change is not required.
   - Fix: limit the web change to the status word and tone that the `Record<TaskStatus, ...>` compile errors force. Drop other web changes and the contract edits.

8. **Low: a resume of a paused-before-first-run task is newly refused, and the wording of the Assumption on "no stage sets it" contradicts criterion 2.**
   - Evidence: plan step 7 refuses for `runs.length === 0` regardless of status, so `paused` with zero runs is also refused. The brief's criterion 8 covers only a queued task.
   - Criterion 2 says behaviour is unchanged where no stage sets the flag.
   - Fix: restrict the refusal to `isQueued(task)` and drop the extra case, or record it as a deliberate extension in the plan. Add a spec showing a paused task with zero runs still resumes.

9. **Low: the test table maps tests to the wrong criteria.**
   - Evidence: "pauses and cancels a waiting task" is listed under criterion 5. The "waits after the gate" row is listed under criterion 3, though neither the gate nor the cancel is part of those criteria.
   - The concurrency claim in the Approach ("either seen by the check, or added after the stage began and refused") has no test of the interleaving. `file-task-store.spec.ts` only checks that `settle` sees on-disk `dependsOn`.
   - Fix: relabel the rows. Add one `task-queue-service.spec.ts` case that adds the dependency between the settle write and the stage run, using the harness's store directly. State that the interleaving cannot be driven deterministically, so the test checks the two orders.

10. **Low: TUI and web action availability by status is not checked.**
    - Evidence: plan step 2 relies on exhaustive `Record<TaskStatus, ...>` compile errors.
    - Key availability is usually written as conditionals such as `status === 'paused'`. The compiler will not flag those, so `r`, `p` and `c` on a waiting task could be silently wrong.
    - Fix: grep for status conditionals in `src/tui` and `src/web`. List the ones the plan changes. Add a `key-actions.spec.ts` case for `awaiting_tasks`.

## Verdict
Ship after the listed fixes: split it per finding 1, move the lock-held callback into a dedicated store method (3), and put the late-dependency and cancel questions to the user (4, 5).

FINDINGS: YES
