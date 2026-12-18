# Plan: Show a task's time per stage in the web detail panel

## Approach

The server already has everything the TUI card reads, so `buildTaskDetailResponse` calls the existing
`buildStageTimeline` (src/views/stage-timeline.ts) and sends the result as `timeline`. The panel gets a full-width
"Stage times" card, first in the body as on the TUI Overview. Card rules that are not drawing (a run's color, setup
joined to the next run, "2 runs, sent back once", the working/waiting heading) sit inside the TUI today. They move
unchanged to `src/views/stage-bars.ts`, and both clients call them.

The heading's current-stage time comes from the existing `currentStageElapsedMs(task, now)` in
src/views/task-stats.ts, which already leaves out the time a task was paused, so no new clock code is needed.

To make the running number grow, the panel refetches the detail every second while the timeline can grow. The server
then stays the only place that computes times. Building the timeline in the browser was rejected: it needs the config,
whose `personas` is a `Map` that does not survive JSON, and it would use a second clock.

## Assumptions

- **Base commit.** This worktree is at d44b5cb (#33), which lacks the timeline and the TUI card: driver.log shows the
  fetch of origin/main failed (SSH signing refused). This plan is written against local `main` at 0e90856. Step 1
  handles it.
- **"No TUI changes"** means no visible change. Moving the shared rules out of `stage-bars-view.ts` is allowed and
  beats a second copy; its spec must pass unedited.
- **Polling**: 1 s for any unfinished task with a run, so the waiting time grows too. TanStack Query pauses it in a
  hidden tab. A separate timeline endpoint was rejected as more API for little gain on a local server.
- **Wall time leaves the Session card line.** It sums runs, counts parallel runs twice and the open run as zero, so it
  would contradict the new heading. Runs and tokens stay.
- **The table's "In stage" column stays.** It measures clock time since the current visit began; the card shows
  working time over all visits, as the TUI does.
- **Narrow panel**: the cost column hides below 560px of card width; the heading keeps the total cost.
- **No runs yet**: every stage shows `-` and there is no legend, as in the TUI.

## Contracts

```ts
// src/views/stage-bars.ts (new; bodies move from src/tui/task-view/stage-bars-view.ts and overview-cards.ts)
import type { PaletteColor } from './palette.js';
import type { StageAgentTiming, StageRunTiming, StageTimeline, StageTiming } from './stage-timeline.js';

export type BarTone = Extract<PaletteColor, 'cyan' | 'green' | 'greenDark' | 'red' | 'yellow'>;

/** A piece of a bar: one run, with the setup that led to it. */
export interface BarSegment {
  readonly ms: number;
  readonly tone: BarTone;
}

/** Follows the cost of a stage while one of its runs is in progress: a run reports its cost when it ends. */
export const STILL_COUNTING = '+';

export declare function runSegments(runs: readonly StageRunTiming[]): BarSegment[];
/** One segment, or none when the agent never ran. */
export declare function agentSegments(agent: StageAgentTiming): BarSegment[];
/** A run of the stage is in progress. */
export declare function isStillCounting(stage: StageTiming): boolean;
/** "2 runs, sent back once"; undefined when there is nothing to say. Leaves out the current stage's run count. */
export declare function stageRemark(stage: StageTiming): string | undefined;
/** "3 runs, 1.2M in, 12.3K out, 950 cache read"; undefined unless the stage is current and has a run. */
export declare function currentStageDetail(stage: StageTiming): string | undefined;
/** "1m10s working, 30s waiting, cost $1.20". */
export declare function timelineSummary(timeline: StageTimeline): string;
```

```ts
// src/web/web-api-contracts.ts: TaskDetailResponse gains one required field; all others stay
  /** Where the time went, as of this response. */
  timeline: StageTimeline;

// src/web/web-server.ts: WebServerOptions gains one required field
  /** The clock that open runs and waiting time are measured with. */
  env: Pick<RuntimeEnv, 'now'>;

// src/web/task-detail-response.ts
// before: buildTaskDetailResponse(app: FactoryAppApi, logs: RunLogCaches, view: TaskView): TaskDetailResponse
export interface TaskDetailInput {
  readonly view: TaskView;
  readonly now: Date;
}
export declare function buildTaskDetailResponse(
  app: FactoryAppApi,
  logs: RunLogCaches,
  input: TaskDetailInput
): TaskDetailResponse;
```

Callers to change. `buildTaskDetailResponse`: web-server.ts and task-detail-response.spec.ts (7 calls).
`startWebServer`: web-session.ts (passes `host.env`), web-server.spec.ts (5 calls) and web/src/testing/dashboard-page.tsx.

```tsx
// web/src/detail-card.tsx (new; `Card` moved out of task-detail-panel.tsx, plus subtitle)
export interface DetailCardProps {
  title: string;
  /** Muted, beside the h3 and outside it. */
  subtitle?: string;
  /** Shown instead of the children; undefined: show the children. */
  empty: string | undefined;
  children?: ReactNode;
}
export declare function DetailCard(props: DetailCardProps): ReactNode;

// web/src/stage-times-card.tsx (new)
export declare function StageTimesCard(props: { timeline: StageTimeline }): ReactNode;

// web/src/detail-poll.ts (new)
/** 1000 while the task is unfinished and has a run, else false. */
export declare function detailPollMs(detail: TaskDetailResponse | undefined): number | false;
```

Test support:

```ts
// src/testing/web-fixture.ts
/** Puts the task in `build` under a live driver: a finished 60 s synthesize run, then an open build run. Returns the open run's start. */
startBuild(taskId: string): Date;

// web/src/testing/dashboard-page.tsx: DashboardPageOptions gains
/** The server's clock; defaults to the fixture's. */
env?: Pick<RuntimeEnv, 'now'>;
```

## Files

- `src/views/stage-bars.ts`, `src/views/stage-bars.spec.ts`: new, shared bar rules and their spec.
- `src/tui/task-view/stage-bars-view.ts`, `src/tui/task-view/overview-cards.ts`: import the moved rules; same output.
- `src/web/web-api-contracts.ts`, `task-detail-response.ts`, `web-server.ts`, `web-session.ts`: `timeline` and the clock.
- `web/src/detail-card.tsx`, `web/src/stage-times-card.tsx`, `web/src/detail-poll.ts`: new, with specs for the last two.
- `web/src/task-detail-panel.tsx`: the new card first, polling, no wall time in the Session line.
- `web/src/styles.css`: stage times table, bars, legend, container query.
- `src/testing/web-fixture.ts`, `web/src/testing/dashboard-page.tsx`: the test support above.
- `src/web/task-detail-response.spec.ts`, `src/web/web-server.spec.ts`, `web/src/task-detail-panel.spec.tsx`: new
  signatures and cases.
- `docs/PLAN.md`: one sentence on the card in "Web dashboard".

## Estimate

About 340 added lines of production code, some 90 of them moved. One pull request.

## Steps

1. Check that `src/views/stage-timeline.ts` exists. fac retries the move to origin/main before each stage. If the file
   is missing, run `git merge --ff-only main` (the branch has no commits, and local `main` has the file), then
   `pnpm install --frozen-lockfile`. Report this in the final message. Do not rebuild the timeline.
2. Add `stage-bars.ts` and its spec. Switch the two TUI files to it and delete their copies: `runSegments`, `runTone`,
   `agentBarTone`, `runCountLabel`, `stageRemark`, `STILL_COUNTING`, the `Segment` type, the text in `detailRows` and the
   subtitle in `stageTimesCard`. `stage-bars-view.spec.ts` and `app-stage-times.spec.tsx` pass unedited.
3. Add `env` to `WebServerOptions`, change `buildTaskDetailResponse`, and set
   `timeline: buildStageTimeline({ view, config: taskConfig, events, now })`. The route passes `options.env.now()`. Update
   every caller listed under Contracts.
4. Extract `DetailCard`, then build `StageTimesCard` with `subtitle={timelineSummary(timeline)}`. It renders
   `<table className="stage-times">` inside `.table-scroll`, with visually hidden column headers:
   - One row per stage: name, `formatDuration(wallMs)` or `-`, `costLabel` plus `STILL_COUNTING`, bar, remark. The
     current row has `aria-current="step"`. Name classes are `stage-done`, `stage-future` and `stage-current text-cyan`.
   - Under the current stage: a `currentStageDetail` row, then one indented row per agent with its time, bar and state.
   - A bar is an `aria-hidden` flex box whose width is `wallMs / longest stage wallMs` in percent. Each segment is a
     `<span className={`fill-${tone}`}>` with `flexGrow: ms` and a 3px minimum width, so short runs stay visible.
     Gaps between runs are not drawn.
   - Once a stage has run, a legend with the TUI's words: one shade per run, after a send-back, running.
5. Add the CSS from palette variables only. Undo the global row pointer inside `.stage-times`, let remarks wrap, and hide
   `.stage-cost` below 560px with a container query on the card.
6. Put the card first in `DetailCards`. Pass
   `refetchInterval: query => detailPollMs(query.state.data)` in `useTaskDetail`. Drop wall time from `statsLine`.
7. Update `docs/PLAN.md`, then run the checks.

## Test plan

Write first and see fail: the three marked (red).

| Criterion | File: test | Setup and action | Expected |
| --- | --- | --- | --- |
| One shared model | `task-detail-response.spec.ts`: "times each stage up to now" (red) | `FakeFactoryApp`, live task, `RunTimes` runs: plan 0-60 s, synthesize open from 70 s; `now` at 100 s | `wallMs` 60000 and 30000; `workingMs` 90000; `waitingMs` 10000 |
| Right workflow | same file: extend the onboard case | existing setup | timeline stages follow the onboarding workflow |
| Live growth | `task-detail-panel.spec.tsx`: "grows the running stage's time" (red) | `SettableClockEnv` as `env`, `startBuild('T-002')`, clock at start + 30 s, select, then start + 90 s with no server event | build row goes from `30s` to `1m30s`; heading from `1m30s working` to `2m30s working`; `waitFor` timeout 3 s |
| Chart per stage | `stage-times-card.spec.tsx`: "draws one segment per run" (red) | `buildStageTimeline` over `TastingWorkflow` runs with a send-back and an open run | segment classes per stage: greenDark, yellow or cyan as the rules say; longest bar is 100% wide |
| Repeated stages | same file: "says how often a stage ran and sent the task back" | same timeline | `2 runs` and `sent back once` |
| Current stage and agents | same file: "lists the agents of the current stage" | taste stage with salt done, heat running | agent rows with times and states; `aria-current` on taste only |
| Cost | same file: "marks the cost of a stage still running" | runs with `costUsd` | `$0.25+` for the running stage, `-` where none is reported |
| No runs yet | same file: "shows - for every stage before the first run" | no runs | `-` in each row, no segments, no legend |
| Polling rule | `detail-poll.spec.ts`: one `it.each` | running, at a gate, done, cancelled, no runs, undefined | 1000, 1000, then false |
| Shared rules | `stage-bars.spec.ts` | setup before a run, send-back, failed agent, one and many send-backs | segments and texts match the TUI spec's values |
| TUI unchanged | `stage-bars-view.spec.ts`, `app-stage-times.spec.tsx`, `overview-cards.spec.ts` | unedited | pass |

Also put `Stage times` first in `SECTION_TITLES` in `task-detail-panel.spec.tsx`. Look at the built page once, wide and
at about 400px: jsdom does not check layout or the container query.

Checks: `pnpm check` (format, lint, knip, typecheck with both web tsconfigs, tests) and `pnpm build`.

## Risks

- **Stale base.** If origin stays unreachable, the pr stage's push will fail too, and a person must unlock the SSH key.
  After a manual fast-forward, `FAC_BASE_REF` still names d44b5cb, so reviewers should diff against `main`.
- **Polling cost.** Each poll reads the task's files and inbox; run logs are cached. If it shows up, raise the interval
  in `detailPollMs`.
- **Import boundary.** `web/tsconfig.json` rejects any import that reaches `node:*`. The imports of the timeline and of
  the modules it uses directly show none; `pnpm typecheck` confirms the whole graph.
- No one-way doors: the API change adds a field, and the server and page ship together.

