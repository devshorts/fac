import { z } from 'zod';

import { parseJson } from '../config/parsing/zod-issues.js';
import { personaForStage } from '../config/personas/stage-persona.js';
import {
  type ConfiguredWorkflow,
  isPersonaGroupStage,
  type Persona,
  personaEntries,
  personaOutputs,
  type Stage,
} from '../config/schema.js';
import { findStage } from '../engine/workflow/stage-lookup.js';
import { HttpsUrlSchema } from './task-artifact.js';

/** Task-folder file name. */
export const GATE_QUESTIONS_FILE = 'gate.json';

/** Task-folder file a persona of the stage writes; fac merges the files of several personas into gate.json. */
export function gateFileFor(stage: Stage, persona: string): string {
  return isPersonaGroupStage(stage) ? `gate.${persona}.json` : GATE_QUESTIONS_FILE;
}

/** Suffix the first (recommended) option label must end with. */
export const RECOMMENDED_SUFFIX = ' (Recommended)';

/** The label without RECOMMENDED_SUFFIX, e.g. "Redis (Recommended)" -> "Redis". */
export function withoutRecommended(label: string): string {
  return label.endsWith(RECOMMENDED_SUFFIX) ? label.slice(0, -RECOMMENDED_SUFFIX.length) : label;
}

export const KEBAB_CASE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The task-folder file of a board. */
export function boardFile(name: string): string {
  return `design/${name}.dc.html`;
}

export const GateOptionSchema = z.strictObject({
  label: z.string().trim().min(1),
  description: z.string().trim().min(1),
  /** A single-line https URL (a link) or a short monospace text block. Stored untrimmed to keep indentation. */
  preview: z
    .string()
    .refine(value => value.trim().length > 0, 'preview cannot be empty')
    .optional(),
});
export type GateOption = z.infer<typeof GateOptionSchema>;

export type OptionPreview = { kind: 'text'; lines: string[] } | { kind: 'url'; url: string };

/** url when the trimmed preview is one line that HttpsUrlSchema accepts; else its untrimmed lines without trailing blanks. */
export function classifyPreview(preview: string): OptionPreview {
  const trimmed = preview.trim();
  if (!trimmed.includes('\n') && HttpsUrlSchema.safeParse(trimmed).success) {
    return { kind: 'url', url: trimmed };
  }

  const lines = preview.split('\n');
  while (lines.length > 0 && (lines.at(-1) ?? '').trim() === '') {
    lines.pop();
  }

  return { kind: 'text', lines };
}

export const GateQuestionSchema = z
  .strictObject({
    id: z.string().regex(KEBAB_CASE, 'id must be kebab-case, e.g. "session-store"'),
    header: z.string().trim().min(1).max(12, 'header must be 12 characters or fewer'),
    question: z.string().trim().regex(/\?$/, 'question must end with "?"'),
    multiSelect: z.boolean(),
    options: z.array(GateOptionSchema).min(2).max(4),
  })
  .superRefine((question, ctx) => {
    question.options.forEach((option, index) => {
      const recommended = option.label.endsWith(RECOMMENDED_SUFFIX);
      if (index === 0 && !recommended) {
        ctx.addIssue({
          code: 'custom',
          path: ['options', 0, 'label'],
          message: `the first option is the recommendation; its label must end with "${RECOMMENDED_SUFFIX}"`,
        });
      }
      if (index > 0 && recommended) {
        ctx.addIssue({
          code: 'custom',
          path: ['options', index, 'label'],
          message: `only the first option may end with "${RECOMMENDED_SUFFIX}"`,
        });
      }
    });
  });
export type GateQuestion = z.infer<typeof GateQuestionSchema>;

export const GateArtifactSchema = z.strictObject({
  /** Kebab-case board names; see boardFile. */
  boards: z.array(z.string().regex(KEBAB_CASE, 'board names must be kebab-case, e.g. "overview"')),
  /** Set only by `fac artifact` once the boards are on a canvas. */
  published: HttpsUrlSchema.optional(),
});

const MAX_QUESTIONS_PER_PERSONA = 4;

