import { describe, expect, it } from 'vitest';

import type { Persona, PersonaStage } from '../../config/schema.js';
import type { TaskFamily } from '../../tasks/task-family.js';
import type { PromptInput } from '../engine-contracts.js';

import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { feedbackOfPrompt } from './prompt-feedback.js';
import { buildPrompt, buildResumeMessage } from './prompt.js';

const TASK_DIR = '/repo/.factory/tasks/T-001';
const WORKTREE = '/repo/.factory/worktrees/T-001';
const SIZE_CAP = { file: 'plan.md', maxLines: 600, splitFiles: ['rest.md'] };

function stage(overrides: Partial<PersonaStage> = {}): PersonaStage {
  return {
    name: 'plan',
    description: 'Write the plan',
    gate: 'auto',
    gateByRisk: false,
    scoresRisk: false,
    persona: 'planner',
    maxLoops: 2,
    conflictLoops: 2,
    ...overrides,
  };
}

function promptInput(
  overrides: { persona?: Partial<Persona> } & Partial<Omit<PromptInput, 'persona'>> = {}
): PromptInput {
  const { persona, ...rest } = overrides;

  return {
    persona: EngineFixtures.persona(persona),
    stage: stage(),
    task: EngineFixtures.task(),
    taskDir: TASK_DIR,
    worktree: WORKTREE,
    readsPresent: new Map(),
    config: { contextDocs: [], localNotes: new Map() },
    env: {},
    gateFile: 'gate.json',
    ...rest,
  };
}

describe('buildPrompt systemPrompt', () => {
  it('is the persona prompt when there is no local note', () => {
    expect(buildPrompt(promptInput()).systemPrompt).toBe('You plan.');
  });

  it('appends the local note for the persona', () => {
    const config = { contextDocs: [], localNotes: new Map([['planner', 'Prefer pnpm.']]) };

    const { systemPrompt } = buildPrompt(promptInput({ config }));

    expect(systemPrompt.startsWith('You plan.')).toBe(true);
    expect(systemPrompt).toContain('Prefer pnpm.');
  });

  it('ignores local notes for other personas', () => {
    const config = { contextDocs: [], localNotes: new Map([['builder', 'Build note']]) };

    expect(buildPrompt(promptInput({ config })).systemPrompt).toBe('You plan.');
  });
});

