import fs from 'node:fs';
import path from 'node:path';

import type { PullRequestState } from '../github/pull-request-service.js';

import { shellQuoteWords } from '../process/shell-quote.js';
import { RECORD_CALL, RecordingProgramStub } from './recording-program-stub.js';

export interface GhStubOptions {
  /** When set, `pr view` prints "<prNumber> <prState>", or "<prState> <prBase> <prHeadOid>" when asked for headRefOid among other fields, or the head of the branch on origin when asked for headRefOid alone, or "<prState> <url>" when asked for url, and exits 0; otherwise it reports no PR as gh does and exits 1. */
  prNumber?: number;
  /** PR number by branch, for `pr view` of either; a branch without one gets prNumber. */
  prNumbers?: Record<string, number>;
  /** State `pr view` reports for the PR; defaults to OPEN. */
  prState?: PullRequestState;
  /** Base branch `pr view` reports when asked for headRefOid; defaults to main. */
  prBase?: string;
  /** Head commit `pr view` reports when asked for headRefOid; defaults to none. */
  prHeadOid?: string;
  /** `pr view` prints this text, or "could not view" for true, to stderr and exits 1, whatever prNumber says. */
  failPrView?: string | true;
  /** Replaces what a successful `pr view` prints. */
  prViewOutput?: string;
  /** What `pr view --json body` prints; defaults to nothing. */
  prBody?: string;
  /** When true, `pr close` prints an error and exits 1. */
  failPrClose?: boolean;
  /** When true, `pr edit` prints an error and exits 1. */
  failPrEdit?: boolean;
  /** `stack link` prints this text to stderr and exits 1. */
  failStackLink?: string;
  /**
   * What `pr checks` without --required reports: 'pass' exits 0, 'fail' exits 1 with a failed check, and
   * 'none' exits 1 as gh does when the PR has no checks. Defaults to 'pass'.
   */
  checks?: 'fail' | 'none' | 'pass';
  /**
   * When true, `pr merge` squashes --match-head-commit into origin's main, and exits 1 when that commit is not the head
   * of the branch on origin. Otherwise it only records the call.
   */
  squashMerges?: boolean;
  stackMergeResult?: 'merged' | 'failed' | 'enqueued';
}

type AllChecksAnswer = 'error' | 'pending';

/** While this file sits next to the stub, `pr merge` exits 1. */
const MERGE_FAILS_FILE = 'merge-fails';

/** Holds how many more `pr merge` calls fail as GitHub does when the base branch moved during the merge. */
const MERGE_RACES_FILE = 'merge-races';

/** One `<state> <mergeable>` line per `pr view --json state,mergeable` answer; the last line repeats. */
const AUTO_MERGE_STATES_FILE = 'auto-merge-states';

/** One base branch per `pr view --json baseRefName` answer; the last line repeats. */
const BASE_BRANCHES_FILE = 'base-branches';

/** Holds the branch that has no pull request yet; `pr create` removes it. */
const NOT_CREATED_FILE = 'not-created';

/** What `pr checks --required` prints, and its exit code in the file beside it. */
const REQUIRED_CHECKS_FILE = 'required-checks';
const REQUIRED_CHECKS_EXIT_FILE = 'required-checks-exit';

/** Holds how many more `pr checks` calls report a pending check. */
const PENDING_CHECKS_FILE = 'pending-checks';

/** One `pending` or `error` per later `pr checks` call without --required, answered before its usual answer. */
const ALL_CHECKS_ANSWERS_FILE = 'all-checks-answers';

/** Holds how many more `pr checks` calls without --required report no checks. */
const NO_CHECKS_FILE = 'no-checks';

/** While this file sits next to the stub, `pr merge --auto` fails as GitHub does when the PR can merge at once. */
const CLEAN_STATUS_FILE = 'clean-status';

/** A script that `pr update-branch` sources before it updates the branch. */
const UPDATE_BRANCH_HOOK_FILE = 'update-branch-hook';

const UPDATE_CONFLICT = 'GraphQL: merge conflict between base and head (updatePullRequestBranch)';

const CLEAN_STATUS = 'GraphQL: Pull request Pull request is in clean status (enablePullRequestAutoMerge)';

const BASE_BRANCH_MODIFIED = 'GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)';