export const GateQuestionsSchema = z
  .strictObject({
    stage: z.string().min(1),
    summary: z.string().trim().min(1),
    questions: z.array(GateQuestionSchema),
    artifact: GateArtifactSchema.optional(),
    /** Set only by fac: the personas whose questions it merged. */
    mergedFrom: z.array(z.string()).min(1).optional(),
  })
  .superRefine((gate, ctx) => {
    const limit = MAX_QUESTIONS_PER_PERSONA * (gate.mergedFrom?.length ?? 1);
    if (gate.questions.length > limit) {
      ctx.addIssue({ code: 'custom', path: ['questions'], message: `at most ${limit} questions are allowed` });
    }

    const seen = new Set<string>();

    gate.questions.forEach((question, index) => {
      if (seen.has(question.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['questions', index, 'id'],
          message: `ids must be unique; "${question.id}" appears twice`,
        });
      }
      seen.add(question.id);
    });
  });
export type GateQuestions = z.infer<typeof GateQuestionsSchema>;

export const BOARDS_NOT_PUBLISHED = 'boards not published to claude.ai: open the local boards';

export function hasBoards(gate: GateQuestions): boolean {
  return gate.artifact !== undefined && gate.artifact.boards.length > 0;
}

/** True when the gate lists at least one board and has no published URL. */
export function hasUnpublishedBoards(gate: GateQuestions): boolean {
  return hasBoards(gate) && gate.artifact?.published === undefined;
}

const OPTION_BOARD = /\(board: ([^()]+)\)$/;

/** The listed board an option's description ends with, "(board: <name>)". */
export function optionBoard(option: GateOption, boards: readonly string[]): string | undefined {
  const name = OPTION_BOARD.exec(option.description)?.[1];

  return boards.find(board => board === name);
}

/** Outcome of reading gate.json for a stage. */
export type GateQuestionsRead =
  | { kind: 'ok'; gate: GateQuestions }
  | { kind: 'missing' }
  /** reason: one line, "invalid JSON: <message>" or "<issue path>: <issue message>" of the first zod issue. */
  | { kind: 'invalid'; reason: string }
  /** found: the stage gate.json names; expected: the stage it was read for. */
  | { kind: 'other-stage'; found: string; expected: string };

export type GateProblem = Exclude<GateQuestionsRead, { kind: 'ok' }>;

/** Pure. raw is the file content (undefined when the file does not exist). */
export function readGateQuestions(raw: string | undefined, stage: string): GateQuestionsRead {
  if (raw === undefined) {
    return { kind: 'missing' };
  }

  const parsed = parseJson(GateQuestionsSchema, raw);
  if (!parsed.ok) {
    return { kind: 'invalid', reason: parsed.reason };
  }
  if (parsed.value.stage !== stage) {
    return { kind: 'other-stage', found: parsed.value.stage, expected: stage };
  }

  return { kind: 'ok', gate: parsed.value };
}

/** The first use of an id keeps it; a repeat gets the first of "-2", "-3", ... that no question uses. */
function withUniqueIds(questions: readonly GateQuestion[]): GateQuestion[] {
  const taken = new Set(questions.map(question => question.id));
  const kept = new Set<string>();

  return questions.map(question => {
    if (!kept.has(question.id)) {
      kept.add(question.id);

      return question;
    }

    let suffix = 2;
    while (taken.has(`${question.id}-${suffix}`)) {
      suffix += 1;
    }
    const id = `${question.id}-${suffix}`;
    taken.add(id);

    return { ...question, id };
  });
}

/** One gate with every question of one or more personas, in the order of `sets`. `published` is never carried over. */
export function mergeGateQuestions(
  stage: string,
  sets: ReadonlyArray<{ persona: string; gate: GateQuestions }>
): GateQuestions {
  const artifacts = sets.flatMap(({ gate }) => gate.artifact ?? []);
  const boards = [...new Set(artifacts.flatMap(artifact => artifact.boards))];

  return {
    stage,
    summary: sets.map(({ persona, gate }) => `${persona}: ${gate.summary}`).join(' '),
    questions: withUniqueIds(sets.flatMap(({ gate }) => gate.questions)),
    ...(artifacts.length === 0 ? {} : { artifact: { boards } }),
    mergedFrom: sets.map(({ persona }) => persona),
  };
}

/** One line, e.g. 'gate.json is missing' or 'gate.json is for stage "design", not "synthesize"'. */
export function describeGateProblem(read: GateProblem, file = GATE_QUESTIONS_FILE): string {
  switch (read.kind) {
    case 'missing':
      return `${file} is missing`;
    case 'invalid':
      return `${file} is invalid: ${read.reason}`;
    case 'other-stage':
      return `${file} is for stage "${read.found}", not "${read.expected}"`;
  }
}

