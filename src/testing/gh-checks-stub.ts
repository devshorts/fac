import fs from 'node:fs';
import path from 'node:path';

import { RECORD_CALL, RecordingProgramStub } from './recording-program-stub.js';

const CI = { workflowDatabaseId: 457237518, workflowName: 'ci' };

/** One entry of `gh run list --json workflowDatabaseId,workflowName,conclusion,headSha,url`. */
export interface GhRun {
  workflowDatabaseId: number;
  workflowName: string;
  conclusion: string;
  headSha: string;
  url: string;
}

export interface GhChecksAnswers {
  /** Newest first. */
  runs?: readonly GhRun[];
  workflows?: ReadonlyArray<{ id: number; state: string }>;
  /** The newest commit on the branch. */
  commit?: string;
  /** Head branches of the pull requests of that commit. */
  headBranches?: readonly string[];
}

const SCRIPT = `#!/bin/sh
dir="$(dirname "$0")"
${RECORD_CALL}
answer() {
  if [ ! -e "$dir/$1" ]; then echo "gh: could not connect" >&2; exit 1; fi
  cat "$dir/$1"
}
case "$1 $2" in
  "run list") if [ -e "$dir/hangs" ]; then sleep 60; fi; answer runs ;;
  "workflow list") answer workflows ;;
  "api "*"/pulls") answer headBranches ;;
  "api "*) answer commit ;;
esac
`;

/** A `gh` that answers the calls which read a branch's checks; a call with no answer exits 1. */
export class GhChecksStub extends RecordingProgramStub {
  static create(answers: GhChecksAnswers): GhChecksStub {
    const stub = new GhChecksStub('gh');
    stub.writeScript(SCRIPT);
    stub.answer(answers);

    return stub;
  }

  /** A run of the ci workflow at a commit made of `digit`. */
  static run(conclusion: string, digit: string, workflow: Partial<GhRun> = {}): GhRun {
    const url = `https://github.com/acme/app/actions/runs/${digit}`;

    return { ...CI, conclusion, headSha: digit.repeat(40), url, ...workflow };
  }

  answer({ runs, workflows, commit, headBranches }: GhChecksAnswers): void {
    const files = {
      runs: runs === undefined ? undefined : JSON.stringify(runs),
      workflows: workflows === undefined ? undefined : JSON.stringify(workflows),
      commit,
      headBranches: headBranches?.join('\n'),
    };

    for (const [name, content] of Object.entries(files)) {
      if (content !== undefined) {
        fs.writeFileSync(path.join(this.binDir, name), `${content}\n`);
      }
    }
  }

  /** `run list` never answers from now on. */
  hang(): void {
    fs.writeFileSync(path.join(this.binDir, 'hangs'), '');
  }
}