function prViewScript(options: GhStubOptions): string {
  const { failPrView, prBase = 'main', prBody = '', prHeadOid = '', prState = 'OPEN', prViewOutput } = options;
  if (failPrView !== undefined) {
    return `echo "${failPrView === true ? 'could not view' : failPrView}" >&2; exit 1`;
  }
  if (prViewOutput !== undefined) {
    return `echo "${prViewOutput}"`;
  }

  return `case "$3" in
${prNumberCases(options)}
  esac
  case " $* " in *" body "*) printf '%s\\n' ${shellQuoteWords([prBody])}; exit 0 ;; *" baseRefName "*) echo "${prBase}"; exit 0 ;; esac
  case " $* " in *number,baseRefName*) echo "$number ${prBase}" ;; *" headRefOid "*) git ls-remote origin "refs/heads/$3" | cut -f 1 ;; *headRefOid*) echo "${prState} ${prBase} ${prHeadOid}" ;; *state,url*) echo "${prState} https://example.invalid/pr/$number" ;; *) echo "$number ${prState}" ;; esac`;
}

/** Shell cases that set `number` for the branch in $3, or report that it has no pull request. */
function prNumberCases({ prNumber, prNumbers = {} }: GhStubOptions): string {
  const branches = Object.entries(prNumbers).map(
    ([branch, number]) => `    ${branch} | ${number}) number=${number} ;;`
  );

  const others =
    prNumber === undefined
      ? 'echo "no pull requests found for branch \\"$3\\"" >&2; exit 1 ;;'
      : `number=${prNumber} ;;`;

  return [...branches, `    *) ${others}`].join('\n');
}

/** Runs in the caller's checkout as `pr merge <branch> --squash --match-head-commit <sha>`. */
const SQUASH_MERGE = `
    git fetch -q origin || exit 1
    if [ "$6" != "$(git rev-parse "origin/$3")" ]; then echo "head commit does not match" >&2; exit 1; fi
    tree="$(git merge-tree --write-tree origin/main "$6")" || exit 1
    commit="$(git commit-tree "$tree" -p origin/main -m "merge $3")" || exit 1
    git push -q origin "$commit:refs/heads/main" || exit 1`;

/** Runs in the caller's checkout as `pr update-branch <branch> [--rebase]`: merges origin's main into the branch on origin. */
const UPDATE_BRANCH = `
    [ ! -e "$dir/${UPDATE_BRANCH_HOOK_FILE}" ] || . "$dir/${UPDATE_BRANCH_HOOK_FILE}"
    git fetch -q origin || exit 1
    if ! tree="$(git merge-tree --write-tree origin/main "origin/$3")"; then echo "${UPDATE_CONFLICT}" >&2; exit 1; fi
    commit="$(git commit-tree "$tree" -p "origin/$3" -p origin/main -m "Merge main into $3")" || exit 1
    git push -q origin "$commit:refs/heads/$3" || exit 1`;

const PR_CHECKS = {
  error: 'echo "HTTP 502: Bad Gateway" >&2; exit 1',
  fail: "printf 'unit\\tfail\\t3m\\thttps://example.invalid/run/1\\n'; exit 1",
  none: 'echo "no checks reported on the \'$3\' branch" >&2; exit 1',
  pass: "printf 'ci\\tpass\\t3m\\thttps://example.invalid/run/1\\n'",
  pending: "printf 'unit\\tpending\\t0\\t\\n'; exit 8",
};

