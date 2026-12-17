import { describe, expect, it } from 'vitest';

import { stringContaining, stringMatching } from '../testing/asymmetric-matchers.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import {
  BOARDS_NOT_PUBLISHED,
  classifyPreview,
  describeGateProblem,
  describeMarkdownFiles,
  GATE_QUESTIONS_CONTRACT,
  GATE_QUESTIONS_EXAMPLE,
  GateAnswersSchema,
  gateFileFor,
  gateMarkdownFiles,
  type GateQuestion,
  type GateQuestions,
  GateQuestionsSchema,
  hasUnpublishedBoards,
  markdownOnlyMessage,
  mergeGateQuestions,
  optionBoard,
  readGateQuestions,
  stageMarkdownFiles,
} from './gate-questions.js';

function option(label: string): { label: string; description: string } {
  return { label, description: `About ${label}.` };
}

function question(overrides: Partial<GateQuestion> = {}): GateQuestion {
  return {
    id: 'session-store',
    header: 'Store',
    question: 'Which session store should we use?',
    multiSelect: false,
    options: [option('Redis (Recommended)'), option('Postgres')],
    ...overrides,
  };
}

function gate(overrides: Partial<GateQuestions> = {}): GateQuestions {
  return { stage: 'synthesize', summary: 'Pick the store.', questions: [question()], ...overrides };
}

function numbered(count: number): GateQuestion[] {
  return Array.from({ length: count }, (_, index) => question({ id: `q-${index}` }));
}

describe('GateQuestionsSchema', () => {
  const rejected: Array<[string, unknown]> = [
    ['5 questions', gate({ questions: numbered(5) })],
    ['5 questions merged from one persona', gate({ questions: numbered(5), mergedFrom: ['salt'] })],
    ['9 questions merged from two personas', gate({ questions: numbered(9), mergedFrom: ['salt', 'heat'] })],
    ['an empty mergedFrom', gate({ mergedFrom: [] })],
    ['1 option', gate({ questions: [question({ options: [option('Redis (Recommended)')] })] })],
    [
      '5 options',
      gate({
        questions: [
          question({ options: [option('A (Recommended)'), option('B'), option('C'), option('D'), option('E')] }),
        ],
      }),
    ],
    ['duplicate ids', gate({ questions: [question(), question()] })],
    ['a non-kebab-case id', gate({ questions: [question({ id: 'Session_Store' })] })],
    ['a 13-character header', gate({ questions: [question({ header: 'ThirteenChars' })] })],
    ['a question without "?"', gate({ questions: [question({ question: 'Pick a store.' })] })],
    [
      'a first label without the suffix',
      gate({ questions: [question({ options: [option('Redis'), option('Postgres')] })] }),
    ],
    [
      'a second label with the suffix',
      gate({ questions: [question({ options: [option('Redis (Recommended)'), option('Postgres (Recommended)')] })] }),
    ],
    ['an unknown field', { ...gate(), extra: true }],
  ];

  it.each(rejected)('rejects %s', (_name, doc) => {
    expect(GateQuestionsSchema.safeParse(doc).success).toBe(false);
  });

  it('accepts zero questions', () => {
    const doc = { stage: 'design', summary: 'Review the layout.', questions: [] };

    expect(GateQuestionsSchema.safeParse(doc).success).toBe(true);
  });

  it('accepts the prompt example', () => {
    expect(GateQuestionsSchema.safeParse(GATE_QUESTIONS_EXAMPLE).success).toBe(true);
  });

  it('names the duplicate id', () => {
    const result = GateQuestionsSchema.safeParse(gate({ questions: [question(), question()] }));

    expect(result.error?.issues[0]).toMatchObject({
      path: ['questions', 1, 'id'],
      message: 'ids must be unique; "session-store" appears twice',
    });
  });
});

