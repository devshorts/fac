# Show a task's time per stage in the web detail panel

User request (2026-12-15): "web ui should show stage time breakdowns, i want to see how long something has been in a stage. flame graph maybe? this can be in the details panel when we click it. same should be visible in tui".

## Problem
To see where a task's time went, the user has to run `fac stats <id>`. The web detail panel shows only total wall time in its Session card, and the TUI shows no per-stage times. The web table has an "In stage" column for the current stage only.

## Wanted
- Web: the detail panel that opens when a task is clicked shows the time spent in each stage as a chart.
- TUI: the same breakdown is visible for a task.
- Both show how long the task has been in its current stage, and that number keeps growing while the stage runs.
- Stages that ran more than once (loops back to build, for example) show it.
- Web, TUI and `fac stats` agree on the numbers: one shared model in src/views, not a calculation per view.

## What exists
- `task.runs` has `stage`, `startedAt`, `endedAt`, `durationMs` and `kind` for every run. Skipped stages have kind `skipped`.
- `taskStats` in src/views/task-stats.ts sums wall time per stage, and `TaskDetailResponse` already carries it as `stats`.
- `runWallMs` returns undefined for a run in progress, so `taskStats` counts the current run as zero. The current stage needs its live time added.
- `inStageText` in web/src/task-row-view.ts computes time in the current stage for the web table.

## For the design
- The user suggested a flame graph, with "maybe". Runs are sequential and do not nest, so also draw a timeline: one row per stage with a bar per run, which shows order and loops, beside the total per stage. Show both forms on the boards and let the user choose.
- Real tasks sit idle for hours. T-034 ran for about 50 minutes spread over more than 12 hours, so bars on a plain clock axis would be too thin to read. Decide how idle gaps are drawn.
- Cover narrow terminals, and a task with no runs yet.

## Not specified by the user
- Whether time spent waiting (at a gate, paused, failed or queued) counts as time in the stage, or is shown apart from agent time.
- Where it goes in the TUI: the task view, the dashboard detail pane, or both.

## Order
Starts after T-042 (web bottom panel) and T-040 (TUI dashboard layout), because both change the panes this goes into.

Update the specs. pnpm check and pnpm build must pass.

## Scope change (2026-12-16)

The TUI half is done: the task view's Overview tab has a Stage times card (#66), drawn from a timeline model in src/views. This task is now the web detail panel only.
- Use the same timeline model as the TUI card, so web, TUI and `fac stats` agree; do not compute the times again.
- Match the TUI card's choices: one row per stage with a bar per run, a shade per run, a color for runs after a send-back and for the running one, and the working and waiting split in the heading. Gaps between runs are not drawn to scale.
- Show the cost per stage when the panel has room, as T-120 adds to the TUI card.
- The open design questions above are settled by the TUI card. Ask nothing unless the web panel needs something the card does not have.
- No TUI changes.