function stubScript(options: GhStubOptions): string {
  const prView = prViewScript(options);

  const prClose = options.failPrClose === true ? 'echo "could not close" >&2; exit 1' : 'exit 0';

  const prEdit = options.failPrEdit === true ? 'echo "could not edit" >&2; exit 1' : 'exit 0';

  const { failStackLink } = options;
  const stackLink = failStackLink === undefined ? 'echo "Stack linked"' : `echo "${failStackLink}" >&2; exit 1`;
  const prChecks = PR_CHECKS[options.checks ?? 'pass'];

  return `#!/bin/sh
dir="$(dirname "$0")"
${RECORD_CALL}
answer_next() {
  head -n 1 "$1"
  if [ "$(wc -l < "$1")" -gt 1 ]; then
    tail -n +2 "$1" > "$1.next" && mv "$1.next" "$1"
  fi
}
previous=''
for arg in "$@"; do
  if [ "$previous" = "--body-file" ]; then
    mkdir -p "$dir/bodies"
    target="$dir/bodies/$(ls "$dir/bodies" | wc -l | tr -d ' ').md"
    if [ "$arg" = "-" ]; then cat > "$target"; else cat "$arg" > "$target"; fi
  fi
  previous="$arg"
done
case "$1 $2" in
  "pr view")
    if [ "$3" = "$(cat "$dir/${NOT_CREATED_FILE}" 2>/dev/null)" ]; then
      echo "no pull requests found for branch \\"$3\\"" >&2
      exit 1
    fi
    case " $* " in
      *mergeable*) answers="$dir/${AUTO_MERGE_STATES_FILE}" ;;
      *" baseRefName "*) answers="$dir/${BASE_BRANCHES_FILE}" ;;
      *) answers='' ;;
    esac
    if [ -n "$answers" ] && [ -e "$answers" ]; then
      answer_next "$answers"
      exit 0
    fi
    ${prView} ;;
  "pr checks")
    pending="$(cat "$dir/${PENDING_CHECKS_FILE}" 2>/dev/null || echo 0)"
    if [ "$pending" -gt 0 ]; then
      echo $((pending - 1)) > "$dir/${PENDING_CHECKS_FILE}"
      printf 'unit\\tpending\\t0\\t\\n'
      exit 8
    fi
    case " $* " in
      *" --required "*)
        if [ ! -e "$dir/${REQUIRED_CHECKS_FILE}" ]; then
          echo "no required checks reported on the '$3' branch" >&2
          exit 1
        fi
        cat "$dir/${REQUIRED_CHECKS_FILE}"
        exit "$(cat "$dir/${REQUIRED_CHECKS_EXIT_FILE}")"
        ;;
    esac
    if [ -s "$dir/${ALL_CHECKS_ANSWERS_FILE}" ]; then
      answer="$(head -n 1 "$dir/${ALL_CHECKS_ANSWERS_FILE}")"
      tail -n +2 "$dir/${ALL_CHECKS_ANSWERS_FILE}" > "$dir/${ALL_CHECKS_ANSWERS_FILE}.next"
      mv "$dir/${ALL_CHECKS_ANSWERS_FILE}.next" "$dir/${ALL_CHECKS_ANSWERS_FILE}"
      case "$answer" in
        pending) ${PR_CHECKS.pending} ;;
        error) ${PR_CHECKS.error} ;;
      esac
    fi
    empty="$(cat "$dir/${NO_CHECKS_FILE}" 2>/dev/null || echo 0)"
    if [ "$empty" -gt 0 ]; then
      echo $((empty - 1)) > "$dir/${NO_CHECKS_FILE}"
      ${PR_CHECKS.none}
    fi
    ${prChecks} ;;
  "pr create") rm -f "$dir/${NOT_CREATED_FILE}"; echo "https://example.invalid/pr/1" ;;
  "api -X") echo "pending request-id" ;;
  "api "*/merge-async/request-id) echo "${options.stackMergeResult ?? 'failed'} result" ;;
  "pr merge")
    [ ! -e "$dir/${MERGE_FAILS_FILE}" ] || exit 1
    races="$(cat "$dir/${MERGE_RACES_FILE}" 2>/dev/null || echo 0)"
    if [ "$races" -gt 0 ]; then
      echo $((races - 1)) > "$dir/${MERGE_RACES_FILE}"
      echo "${BASE_BRANCH_MODIFIED}" >&2
      exit 1
    fi
    case " $* " in
      *" --auto "*)
        if [ -e "$dir/${CLEAN_STATUS_FILE}" ]; then
          echo "${CLEAN_STATUS}" >&2
          exit 1
        fi
        ;;
    esac
    ${options.stackMergeResult === undefined ? '' : 'echo "GraphQL: This pull request is part of a stack and must be merged using the asynchronous merge REST API." >&2; exit 1'}
    ${options.squashMerges === true ? SQUASH_MERGE : ''}
    ;;
  "pr update-branch") ${UPDATE_BRANCH} ;;
  "pr close") ${prClose} ;;
  "pr edit") ${prEdit} ;;
  "stack link") ${stackLink} ;;
esac
exit 0
`;
}

/**
 * An executable `gh` on a temp PATH dir that records each call's argv, keeps a copy of each --body-file, and
 * answers `pr view`, `pr checks`, `pr merge`, `pr update-branch`, `pr close`, `pr edit` and `stack link` per GhStubOptions.
 */
