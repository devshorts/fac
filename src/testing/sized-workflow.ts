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
  structure: 'structure-reviewer',
  review: 'reviewer',
  ci: 'ci-shepherd',
} as const;

export type SizedPersonaStage = keyof typeof PERSONA_STAGES;

const VERDICT_STAGES: ReadonlySet<string> = new Set(['structure', 'review', 'ci']);
const IF_NEEDED_STAGES: ReadonlySet<string> = new Set(['plan', 'synthesize', 'design']);

/** Task-folder files a stage's persona declares in `writes`, with the content each scripted run writes. */
const STAGE_FILES: Partial<Record<string, Record<string, string>>> = {
  structure: { 'structure.md': '# Structure review\n## Findings\nNone.' },
  review: { 'review.md': '# Review\n## Findings\nNone.' },
};

export interface SizedRunsSpec {
  /** Intake's text; default 'Brief written.' */
  intake?: string;
  /** plan-review's text; default 'Critique written.' */
  planReview?: string;
  /** Executed persona stages in order. */
  stages: readonly SizedPersonaStage[];
}

function stageText(stage: SizedPersonaStage, spec: SizedRunsSpec): string {
  if (stage === 'intake') {
    return spec.intake ?? 'Brief written.';
  }
  if (stage === 'plan-review') {
    return spec.planReview ?? 'Critique written.';
  }
  if (VERDICT_STAGES.has(stage)) {
    return `${stage} done.\nVERDICT: PASS`;
  }
  if (IF_NEEDED_STAGES.has(stage)) {
    return `${stage} done.\nNEEDS_HUMAN: NO`;
  }

  return `${stage} done.`;
}

/** A 13-stage workflow with stage-level sizes, gates and a skipUnless; its personas write nothing but structure.md and review.md. */
export const SizedWorkflow = {
  STAGES: [
    'intake',
    'plan',
    'plan-review',
    'synthesize',
    'design',
    'build',
    'structure',
    'review',
    'pr',
    'ci',
    'merge',
    'deploy',
    'cleanup',
  ] as const,

  input(): WorkflowInput {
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
        {
          name: 'structure',
          description: 'Structure',
          persona: 'structure-reviewer',
          onFail: 'build',
          maxLoops: 1,
          sizes: ['medium', 'large'],
        },
        { name: 'review', description: 'Review', persona: 'reviewer', onFail: 'build' },
        { name: 'pr', description: 'Open PR', run: 'true' },
        { name: 'ci', description: 'CI', persona: 'ci-shepherd' },
        { name: 'merge', description: 'Merge', run: 'true' },
        { name: 'deploy', description: 'Deploy', run: 'true' },
        { name: 'cleanup', description: 'Clean up', action: 'cleanup' },
      ],
    };
  },

  personas(): PersonaInput[] {
    return Object.entries(PERSONA_STAGES).map(([stage, name]) => ({
      name,
      description: `Runs ${stage}`,
      prompt: `You run ${stage}.`,
      verdict: VERDICT_STAGES.has(stage),
      writes: Object.keys(STAGE_FILES[stage] ?? {}),
    }));
  },

  /** One scripted run per executed persona stage, with the VERDICT or NEEDS_HUMAN line its stage needs to pass on. */
  runs(spec: SizedRunsSpec): ScriptedRun[] {
    return spec.stages.map(stage => ({
      turns: [{ text: stageText(stage, spec), files: STAGE_FILES[stage] }],
    }));
  },
};