describe('mergeGateQuestions', () => {
  function ids(merged: GateQuestions): string[] {
    return merged.questions.map(entry => entry.id);
  }

  it('keeps 4 questions of each persona, in order, within the limit of the schema', () => {
    const salt = gate({ summary: 'Pick the salt.', questions: numbered(4) });
    const heat = gate({ summary: 'Pick the pan.', questions: [question({ id: 'pan' }), ...numbered(3)] });

    const merged = mergeGateQuestions('synthesize', [
      { persona: 'salt', gate: salt },
      { persona: 'heat', gate: heat },
    ]);

    expect(GateQuestionsSchema.parse(merged)).toEqual(merged);
    expect(ids(merged)).toEqual(['q-0', 'q-1', 'q-2', 'q-3', 'pan', 'q-0-2', 'q-1-2', 'q-2-2']);

    expect(merged).toMatchObject({
      stage: 'synthesize',
      summary: 'salt: Pick the salt. heat: Pick the pan.',
      mergedFrom: ['salt', 'heat'],
    });

    expect(merged).not.toHaveProperty('artifact');
  });

  it.each([
    { name: 'an earlier set uses the next suffix', sets: [['store', 'store-2'], ['store']], expected: 'store-3' },
    { name: 'the same set uses the next suffix', sets: [['store'], ['store', 'store-2']], expected: 'store-3' },
    { name: 'a third set repeats the id', sets: [['store'], ['store'], ['store']], expected: 'store-3' },
  ])('renames a repeated id to one that is free when $name', ({ sets, expected }) => {
    const merged = mergeGateQuestions(
      'synthesize',
      sets.map((names, index) => ({
        persona: `taster-${index}`,
        gate: gate({ questions: names.map(id => question({ id })) }),
      }))
    );

    expect(ids(merged)).toContain(expected);
    expect(GateQuestionsSchema.safeParse(merged).success).toBe(true);
  });

  it('lists each board once and leaves published out', () => {
    const published = 'https://claude.ai/artifact/x';

    const merged = mergeGateQuestions('synthesize', [
      { persona: 'salt', gate: gate({ artifact: { boards: ['a', 'b'], published } }) },
      { persona: 'heat', gate: gate() },
      { persona: 'sour', gate: gate({ artifact: { boards: ['b', 'c'] } }) },
    ]);

    expect(merged.artifact).toEqual({ boards: ['a', 'b', 'c'] });
  });
});

describe('gateFileFor', () => {
  it('is gate.json for a persona stage and names the persona on a stage with several', () => {
    const { workflow } = new TastingWorkflow().config();
    const [cook, taste] = workflow.stages;
    if (cook === undefined || taste === undefined) {
      throw new Error('the tasting workflow has both stages');
    }

    expect(gateFileFor(cook, 'chef')).toBe('gate.json');
    expect(gateFileFor(taste, 'salt')).toBe('gate.salt.json');
  });
});

describe('stageMarkdownFiles', () => {
  it.each([
    { stage: 'taste', expected: ['salt.md', 'heat.md', 'sour.md'] },
    { stage: 'plate', expected: [] },
    { stage: 'ghost', expected: [] },
  ])('lists $expected for $stage', ({ stage, expected }) => {
    expect(stageMarkdownFiles(new TastingWorkflow().config(), stage)).toEqual(expected);
  });
});

describe('GATE_QUESTIONS_CONTRACT', () => {
  it('leaves out the field only fac sets', () => {
    expect(GATE_QUESTIONS_CONTRACT).not.toContain('mergedFrom');
  });

  it('is ASCII TypeScript naming every field and rule', () => {
    expect(GATE_QUESTIONS_CONTRACT).toMatch(/^\p{ASCII}*$/u);

    for (const text of [
      'interface GateQuestions',
      'stage',
      'summary',
      'header',
      'multiSelect',
      ' (Recommended)',
      '?',
    ]) {
      expect(GATE_QUESTIONS_CONTRACT).toContain(text);
    }
  });
});

