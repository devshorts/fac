import type { ScriptedRun } from './fake-runner.js';
import type { PersonaInput, WorkflowInput } from './temp-repo.js';

/** Persona stage name -> persona name, in workflow order. */
const PERSONA_STAGES = {
  intake: 'intake',
  plan: 'planner',
  'plan-review': 'plan-critic',
  synthesize: 'synthesizer',
  design: 'designer',
  build: 'builder',
  review: 'reviewer',
  ci: 'ci-shepherd',
} as const;

export type SizedPersonaStage = keyof typeof PERSONA_STAGES;

const VERDICT_STAGES: ReadonlySet<string> = new Set(['review', 'ci']);
const IF_NEEDED_STAGES: ReadonlySet<string> = new Set(['plan', 'synthesize', 'design']);

export interface SizedRunsSpec {
  /** Intake's text; default 'Brief written.' */
  intake?: string;
  /** plan-review's text; default 'Critique written.' */
  planReview?: string;
  /** Executed persona stages in order. */
  stages: readonly SizedPersonaStage[];
}

/** The shipped 12-stage workflow shape (stage names, sizes, gates, skipUnless) with personas that write nothing. */
export class SizedWorkflow {
  static readonly STAGES = [
    'intake', 'plan', 'plan-review', 'synthesize', 'design', 'build', 'review', 'pr', 'ci', 'merge', 'deploy', 'cleanup',
  ] as const;

  static input(): WorkflowInput {
    return {
      stages: [
        { name: 'intake', description: 'Intake', persona: 'intake' },
        { name: 'plan', description: 'Plan', persona: 'planner', gate: 'if-needed', sizes: ['medium', 'large'] },
        { name: 'plan-review', description: 'Critique', persona: 'plan-critic', sizes: ['large'] },
        {
          name: 'synthesize',
          description: 'Synthesize',
          persona: 'synthesizer',
          gate: 'if-needed',
          sizes: ['large'],
          skipUnless: { stage: 'plan-review', signal: 'FINDINGS' },
        },
        { name: 'design', description: 'Design', persona: 'designer', gate: 'if-needed', sizes: ['large'] },
        { name: 'build', description: 'Build', persona: 'builder' },
        { name: 'review', description: 'Review', persona: 'reviewer', onFail: 'build' },
        { name: 'pr', description: 'Open PR', run: 'true' },
        { name: 'ci', description: 'CI', persona: 'ci-shepherd' },
        { name: 'merge', description: 'Merge', run: 'true' },
        { name: 'deploy', description: 'Deploy', run: 'true' },
        { name: 'cleanup', description: 'Clean up', action: 'cleanup' },
      ],
    };
  }

  static personas(): PersonaInput[] {
    return Object.entries(PERSONA_STAGES).map(([stage, name]) => ({
      name,
      description: `Runs ${stage}`,
      prompt: `You run ${stage}.`,
      verdict: VERDICT_STAGES.has(stage),
    }));
  }

  /** One scripted run per executed persona stage, with the VERDICT or NEEDS_HUMAN line its stage needs to pass on. */
  static runs(spec: SizedRunsSpec): ScriptedRun[] {
    return spec.stages.map((stage) => ({ turns: [{ text: SizedWorkflow.text(stage, spec) }] }));
  }

  private static text(stage: SizedPersonaStage, spec: SizedRunsSpec): string {
    if (stage === 'intake') return spec.intake ?? 'Brief written.';
    if (stage === 'plan-review') return spec.planReview ?? 'Critique written.';
    if (VERDICT_STAGES.has(stage)) return `${stage} done.\nVERDICT: PASS`;
    if (IF_NEEDED_STAGES.has(stage)) return `${stage} done.\nNEEDS_HUMAN: NO`;
    return `${stage} done.`;
  }
}
