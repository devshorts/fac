# Follow-ups from T-080: a reply at a gate must rerun the stage, not skip it

## Problem
`StageExecutor.execute` (`src/engine/driver-stage-executor.ts:86`) calls `stageSkipReason` before every run of a stage,
including the run that delivers a human's reply at the stage's gate. A persona can change the task's size with a
`SIZE:` signal unless the user gave the size. Example: a stage has `gate: human` and `sizes: [medium, large]`, and the
task has no given size. The persona reports `SIZE: SMALL`, and the task waits at the gate. The human runs `fac reply`.
The stage no longer fits the size, so fac records it as skipped and moves the task on. The persona never sees the reply,
and the task passes the gate without `fac approve`. Both stage forms are affected: `persona:` and `personas:`. The bug
was found by reading the code and is not yet reproduced.

## Scope
In:
- Compute the skip reason only when `run.revision === undefined`: a stage that waits at its gate has already been chosen
  to run.
- A failing driver spec first (red), then the fix (green), for each stage form: single `persona:` and `personas:`.

Out:
- Changes to `stageSkipReason`, `skipWhen`/`skipUnless` semantics, or the size-signal handling.
- The other follow-ups of T-080, if any.
- Changes to how a reply picks personas or sessions (`roundEntries`, `persona`).

## Acceptance criteria
1. A driver spec for a single-persona gated stage (`gate: human`, `sizes: [medium, large]`, no given size): the persona
   reports `SIZE: SMALL`, the task waits at the gate, a reply arrives, and the stage runs again in the same persona
   session and waits at the gate again. It fails on the current code and passes after the fix.
2. The same spec for a stage with `personas:` (several personas), with the same outcome.
3. In both specs, no skip is recorded for the stage after the reply, and the task does not advance without approval.
4. A first run of a stage (`revision === undefined`) still skips when the size, conflict fix, `skipWhen` or `skipUnless`
   says so; the existing `stage-skip.spec.ts` and driver specs pass unchanged.
5. `pnpm check && pnpm build` passes.

## Relevant code
- `src/engine/driver-stage-executor.ts`: `execute` holds the skip check to change.
- `src/engine/stage-skip.ts`: `stageSkipReason`, the check that wrongly fires on a reply.
- `src/engine/driver-stage-run.ts`: `StageRun.revision`, set only for a reply at a gate.
- `src/engine/driver-sizing.spec.ts`, `src/engine/driver-persona-group-gates.spec.ts`, `src/engine/driver.spec.ts`:
  candidate homes and examples for the new specs (size signals, group gates, replies).
- `src/testing/fake-runner.ts`: fakes the persona CLI so a spec can emit `SIZE: SMALL`.

## Assumptions
- Size: small. The fix is a one-line condition in one file, plus two specs; no contract changes.
- `revision !== undefined` exactly identifies a rerun delivered by a reply at a gate, as the `StageRun` doc comment says.
- Skip conditions other than size (conflict fix, `skipWhen`, `skipUnless`) are also not re-evaluated on a reply; the
  request fixes this for all of them by gating the whole check, and that is acceptable.
- The new specs go in whichever existing driver spec file fits best (likely `driver-sizing.spec.ts` or
  `driver-persona-group-gates.spec.ts`), following that file's harness.

## Original request
# Follow-ups from T-080: Gates, replies and skipUnless on a stage with several personas

# Follow-ups

1. **medium** -- `src/engine/driver-stage-executor.ts:85`: a reply at a gate can skip the stage instead of running it again.

   Problem: `StageExecutor.execute` calls `stageSkipReason` before every run of a stage, including the run that delivers a
   human's reply. A persona can change the task's size with a `SIZE:` signal unless the user gave the size. Example: a stage
   has `gate: human` and `sizes: [medium, large]`, and the task has no given size. The persona reports `SIZE: SMALL` and the
   task waits at the gate. The human sends `fac reply`. The stage no longer fits the size, so fac records it as skipped and
   moves the task to the next stage. The persona never sees the reply, and the task passes the gate without `fac approve`.
   This affects stages with one persona (`persona:`) and with several (`personas:`). It was found by reading the code, so
   reproduce it first with a failing spec.

   Fix: compute the skip reason only when `run.revision === undefined`, since a stage that waits at its gate has already been
   chosen to run. Add a driver spec for each stage form: the persona reports `SIZE: SMALL` at a gated stage with
   `sizes: [medium, large]`, the human replies, and the stage runs again in the same session and waits at the gate.
