import fs from 'node:fs';
import path from 'node:path';

import type { PersonaStage } from '../config/schema.js';
import type { RunRequest } from '../runners/runner.js';
import type { RunRecord, TaskState } from '../tasks/task-state.js';
import type { ScriptedRun } from './fake-runner.js';
import type { PersonaInput } from './temp-repo.js';

import { DriverHarness } from './driver-harness.js';
import { GhStub } from './gh-stub.js';
import { ShippedDelivery } from './shipped-delivery.js';
import { type SizedPersonaStage, SizedWorkflow } from './sized-workflow.js';

const SHARED_FILE = 'shared.txt';

export interface ConflictFixScenarioOptions {
  /** Files that both the task and other tasks edit; default one, shared.txt. */
  sharedFiles?: readonly string[];
  /** conflictLoops of the pr stage; default the shipped cap. */
  prConflictLoops?: number;
  /** Merged into the builder's persona file. */
  builder?: Partial<PersonaInput>;
  /** Merged into the build stage. */
  build?: Pick<PersonaStage, 'fixWith'>;
}

/**
 * The shipped build, review, pr, ci and merge stages over a real bare origin, with one task whose builder
 * edits the same files as other tasks merged to main.
 */
export class ConflictFixScenario {
  private constructor(
    readonly harness: DriverHarness,
    readonly taskId: string,
    private readonly gh: GhStub,
    private readonly sharedFiles: readonly string[]
  ) {}

  static create(options: ConflictFixScenarioOptions = {}): ConflictFixScenario {
    const { sharedFiles = [SHARED_FILE], prConflictLoops, builder, build } = options;
    const gh = GhStub.create({ prNumber: 7 });
    const workflow = ShippedDelivery.workflow(gh);

    const stages = workflow.stages
      // Without the gate a drive runs to the end.
      .map(stage => (stage.name === 'ci' ? { ...stage, gate: 'auto' as const, gateByRisk: false } : stage))
      .map(stage =>
        stage.name === 'pr' && prConflictLoops !== undefined ? { ...stage, conflictLoops: prConflictLoops } : stage
      )
      .map(stage => (stage.name === 'build' ? { ...stage, ...build } : stage));

    const personas = SizedWorkflow.personas().map(persona =>
      persona.name === 'builder' ? { ...persona, ...builder } : persona
    );

    const harness = DriverHarness.create({
      workflow: { ...workflow, stages },
      personas,
      cliArgv: ShippedDelivery.CLI_ARGV,
    });

    sharedFiles.forEach(file => {
      harness.repo.writeFile(file, 'line one\n');
    });

    harness.repo.commitAll('add shared files');
    harness.repo.addBareOrigin();

    return new ConflictFixScenario(harness, harness.newTask().id, gh, sharedFiles);
  }

  /** How many agent runs `stage` has recorded. */
  static personaRuns(task: TaskState, stage: string): number {
    return task.runs.filter(run => run.stage === stage && run.kind === 'persona').length;
  }

  /** The runs recorded after the first failed run of `stage`. */
  static runsAfterConflict(task: TaskState, stage: string): RunRecord[] {
    const conflict = task.runs.findIndex(run => run.stage === stage && run.exitCode === 1);
    if (conflict < 0) {
      throw new Error(`${task.id} has no failed ${stage} run`);
    }

    return task.runs.slice(conflict + 1);
  }

  /** Merges another task's change to the shared files into origin's main. */
  advanceMain(content: string): void {
    const files = Object.fromEntries(this.sharedFiles.map(file => [file, `${content}\n`]));
    this.harness.repo.advanceOriginMain({ files, message: content });
  }

  /** A builder run that commits the task's change to the shared files. */
  build(): ScriptedRun {
    return {
      turns: [
        {
          text: 'Built.',
          during: ({ cwd }) => {
            this.commitTaskChange(cwd);
          },
        },
      ],
    };
  }

  /** A passing ci run during which another task merges a conflicting change. */
  ciWhileMainAdvances(content: string): ScriptedRun {
    const turns = this.passing('ci').flatMap(run => run.turns);

    return this.whileMainAdvances({ turns }, content);
  }

  /** A builder run that rebases onto origin's main and resolves the conflict. */
  conflictFix(): ScriptedRun {
    return {
      turns: [
        {
          text: 'Resolved.',
          during: ({ cwd }) => {
            this.resolveConflict(cwd);
          },
        },
      ],
    };
  }

  crashedBuild(): ScriptedRun {
    return { turns: [{ text: 'Crashed.' }], exitCode: 2 };
  }

  async dispose(): Promise<void> {
    await this.harness.dispose();
    this.gh.remove();
  }

  drive(): Promise<TaskState> {
    return this.harness.drive(this.taskId);
  }

  /** A builder run that changes nothing, so the conflict stays. */
  idleBuild(): ScriptedRun {
    return { turns: [{ text: 'Nothing done.' }] };
  }

  passing(...stages: SizedPersonaStage[]): ScriptedRun[] {
    return SizedWorkflow.runs({ stages });
  }

  script(...runs: ScriptedRun[]): void {
    this.harness.runner.enqueue(...runs);
  }

  /**
   * Scripts a task that passes its reviews and then conflicts at pr with `other task`, followed by `afterConflict`.
   * The other task merges during the build, because the driver moves an untouched branch to origin's main before it.
   */
  scriptPrConflict(...afterConflict: ScriptedRun[]): void {
    this.script(
      this.whileMainAdvances(this.build(), 'other task'),
      ...this.passing('structure', 'review'),
      ...afterConflict
    );
  }

  private commitTaskChange(cwd: string): void {
    this.writeSharedFiles(cwd, 'task change\n');
    this.git(cwd, 'commit', '-q', '-am', 'task change');
  }

  private git(cwd: string, ...args: string[]): string {
    return this.harness.repo.git('-C', cwd, ...args);
  }

  private rebasesCleanly(cwd: string): boolean {
    try {
      this.git(cwd, 'rebase', 'origin/main');

      return true;
    } catch {
      return false;
    }
  }

  private resolveConflict(cwd: string): void {
    this.git(cwd, 'fetch', '-q', 'origin', 'main');
    if (this.rebasesCleanly(cwd)) {
      throw new Error('expected the task to conflict with origin/main');
    }
    this.writeSharedFiles(cwd, 'both changes\n');
    this.git(cwd, 'add', '-A');
    this.git(cwd, '-c', 'core.editor=true', 'rebase', '--continue');
  }

  private whileMainAdvances(run: ScriptedRun, content: string): ScriptedRun {
    const turns = run.turns.map(turn => ({
      ...turn,
      during: async (request: RunRequest) => {
        await turn.during?.(request);
        this.advanceMain(content);
      },
    }));

    return { ...run, turns };
  }

  private writeSharedFiles(cwd: string, content: string): void {
    for (const file of this.sharedFiles) {
      fs.writeFileSync(path.join(cwd, file), content);
    }
  }
}
