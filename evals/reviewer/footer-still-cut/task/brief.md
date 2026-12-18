# Shorten the dashboard footer's `split-narrow` label so a 120-column footer is not cut

## Problem
The terminal dashboard's default key footer is 124 characters long. `KeyFooter` (src/tui/help-overlay.tsx) cuts it to the terminal width, so a 120-column terminal shows `</>/= list he` instead of `</>/= list height`. Anyone on a 120-column terminal sees a truncated hint.

## Scope
In: shorten the `split-narrow` footer label from `list height` to `height`; update the expected footers in the two key-binding specs; add an app-level test for the 120-column footer.
Out: any change to the key's description, help overlay text, `KeyFooter` truncation logic, or layout. The task title mentions stacking the task list above the detail pane; the body of the request does not ask for that, so this task does not do it.

## Acceptance criteria
1. The `split-narrow` binding's footer label in src/tui/key-bindings.ts is `height` (at most six characters).
2. The default dashboard footer drops 5 characters from the `list height` to `height` change; its total length is not fixed here, because a separate task cuts the footer to four hints.
3. src/tui/key-bindings.spec.ts and src/tui/key-binding-set.spec.ts expect `</>/= height` and pass.
4. A new app-level test renders the dashboard at 120 columns and asserts the footer row ends with `</>/= height`.
5. That new test fails against the old `list height` label.
6. `pnpm check && pnpm build` passes.

## Relevant code
- src/tui/key-bindings.ts:825-829: `split-narrow` binding whose footer label changes.
- src/tui/help-overlay.tsx: `KeyFooter`, which truncates to terminal width (unchanged).
- src/tui/key-bindings.spec.ts:116,393 and src/tui/key-binding-set.spec.ts:117,129: expected footers that mention `list height`.
- src/tui/app.spec.tsx:293 ("shows the short list footer", 120 columns via `TuiHarness`) or another app-level spec: place for the new test.

## Assumptions
- The title says "stack the task list above the detail pane", but the only follow-up item in the body is the footer label; I follow the body. Veto if the layout change is wanted.
- The label is `height`, as the request suggests.
- Size: small. It is a one-line label change plus spec updates and one test, with obvious tests.

## Original request
# Follow-ups from T-040: Dashboard: stack the task list above the detail pane

# Follow-ups

1. medium - src/tui/key-bindings.ts:825 (the `split-narrow` binding's footer label): the terminal dashboard's default key footer is 124 characters long, and `KeyFooter` in src/tui/help-overlay.tsx cuts it to the terminal width. A 120-column terminal therefore ends with `</>/= list he` instead of `</>/= list height`. Fix: shorten the label to at most six characters, such as `height`, which makes the footer 119 characters. Update the expected footers in src/tui/key-bindings.spec.ts and src/tui/key-binding-set.spec.ts, and add an app-level test that the footer row at 120 columns ends with the whole label.
