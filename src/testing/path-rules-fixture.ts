import fs from 'node:fs';
import path from 'node:path';
import { onTestFinished } from 'vitest';
import YAML from 'yaml';

import type { TaskState } from '../tasks/task-state.js';
import type { PersonaInput, WorkflowInput } from './temp-repo.js';

import { DriverHarness } from './driver-harness.js';
import { requiredValue } from './required-value.js';

const FAIL_FILE = 'merge-failure';
const MERGED_FILE = 'merged';
const WORKFLOW_FILE = '.factory/factory.yaml';

/** Fails once with the text of FAIL_FILE when a test left one; otherwise notes the merge. */
const MERGE = `
if [ -e "$FAC_TASK_DIR/${FAIL_FILE}" ]; then
  cat "$FAC_TASK_DIR/${FAIL_FILE}" >&2
  rm "$FAC_TASK_DIR/${FAIL_FILE}"
  exit 1
fi
echo merged >> "$FAC_TASK_DIR/${MERGED_FILE}"
`;

const PERSONAS: PersonaInput[] = [
  { name: 'builder', description: 'Builds', prompt: 'You build.', permissions: 'full' },
];

/** What the builder does to the task worktree before it commits. */
export interface BuilderChange {
  files?: Readonly<Record<string, string>>;
  remove?: readonly string[];
  /** Old path -> new path. */
  rename?: Readonly<Record<string, string>>;
  /** Task-folder file name -> content. */
  taskFiles?: Record<string, string>;
  /** Leaves the change out of any commit. */
  uncommitted?: true;
}

export interface PathRulesFixtureInput {
  /** Absent: the workflow has no pathRules. */
  needsHuman?: readonly string[];
  /** Committed on main before the task starts. */
  files?: Record<string, string>;
}

/**
 * build (persona) -> ci (gate auto) -> merge (enforcesPathRules, onFail build) over a bare origin, with one task. The
 * running test removes it when it ends.
 */
export class PathRulesFixture {
  readonly h: DriverHarness;
  readonly taskId: string;

  constructor({ needsHuman, files = {} }: PathRulesFixtureInput) {
    this.h = DriverHarness.create({ workflow: PathRulesFixture.workflow(needsHuman), personas: PERSONAS });
    onTestFinished(() => this.h.dispose());

    const { repo } = this.h;
    repo.commitIn(repo.root, { files: { 'src/index.ts': 'export {};\n', ...files }, message: 'add files' });
    repo.addBareOrigin();
    this.taskId = this.h.newTask().id;
  }

  private static workflow(needsHuman: readonly string[] | undefined): WorkflowInput {
    return {
      ...(needsHuman === undefined ? {} : { pathRules: { 'needs-human': [...needsHuman] } }),
      stages: [
        { name: 'build', description: 'Build', persona: 'builder' },
        { name: 'ci', description: 'Watch CI', run: 'true', gate: 'auto' },
        { name: 'merge', description: 'Merge', run: MERGE, onFail: 'build', enforcesPathRules: true },
      ],
    };
  }

  approve(): void {
    this.h.app.approve(this.taskId, 'cli');
  }

  /** Queues a builder run that makes the change and commits it. */
  build(change: BuilderChange): void {
    this.h.runner.enqueue({
      turns: [
        {
          text: 'Built.',
          files: change.taskFiles,
          during: ({ cwd }) => {
            this.change(cwd, change);
          },
        },
      ],
    });
  }

  /** The blob id of `file` at the task worktree's HEAD. */
  committedBlob(file: string): string {
    return this.h.worktreeGit(this.h.task(this.taskId), 'rev-parse', `HEAD:${file}`);
  }

  drive(): Promise<TaskState> {
    return this.h.drive(this.taskId);
  }

  driverLog(): string {
    return fs.readFileSync(this.h.repo.paths.driverLogFile(this.taskId), 'utf8');
  }

  /** The next merge run prints `output` and fails. */
  failNextMerge(output: string): void {
    this.h.store.writeTaskFile(this.taskId, FAIL_FILE, output);
  }

  /** The first message of the latest agent run. */
  lastPrompt(): string {
    return requiredValue(this.h.runner.runs.at(-1), 'agent run').request.firstMessage;
  }

  /** How many times the merge stage merged the task. */
  mergeCount(): number {
    const lines = this.h.taskFile(this.taskId, MERGED_FILE)?.trim().split('\n');

    return lines?.length ?? 0;
  }

  /** factory.yaml of this workflow with other entries, by path as TempRepo.commitIn takes it. */
  workflowFile(needsHuman: readonly string[]): Record<string, string> {
    return { [WORKFLOW_FILE]: YAML.stringify(PathRulesFixture.workflow(needsHuman)) };
  }

  private change(cwd: string, { files = {}, remove = [], rename = {}, uncommitted }: BuilderChange): void {
    const { repo } = this.h;

    for (const file of remove) {
      fs.rmSync(path.join(cwd, file));
    }

    for (const [from, to] of Object.entries(rename)) {
      repo.gitIn(cwd, 'mv', from, to);
    }
    if (uncommitted === undefined) {
      repo.commitIn(cwd, { files: { ...files }, message: 'task change' });

      return;
    }

    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
      fs.writeFileSync(path.join(cwd, name), content);
    }
  }
}