export class GhStub extends RecordingProgramStub {
  static create(options: GhStubOptions = {}): GhStub {
    const stub = new GhStub('gh');
    stub.update(options);

    return stub;
  }

  /**
   * Answers the next `pr checks` calls without --required in turn, before their usual answer: 'pending' reports a
   * pending check and exits 8, and 'error' prints an API error and exits 1.
   */
  allChecksAnswers(answers: readonly AllChecksAnswer[]): void {
    fs.writeFileSync(path.join(this.binDir, ALL_CHECKS_ANSWERS_FILE), `${answers.join('\n')}\n`);
  }

  /** Answers successive `pr view --json state,mergeable` calls with these lines; the last one repeats. */
  autoMergeStates(states: readonly string[]): void {
    fs.writeFileSync(path.join(this.binDir, AUTO_MERGE_STATES_FILE), `${states.join('\n')}\n`);
  }

  /** Answers successive `pr view --json baseRefName` calls with these branches; the last one repeats. */
  baseBranches(branches: readonly string[]): void {
    fs.writeFileSync(path.join(this.binDir, BASE_BRANCHES_FILE), `${branches.join('\n')}\n`);
  }

  /** The content of each --body-file passed to gh, or of its stdin for `-`, in call order. */
  bodies(): string[] {
    const dir = path.join(this.binDir, 'bodies');
    if (!fs.existsSync(dir)) {
      return [];
    }
    const count = fs.readdirSync(dir).length;

    return Array.from({ length: count }, (_, index) => fs.readFileSync(path.join(dir, `${index}.md`), 'utf8'));
  }

  /** Makes every later `pr merge` exit 1. */
  failMerges(): void {
    fs.writeFileSync(path.join(this.binDir, MERGE_FAILS_FILE), '');
  }

  /** Makes `pr view` find no pull request for `branch` until `pr create` runs. */
  hidePullRequestUntilCreated(branch: string): void {
    fs.writeFileSync(path.join(this.binDir, NOT_CREATED_FILE), branch);
  }

  /** Makes the next `count` calls of `pr checks` without --required report no checks, before their usual answer. */
  noChecks(count: number): void {
    fs.writeFileSync(path.join(this.binDir, NO_CHECKS_FILE), String(count));
  }

  /** Puts a `sleep` that runs `command` and does not wait ahead of the real one on the stub's PATH. */
  onSleep(command: string): void {
    const sleep = path.join(this.binDir, 'sleep');
    fs.writeFileSync(sleep, `#!/bin/sh\n${command}\n`);
    fs.chmodSync(sleep, 0o755);
  }

  /**
   * Runs `command` in the caller's checkout, with $dir set to the stub dir, at the start of each `pr update-branch`, e.g.
   * to move origin's main or set the checks of the new head; its `exit` ends the gh call.
   */
  onUpdateBranch(command: string): void {
    fs.writeFileSync(path.join(this.binDir, UPDATE_BRANCH_HOOK_FILE), `${command}\n`);
  }

  /** Makes the next `count` calls of `pr checks` report a pending check, before their usual answer. */
  pendingChecks(count: number): void {
    fs.writeFileSync(path.join(this.binDir, PENDING_CHECKS_FILE), String(count));
  }

  /** Makes the next `count` calls of `pr merge` fail because the base branch moved. */
  raceMerges(count: number): void {
    fs.writeFileSync(path.join(this.binDir, MERGE_RACES_FILE), String(count));
  }

  /** Makes every later `pr merge --auto` fail because the PR can merge at once. */
  refuseAutoMerge(): void {
    fs.writeFileSync(path.join(this.binDir, CLEAN_STATUS_FILE), '');
  }

  /** Makes `pr checks --required` print `output` and exit with `exitCode`, as gh does: 0 passed, 1 failed, 8 pending. */
  requiredChecks(input: { output: string; exitCode: number }): void {
    fs.writeFileSync(path.join(this.binDir, REQUIRED_CHECKS_FILE), `${input.output}\n`);
    fs.writeFileSync(path.join(this.binDir, REQUIRED_CHECKS_EXIT_FILE), String(input.exitCode));
  }

  /** Puts a `sleep` that returns at once ahead of the real one on the stub's PATH. */
  skipSleeps(): void {
    this.onSleep('exit 0');
  }

  /** Rewrites the script so later calls answer per `options`; the call log is kept. */
  update(options: GhStubOptions): void {
    this.writeScript(stubScript(options));
  }
}
