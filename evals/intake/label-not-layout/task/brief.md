# Follow-ups from T-040: Dashboard: stack the task list above the detail pane

# Follow-ups

1. medium - src/tui/key-bindings.ts:825 (the `split-narrow` binding's footer label): the terminal dashboard's default key footer is 124 characters long, and `KeyFooter` in src/tui/help-overlay.tsx cuts it to the terminal width. A 120-column terminal therefore ends with `</>/= list he` instead of `</>/= list height`. Fix: shorten the label to at most six characters, such as `height`, which makes the footer 119 characters. Update the expected footers in src/tui/key-bindings.spec.ts and src/tui/key-binding-set.spec.ts, and add an app-level test that the footer row at 120 columns ends with the whole label.
