import { FactoryError } from '../engine/errors.js';
import {
  GATE_QUESTIONS_FILE,
  GateAnswersSchema,
  RECOMMENDED_SUFFIX,
  type GateAnswers,
  type GateQuestion,
  type GateQuestions,
  firstIssue,
} from './gate-questions.js';

/** One answered question, in gate.json question order. choices: canonical option labels or free text (trimmed). */
export interface AnsweredQuestion {
  question: string;
  choices: string[];
}

export function parseGateAnswers(raw: string): GateAnswers {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    throw new FactoryError(`Could not parse the answers: invalid JSON: ${(error as Error).message}`);
  }

  const parsed = GateAnswersSchema.safeParse(json);
  if (!parsed.success) throw new FactoryError(`Could not parse the answers: ${firstIssue(parsed.error)}`);
  return parsed.data;
}

/** Matches each answer to its question; an answer equal to a label, with or without the suffix, becomes that label. */
export function resolveGateAnswers(gate: GateQuestions, answers: GateAnswers): AnsweredQuestion[] {
  for (const id of Object.keys(answers.answers)) {
    requireKnownId(gate, id);
  }
  return gate.questions.flatMap((question) => {
    const answer = answers.answers[question.id];
    if (answer === undefined) return [];
    return [{ question: question.question, choices: resolveChoices(question, answer) }];
  });
}

function requireKnownId(gate: GateQuestions, id: string): void {
  if (gate.questions.some((question) => question.id === id)) return;
  const known = gate.questions.map((question) => question.id);
  const has = known.length === 0 ? 'no questions' : known.join(', ');
  throw new FactoryError(`Unknown question id "${id}"; ${GATE_QUESTIONS_FILE} has ${has}.`);
}

function resolveChoices(question: GateQuestion, answer: string | string[]): string[] {
  if (Array.isArray(answer) && !question.multiSelect) {
    throw new FactoryError(`Question "${question.id}" takes a single answer; pass a string.`);
  }
  const texts = Array.isArray(answer) ? answer : [answer];
  return texts.map((text) => canonicalChoice(question, text));
}

function canonicalChoice(question: GateQuestion, text: string): string {
  const match = question.options.find(
    (option) => option.label === text || stripRecommended(option.label) === text,
  );
  return match?.label ?? text;
}

function stripRecommended(label: string): string {
  return label.endsWith(RECOMMENDED_SUFFIX) ? label.slice(0, -RECOMMENDED_SUFFIX.length) : label;
}

/** The reply text: an answers block, then a notes block; each is omitted when empty. */
export function formatGateReply(input: { answered: readonly AnsweredQuestion[]; notes?: string }): string {
  const blocks: string[] = [];
  if (input.answered.length > 0) {
    const lines = input.answered.map((answered) => `- ${answered.question} -> ${answered.choices.join(', ')}`);
    blocks.push(['Answers to the gate questions:', ...lines].join('\n'));
  }
  const notes = input.notes?.trim() ?? '';
  if (notes !== '') {
    blocks.push(`Notes:\n${notes}`);
  }
  return blocks.join('\n\n');
}