describe('GateQuestionsSchema artifact', () => {
  const published = 'https://claude.ai/artifact/x';

  it.each([
    ['no artifact', gate()],
    ['boards only', { ...gate(), artifact: { boards: ['a'] } }],
    ['boards and a published URL', { ...gate(), artifact: { boards: ['a'], published } }],
  ])('reads a gate with %s', (_name, doc) => {
    expect(readGateQuestions(JSON.stringify(doc), 'synthesize')).toEqual({ kind: 'ok', gate: doc });
  });

  it.each([
    ['missing boards', {}],
    ['non-array boards', { boards: 'a' }],
  ])('names artifact.boards for %s', (_name, artifact) => {
    const read = readGateQuestions(JSON.stringify({ ...gate(), artifact }), 'synthesize');

    expect(read).toEqual({ kind: 'invalid', reason: stringMatching(/^artifact\.boards: /) });
  });

  it.each([
    ['an http URL', { boards: ['a'], published: 'http://x' }],
    ['a non-kebab-case board', { boards: ['Not Kebab'] }],
  ])('rejects %s', (_name, artifact) => {
    expect(readGateQuestions(JSON.stringify({ ...gate(), artifact }), 'synthesize').kind).toBe('invalid');
  });

  it.each([
    ['no artifact', gate(), false],
    ['no boards', { ...gate(), artifact: { boards: [] } }, false],
    ['unpublished boards', { ...gate(), artifact: { boards: ['a'] } }, true],
    ['published boards', { ...gate(), artifact: { boards: ['a'], published } }, false],
  ])('hasUnpublishedBoards with %s', (_name, doc, expected) => {
    expect(hasUnpublishedBoards(doc)).toBe(expected);
  });

  it('documents artifact in the contract', () => {
    expect(GATE_QUESTIONS_CONTRACT).toContain('artifact?:');
  });

  it('words the notice for a human', () => {
    expect(BOARDS_NOT_PUBLISHED).toBe('boards not published to claude.ai: open the local boards');
  });

  it.each([
    ['the board its description ends with', 'Fits more. (board: dense)', 'dense'],
    ['nothing for a board the gate does not list', 'Fits more. (board: airy)', undefined],
    ['nothing when the board is not last', 'Like (board: dense) but wider.', undefined],
    ['nothing without a board', 'Fits more.', undefined],
  ])('optionBoard is %s', (_name, description, expected) => {
    expect(optionBoard({ label: 'Dense', description }, ['dense', 'overview'])).toBe(expected);
  });
});

describe('readGateQuestions', () => {
  const cases: Array<{ name: string; raw: string | undefined; expected: object }> = [
    { name: 'a missing file', raw: undefined, expected: { kind: 'missing' } },
    { name: 'invalid JSON', raw: '{', expected: { kind: 'invalid', reason: stringMatching(/^invalid JSON: /) } },
    {
      name: 'a schema issue',
      raw: JSON.stringify(gate({ questions: [question({ header: 'ThirteenChars' })] })),
      expected: { kind: 'invalid', reason: 'questions.0.header: header must be 12 characters or fewer' },
    },
    {
      name: 'another stage',
      raw: JSON.stringify(gate({ stage: 'design' })),
      expected: { kind: 'other-stage', found: 'design', expected: 'synthesize' },
    },
    { name: 'a valid file', raw: JSON.stringify(gate()), expected: { kind: 'ok', gate: gate() } },
  ];

  it.each(cases)('classifies $name', ({ raw, expected }) => {
    expect(readGateQuestions(raw, 'synthesize')).toEqual(expected);
  });
});

describe('describeGateProblem', () => {
  it.each([
    [{ kind: 'missing' } as const, 'gate.json is missing'],
    [{ kind: 'invalid', reason: 'questions: too many' } as const, 'gate.json is invalid: questions: too many'],
    [
      { kind: 'other-stage', found: 'design', expected: 'synthesize' } as const,
      'gate.json is for stage "design", not "synthesize"',
    ],
  ])('describes %o', (read, expected) => {
    expect(describeGateProblem(read)).toBe(expected);
  });

  it('names the file it is given', () => {
    expect(describeGateProblem({ kind: 'missing' }, 'gate.salt.json')).toBe('gate.salt.json is missing');
  });
});

