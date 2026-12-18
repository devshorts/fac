# fac web: hover a stage-time bar segment for what that run did and why

## Problem

The Stage times card in `fac web` draws one bar segment per run, shaded per run and yellow after a send-back, but says nothing about a segment beyond its colour. To learn why build ran 13 times, a person has to read the run logs.

## Desired behaviour

Hovering (or focusing, for keyboard users) a run segment shows a tooltip for that run:

- run number within the stage, start and end time, duration
- runner, model and effort; cost and token counts when known
- outcome: passed, failed, rebase conflict, error, skipped, stopped, still running
- why the run happened: first run; sent back by <stage> with its reason (e.g. review findings, a failed check, a rebase conflict with its conflicting files); a conflict fix; an escalation step; a resume or a person's reply
- for a failed run, the failure reason; for a skipped run, the skip reason

The tooltip uses data fac already records on the task and its runs; when a field is missing it is left out, not shown as blank.

## Constraints

- Only the web dashboard; the TUI card stays as it is.
- Keep the bar layout and colours unchanged.