describe('buildPrompt firstMessage', () => {
  const cases: Array<{ name: string; input: PromptInput; contains: string[]; excludes?: string[] }> = [
    {
      name: 'task facts',
      input: promptInput(),
      contains: ['T-001', 'Add login', 'factory/T-001-add-login', WORKTREE, TASK_DIR, 'Write the plan'],
      excludes: [
        'VERDICT',
        'NEEDS_HUMAN',
        '## Inputs',
        '## Outputs',
        '## Feedback',
        '## Context',
        '## Environment',
        'gate.json',
        '- Size:',
      ],
    },
    {
      name: 'a scope review with the notes, the folder and the files it leaves out',
      input: promptInput({
        scopeReview: { folder: 'a/b', notes: '- Use integer cents.\n', leftOut: ['pr-description.md'] },
      }),
      contains: [
        '## Scope review\n\nYou review the folder a/b for this task. Its owners ask you to apply these notes:',
        '\n\n- Use integer cents.\n\n',
        'Judge only the changes under a/b/. Do not write pr-description.md.\n',
        'Name any other task-folder file you write like notes.a+b.md.',
      ],
    },
    {
      name: 'a scope review that leaves out no file',
      input: promptInput({ scopeReview: { folder: 'a', notes: 'Check it.', leftOut: [] } }),
      contains: ['Judge only the changes under a/.\n'],
      excludes: ['Do not write'],
    },
    {
      name: 'size from a signal',
      input: promptInput({ task: EngineFixtures.task({ size: { value: 'medium', source: 'signal' } }) }),
      contains: ['- Size: medium\n'],
    },
    {
      name: 'size fixed by --size',
      input: promptInput({ task: EngineFixtures.task({ size: { value: 'small', source: 'given' } }) }),
      contains: ['- Size: small (fixed by --size)'],
    },
    {
      name: 'inputs with absolute paths and missing markers',
      input: promptInput({
        persona: { reads: ['brief.md', 'plan.md'] },
        readsPresent: new Map([
          ['brief.md', true],
          ['plan.md', false],
        ]),
      }),
      contains: [`- ${TASK_DIR}/brief.md\n`, `- ${TASK_DIR}/plan.md (not yet written)`],
      excludes: ['brief.md (not yet written)'],
    },
    {
      name: 'reads absent from the map count as not yet written',
      input: promptInput({ persona: { reads: ['design.md'] } }),
      contains: [`${TASK_DIR}/design.md (not yet written)`],
    },
    {
      name: 'outputs with absolute paths and the check notice',
      input: promptInput({ persona: { writes: ['plan.md'] } }),
      contains: ['Write these files; they are checked after you finish', `- ${TASK_DIR}/plan.md`],
    },
    {
      name: 'captureTo note',
      input: promptInput({ persona: { captureTo: 'plan-review.md' } }),
      contains: [`${TASK_DIR}/plan-review.md`],
    },
    {
      name: 'planned size for the persona that writes the capped file',
      input: promptInput({ persona: { writes: ['plan.md'] }, sizeCap: SIZE_CAP }),
      contains: [
        '## Planned size',
        `State the planned size in ${TASK_DIR}/plan.md`,
        '`PLANNED_LINES: <n>`',
        'The cap is 600 production lines',
        'writing rest.md',
      ],
      excludes: ['PLANNED_FILES'],
    },
    {
      name: 'planned size for the persona whose final message becomes the capped file',
      input: promptInput({ persona: { captureTo: 'plan.md' }, sizeCap: SIZE_CAP }),
      contains: ['## Planned size'],
    },
    {
      name: 'no planned size for a persona that does not write the capped file',
      input: promptInput({ persona: { writes: ['notes.md'] }, sizeCap: SIZE_CAP }),
      contains: [],
      excludes: ['## Planned size', 'PLANNED_LINES'],
    },
    {
      name: 'no planned size without a cap',
      input: promptInput({ persona: { writes: ['plan.md'] } }),
      contains: [],
      excludes: ['## Planned size'],
    },
    {
      name: 'verdict instruction',
      input: promptInput({ persona: { verdict: true } }),
      contains: ['VERDICT: PASS', 'VERDICT: FAIL'],
      excludes: ['NEEDS_HUMAN'],
    },
    {
      name: 'needs human instruction for if-needed gate',
      input: promptInput({ stage: stage({ gate: 'if-needed' }) }),
      contains: ['NEEDS_HUMAN: YES', 'NEEDS_HUMAN: NO'],
      excludes: ['VERDICT'],
    },
    {
      name: 'no needs human instruction for human gate',
      input: promptInput({ stage: stage({ gate: 'human' }) }),
      contains: [],
      excludes: ['NEEDS_HUMAN'],
    },
    {
      name: 'FAC facts',
      input: promptInput({ env: { FAC_TASK_ID: 'T-001', FAC_VAR_DEPLOY: 'make deploy' } }),
      contains: ['FAC_TASK_ID=T-001', 'FAC_VAR_DEPLOY=make deploy'],
    },
    {
      name: 'context docs',
      input: promptInput({
        config: {
          contextDocs: [{ name: 'architecture.md', content: 'Hexagonal layout.' }],
          localNotes: new Map(),
        },
      }),
      contains: ['architecture.md', 'Hexagonal layout.'],
    },
    {
      name: 'feedback block',
      input: promptInput({ feedback: 'Split the migration into two steps.' }),
      contains: ['## Feedback', 'Split the migration into two steps.'],
    },
    {
      name: 'blank feedback is omitted',
      input: promptInput({ feedback: '   ' }),
      contains: [],
      excludes: ['## Feedback'],
    },
  ];

  it.each(cases)('$name', ({ input, contains, excludes = [] }) => {
    const { firstMessage } = buildPrompt(input);

    for (const text of contains) {
      expect(firstMessage).toContain(text);
    }

    for (const text of excludes) {
      expect(firstMessage).not.toContain(text);
    }
  });

  it('is unchanged for a task without a parent', () => {
    const input = promptInput({ persona: { reads: ['brief.md'] }, env: { FAC_TASK_ID: 'T-001' } });

    expect(buildPrompt(input).firstMessage).toBe(`## Task

- Task: T-001 Add login
- Stage: plan (Write the plan)
- Branch: factory/T-001-add-login
- Worktree (your working directory): ${WORKTREE}
- Task folder: ${TASK_DIR}

## Inputs

Read these files before you start:

- ${TASK_DIR}/brief.md (not yet written)

## Environment

- FAC_TASK_ID=T-001
`);
  });

  it('names the parent, the siblings and their order', () => {
    const family: TaskFamily = {
      parent: { id: 'T-001', title: 'Add billing' },
      siblings: [
        { id: 'T-003', title: 'Add export', status: 'done', branch: 'factory/T-003-add-export' },
        { id: 'T-004', title: 'Add refunds', status: 'running', branch: 'factory/T-004-add-refunds' },
        { id: 'T-006', title: 'Add taxes', status: 'ready', branch: 'factory/T-006-add-taxes' },
      ],
      before: ['T-003', 'T-004'],
      after: ['T-006'],
    };

    const { firstMessage } = buildPrompt(promptInput({ family, env: { FAC_TASK_ID: 'T-005' } }));

    expect(firstMessage).toContain(`- Task folder: ${TASK_DIR}

## Related tasks

This task is a part of T-001 Add billing.
The other parts, as they were when this run started:

- T-003 Add export (status done, branch factory/T-003-add-export)
- T-004 Add refunds (status running, branch factory/T-004-add-refunds)
- T-006 Add taxes (status ready, branch factory/T-006-add-taxes)

Directly before this task: T-003, T-004
Directly after this task: T-006

Leave the work of the other parts to them: do not repeat, change or undo it.

## Environment`);
  });

  it('says none without siblings', () => {
    const family: TaskFamily = { parent: { id: 'T-001' }, siblings: [], before: [], after: [] };

    const { firstMessage } = buildPrompt(promptInput({ family }));

    expect(firstMessage).toContain(`## Related tasks

This task is a part of T-001 (its title is no longer available).
The other parts, as they were when this run started:

- none

Directly before this task: none
Directly after this task: none
`);
  });

  it.each(['human', 'if-needed'] as const)('asks for gate.json on a %s stage', gate => {
    const { firstMessage } = buildPrompt(promptInput({ stage: stage({ gate }) }));

    for (const text of [
      '## Gate questions',
      `${TASK_DIR}/gate.json`,
      'interface GateQuestions',
      'preview?: string;',
      '" (Recommended)"',
      '`plan`',
    ]) {
      expect(firstMessage).toContain(text);
    }
    expect(firstMessage).toContain('"stage": "plan"');
  });

  it('asks an if-needed persona for gate.json only with NEEDS_HUMAN: YES', () => {
    const { firstMessage } = buildPrompt(promptInput({ stage: stage({ gate: 'if-needed' }) }));

    expect(firstMessage).toContain(`Whenever you end with \`NEEDS_HUMAN: YES\`, also write ${TASK_DIR}/gate.json.`);
  });

  it('names the given gate file everywhere', () => {
    const { firstMessage } = buildPrompt(promptInput({ stage: stage({ gate: 'human' }), gateFile: 'gate.salt.json' }));

    expect(firstMessage).toContain(`Before you finish, write ${TASK_DIR}/gate.salt.json.`);
    expect(firstMessage).toContain('gate.salt.json is for tools');
    expect(firstMessage).toContain('Any earlier gate.salt.json is deleted');
    expect(firstMessage).not.toContain('gate.json');
  });

  it('places the static context docs before the per-task sections for prefix caching', () => {
    const { firstMessage } = buildPrompt(
      promptInput({
        config: {
          contextDocs: [{ name: 'repo.md', content: 'Repo facts.' }],
          localNotes: new Map(),
        },
        env: { FAC_TASK_ID: 'T-001' },
      })
    );

    expect(firstMessage.indexOf('## Context')).toBe(0);
    expect(firstMessage.indexOf('## Context')).toBeLessThan(firstMessage.indexOf('## Task'));
  });

  it('places the gate questions right after the signals', () => {
    const { firstMessage } = buildPrompt(
      promptInput({ stage: stage({ gate: 'if-needed' }), env: { FAC_TASK_ID: 'T-001' } })
    );

    const order = ['## Signals', '## Gate questions', '## Environment'].map(heading => firstMessage.indexOf(heading));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('tells only a stage with proposesSplit how to propose a split', () => {
    const { firstMessage } = buildPrompt(
      promptInput({ stage: { ...stage({ gate: 'if-needed' }), proposesSplit: true } })
    );

    for (const text of [
      '## Proposed split',
      `${TASK_DIR}/split.json`,
      'interface SplitProposal',
      '"briefFile": "split-session-store.md"',
      'deleted before this run',
      'fac stops the task for approval itself',
    ]) {
      expect(firstMessage).toContain(text);
    }
    expect(firstMessage).toMatch(/^\p{ASCII}*$/u);
    expect(buildPrompt(promptInput({ stage: stage({ gate: 'if-needed' }) })).firstMessage).not.toContain('split.json');
  });

  it('is ASCII markdown with the feedback last', () => {
    const input = promptInput({
      stage: stage({ gate: 'if-needed' }),
      persona: { reads: ['brief.md'], writes: ['plan.md'], verdict: true },
      env: { FAC_TASK_ID: 'T-001' },
      feedback: 'Do better.',
    });

    const { firstMessage } = buildPrompt(input);

    expect(firstMessage).toMatch(/^\p{ASCII}*$/u);
    expect(firstMessage.trimEnd().endsWith('Do better.')).toBe(true);
  });
});

describe('buildResumeMessage', () => {
  it('sends only feedback on an auto stage without repeating static context or task metadata', () => {
    const message = buildResumeMessage({
      stage: stage({ gate: 'auto' }),
      taskDir: TASK_DIR,
      gateFile: 'gate.json',
      feedback: 'Trim section 2.',
    });

    expect(feedbackOfPrompt(message)).toBe('Trim section 2.');
    expect(message).not.toContain('## Context');
    expect(message).not.toContain('## Task');
    expect(message).not.toContain('gate.json');
    expect(message).not.toContain('split.json');
  });

  it('reminds a gated or splitting stage to rewrite deleted gate and split files', () => {
    const message = buildResumeMessage({
      stage: { ...stage({ gate: 'if-needed' }), proposesSplit: true },
      taskDir: TASK_DIR,
      gateFile: 'gate.salt.json',
      feedback: 'Use two tasks.',
    });

    expect(message).toContain(`${TASK_DIR}/gate.salt.json`);
    expect(message).toContain('NEEDS_HUMAN: YES');
    expect(message).toContain(`${TASK_DIR}/split.json`);
    expect(feedbackOfPrompt(message)).toBe('Use two tasks.');
  });

  it('falls back to a short revision line when feedback is blank', () => {
    const message = buildResumeMessage({
      stage: stage({ gate: 'auto' }),
      taskDir: TASK_DIR,
      gateFile: 'gate.json',
      feedback: '   ',
    });

    expect(message).toContain('Revise your previous output');
  });
});
