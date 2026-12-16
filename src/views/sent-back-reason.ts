import { lexer, type Token } from 'marked';

import type { FactoryConfig } from '../config/schema.js';
import type { StageFailure, TaskState } from '../tasks/task-state.js';
import type { StageTimelineInput } from './stage-timeline.js';

import { personaEntries, personaOutputs } from '../config/schema.js';
import { personaForStage } from '../config/stage-persona.js';
import { sectionTokens } from '../markdown/section-tokens.js';

export interface FindingsExcerpt {
  /** undefined: the context names no file before the section. */
  readonly file: string | undefined;
  /** Never empty. */
  readonly lines: readonly string[];
}

export interface SentBackReason {
  readonly stage: string;
  /** Names the personas that failed, e.g. 'heat verdict FAIL'. */
  readonly reason: string;
  /** In the order the personas ran, those that passed included; [] when the failure left none. */
  readonly findings: readonly FindingsExcerpt[];
}

type ReasonConfig = Pick<FactoryConfig, 'personas' | 'workflow'>;

/** A piece of the failure context that one persona wrote. */
interface ContextPart {
  readonly file: string | undefined;
  readonly tokens: Token[];
}

/** Why a stage last failed; undefined while no failure is recorded. */
export function sentBackReason({
  config,
  task,
}: Pick<StageTimelineInput, 'config'> & { readonly task: Pick<TaskState, 'lastFailure'> }): SentBackReason | undefined {
  const { lastFailure } = task;
  if (lastFailure === undefined) {
    return undefined;
  }
  const parts = contextParts(lastFailure, stageOutputs(config, lastFailure.stage));

  return { stage: lastFailure.stage, reason: lastFailure.reason, findings: parts.flatMap(findingsExcerpt) };
}

/** Every file the stage's personas may write. */
function stageOutputs({ personas, workflow }: ReasonConfig, stageName: string): ReadonlySet<string> {
  const stage = workflow.stages.find(({ name }) => name === stageName);
  const entries = stage === undefined ? [] : personaEntries(stage);
  const writers = entries.flatMap(entry => personaForStage(personas, entry) ?? []);

  return new Set(writers.flatMap(personaOutputs));
}

/**
 * The context holds the files of every persona of the round, each under a heading with its name, and the reason of each
 * failed persona on its own before its file.
 */
function contextParts({ context, reason }: StageFailure, outputs: ReadonlySet<string>): ContextPart[] {
  const reasons = new Set([reason, ...reason.split('; ')]);
  const parts: ContextPart[] = [{ file: undefined, tokens: [] }];

  for (const token of lexer(context)) {
    if (token.type === 'heading' && token.depth === 2 && outputs.has(textOf(token))) {
      parts.push({ file: textOf(token), tokens: [] });
    } else if (token.type === 'paragraph' && reasons.has(textOf(token))) {
      parts.push({ file: undefined, tokens: [] });
    } else {
      parts.at(-1)?.tokens.push(token);
    }
  }

  return parts;
}

function textOf(token: Token): string {
  return 'text' in token && typeof token.text === 'string' ? token.text.trim() : '';
}

function findingsExcerpt({ file, tokens }: ContextPart): FindingsExcerpt[] {
  const section = sectionTokens(tokens, 'findings') ?? [];

  const text = section
    .map(({ raw }) => raw)
    .join('')
    .trim();

  return text === '' ? [] : [{ file, lines: text.split('\n') }];
}