/** Markdown files the persona writes for humans: writes + captureTo, keeping names ending in ".md". */
export function gateMarkdownFiles(persona: Pick<Persona, 'captureTo' | 'writes'>): string[] {
  return personaOutputs(persona).filter(name => name.endsWith('.md'));
}

/** The markdown files of every persona of a workflow stage; [] for stages without personas and unknown stages. */
export function stageMarkdownFiles(config: ConfiguredWorkflow, stageName: string): string[] {
  const stage = findStage(config.workflow, stageName);
  if (stage === undefined) {
    return [];
  }

  return personaEntries(stage).flatMap(entry => {
    const persona = personaForStage(config.personas, entry);

    return persona === undefined ? [] : gateMarkdownFiles(persona);
  });
}

/** The files a human should read: 'questions.md', 'a.md and b.md', or "the stage's markdown files" when none. */
export function describeMarkdownFiles(files: readonly string[]): string {
  const last = files.at(-1);
  if (last === undefined) {
    return "the stage's markdown files";
  }
  if (files.length === 1) {
    return last;
  }

  return `${files.slice(0, -1).join(', ')} and ${last}`;
}

/** The task note line for a gate whose questions are not in a usable gate.json. */
export function markdownOnlyMessage(input: { problem: string; files: readonly string[] }): string {
  return `Gate questions are only in markdown (${input.problem}); read ${describeMarkdownFiles(input.files)} in the task folder.`;
}

const AnswerTextSchema = z.string().trim().min(1, 'an answer cannot be empty');

export const GateAnswersSchema = z
  .strictObject({
    /** question id -> option label (with or without " (Recommended)") or free text; array for multiSelect. */
    answers: z.record(
      z.string(),
      z.union([AnswerTextSchema, z.array(AnswerTextSchema).min(1, 'an answer list cannot be empty')])
    ),
    notes: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    if (Object.keys(value.answers).length === 0 && (value.notes ?? '').trim() === '') {
      ctx.addIssue({ code: 'custom', path: ['answers'], message: 'give at least one answer or a note' });
    }
  });
export type GateAnswers = z.infer<typeof GateAnswersSchema>;

/** The GateQuestions contract as TypeScript, embedded verbatim in persona prompts. */
export const GATE_QUESTIONS_CONTRACT = `interface GateQuestions {
  stage: string;            // the stage you are running, exactly as given
  summary: string;          // 1-3 sentences: what the human decides at this gate
  questions: Array<{        // 0 to 4 questions
    id: string;             // kebab-case, unique in this file, e.g. "session-store"
    header: string;         // chip label, 12 characters or fewer
    question: string;       // one complete question ending in "?", clear without other context
    multiSelect: boolean;   // true when the human may pick more than one option
    options: Array<{        // 2 to 4 options; the tool adds a free-text "Other" itself
      label: string;        // short; the first option is your recommendation and its label ends
                            // with "${RECOMMENDED_SUFFIX}"; no other label carries that suffix
      description: string;  // one sentence: what choosing this means
      preview?: string;     // optional: an https URL of a board or page, or a short monospace text block
    }>;
  }>;
  artifact?: {              // only when you wrote design boards
    boards: string[];       // kebab-case names of the boards you wrote: design/<name>.dc.html
    published?: string;     // never set this; fac records it once the boards are published
  };
}`;

/** A valid example; the prompt shows it as JSON with stage set to the current stage. */
export const GATE_QUESTIONS_EXAMPLE: GateQuestions = {
  stage: 'synthesize',
  summary: 'Decide the session store and the export formats before planning.',
  questions: [
    {
      id: 'session-store',
      header: 'Store',
      question: 'Which session store should the export job use?',
      multiSelect: false,
      options: [
        { label: 'Redis (Recommended)', description: 'Already runs in staging; no new infrastructure.' },
        { label: 'Postgres', description: 'One store for everything; adds load to the primary.' },
      ],
    },
    {
      id: 'formats',
      header: 'Formats',
      question: 'Which export formats should the first release support?',
      multiSelect: true,
      options: [
        { label: 'CSV (Recommended)', description: 'Opens in every spreadsheet tool.' },
        { label: 'JSON', description: 'Keeps nested fields intact.', preview: '{"id": 1, "tags": ["a"]}' },
        { label: 'Parquet', description: 'Smallest files; needs a reader library.' },
      ],
    },
  ],
};