describe('markdown files', () => {
  it.each([
    [['questions.md'], 'questions.md'],
    [['a.md', 'b.md'], 'a.md and b.md'],
    [['a.md', 'b.md', 'c.md'], 'a.md, b.md and c.md'],
    [[], "the stage's markdown files"],
  ])('describeMarkdownFiles(%o) is %s', (files, expected) => {
    expect(describeMarkdownFiles(files)).toBe(expected);
  });

  it('keeps the markdown writes and captureTo of a persona', () => {
    expect(gateMarkdownFiles({ writes: ['plan.md', 'questions.md', 'gate.json'], captureTo: 'notes.md' })).toEqual([
      'plan.md',
      'questions.md',
      'notes.md',
    ]);
  });

  it('names a markdown file once when the persona both writes and captures it', () => {
    expect(gateMarkdownFiles({ writes: ['notes.md'], captureTo: 'notes.md' })).toEqual(['notes.md']);
  });

  it('formats the markdown-only message on one line', () => {
    const message = markdownOnlyMessage({ problem: 'gate.json is missing', files: [] });

    expect(message).toBe(
      "Gate questions are only in markdown (gate.json is missing); read the stage's markdown files in the task folder."
    );

    expect(message).not.toContain('\n');
    expect(message).not.toContain('  ');
  });
});

describe('GateAnswersSchema', () => {
  it.each([
    ['no answers and no notes', { answers: {} }],
    ['no answers and blank notes', { answers: {}, notes: '  ' }],
    ['an empty answer', { answers: { a: '' } }],
    ['an empty answer list', { answers: { a: [] } }],
    ['an unknown field', { answers: { a: 'x' }, extra: 1 }],
  ])('rejects %s', (_name, value) => {
    expect(GateAnswersSchema.safeParse(value).success).toBe(false);
  });

  it.each([
    ['one answer', { answers: { a: 'x' } }],
    ['a list answer', { answers: { a: ['x', 'y'] } }],
    ['notes only', { answers: {}, notes: 'Looks good.' }],
  ])('accepts %s', (_name, value) => {
    expect(GateAnswersSchema.safeParse(value).success).toBe(true);
  });
});

describe('GateOptionSchema preview', () => {
  const url = 'https://claude.ai/design/p/9f2c41/export-toolbar';

  function withPreview(preview: string): GateQuestions {
    const options = [{ ...option('Redis (Recommended)'), preview }, option('Postgres')];

    return gate({ questions: [question({ options })] });
  }

  it('parses options with and without preview', () => {
    for (const doc of [gate(), withPreview(url), withPreview('ID  NAME\n1   alpha')]) {
      expect(readGateQuestions(JSON.stringify(doc), 'synthesize')).toEqual({ kind: 'ok', gate: doc });
    }
  });

  it('rejects an empty preview', () => {
    const read = readGateQuestions(JSON.stringify(withPreview('  ')), 'synthesize');

    expect(read).toEqual({ kind: 'invalid', reason: stringContaining('preview cannot be empty') });
  });

  it('keeps leading indentation of a text preview', () => {
    const doc = withPreview('  +--+\n  |  |');

    expect(readGateQuestions(JSON.stringify(doc), 'synthesize')).toEqual({ kind: 'ok', gate: doc });
  });

  it.each([
    ['a one-line https URL', `  ${url}\n`, { kind: 'url', url }],
    ['indented text', '  +--+\n  |  |\n\n', { kind: 'text', lines: ['  +--+', '  |  |'] }],
    ['an http URL', 'http://x.example', { kind: 'text', lines: ['http://x.example'] }],
    ['a URL followed by text', `${url}\nmore`, { kind: 'text', lines: [url, 'more'] }],
  ])('classifies %s', (_name, preview, expected) => {
    expect(classifyPreview(preview)).toEqual(expected);
  });

  it('documents preview in the contract and the example', () => {
    expect(GATE_QUESTIONS_CONTRACT).toContain(
      'preview?: string;     // optional: an https URL of a board or page, or a short monospace text block'
    );

    const formats = GATE_QUESTIONS_EXAMPLE.questions.find(entry => entry.id === 'formats');
    expect(formats?.options.find(entry => entry.label === 'JSON')?.preview).toBe('{"id": 1, "tags": ["a"]}');
  });
});
