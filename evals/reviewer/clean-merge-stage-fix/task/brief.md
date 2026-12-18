# Follow-ups from the merge stage fix: fetch errors and new commits after a manual merge

# Follow-ups from the merge stage fix for pull requests merged by hand (e890f0d)

Findings left open by the push review. Each needs a test.

1. medium, `defaults/factory.yaml` and `.factory/factory.yaml`, merge stage: `git fetch origin "$merged_head" || true` hides a failed fetch, and `git merge-base --is-ancestor` then reports a missing commit (exit 128) as "merged without the later commits". Fix: drop `|| true` so the stage fails with git's error; push the branch to origin in the two MERGED tests, and add a test whose merged head exists only on origin.
2. medium, same files, pr stage: when a merged pull request lacks later commits, the merge stage sends the task to build, but the pr stage sees the merged pull request as existing and opens none, so the loop repeats. Fix: count only an OPEN pull request as existing and otherwise run `gh pr create`; add a pr-stage test with prState MERGED that expects `pr create`, and reword the merge message to match.

pnpm check and pnpm build must pass.
