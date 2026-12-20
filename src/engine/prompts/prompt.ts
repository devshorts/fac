import path from 'node:path';

import type { SiblingTask } from '../../tasks/task-family.js';
import type { TaskSizing } from '../../tasks/task-state.js';
import type { BuildPrompt, PromptInput } from '../engine-contracts.js';

import { scopedFileName } from '../../config/personas/scoped-persona.js';
import { personaOutputs } from '../../config/schema.js';
import { GATE_QUESTIONS_CONTRACT, GATE_QUESTIONS_EXAMPLE } from '../../tasks/gate-questions.js';
import { SPLIT_CONTRACT, SPLIT_EXAMPLE, SPLIT_FILE } from '../../tasks/split-proposal.js';
import { plannedSizeLines } from '../driver/checks/size-cap.js';
import { FEEDBACK_OPENING } from './prompt-feedback.js';

function systemPrompt(input: PromptInput): string {
  const note = input.config.localNotes.get(input.persona.name);
  if (note === undefined || note.trim() === '') {
    return input.persona.prompt;
  }

  return `${input.persona.prompt.trimEnd()}\n\n## Local notes for this repo\n\n${note.trim()}`;
}

function section(heading: string, lines: readonly string[]): string {
  return `## ${heading}\n\n${lines.join('\n')}`;
}

function sizeLines(size: TaskSizing | undefined): string[] {
  if (size === undefined) {
    return [];
  }

  return [`- Size: ${size.value}${size.source === 'given' ? ' (fixed by --size)' : ''}`];
}

function taskSection(input: PromptInput): string {
  const { task, stage } = input;

  return section('Task', [
    `- Task: ${task.id} ${task.title}`,
    `- Stage: ${stage.name} (${stage.description})`,
    ...sizeLines(task.size),
    `- Branch: ${task.branch}`,
    `- Worktree (your working directory): ${input.worktree}`,
    `- Task folder: ${input.taskDir}`,
  ]);
}

function siblingLine({ id, title, status, branch }: SiblingTask): string {
  return `- ${id} ${title} (status ${status}, branch ${branch})`;
}

function idList(ids: readonly string[]): string {
  return ids.length === 0 ? 'none' : ids.join(', ');
}

function familySection({ family }: PromptInput): string | undefined {
  if (family === undefined) {
    return undefined;
  }
  const { parent, siblings, before, after } = family;
  const title = parent.title ?? '(its title is no longer available)';

  return section('Related tasks', [
    `This task is a part of ${parent.id} ${title}.`,
    'The other parts, as they were when this run started:',
    '',
    ...(siblings.length === 0 ? ['- none'] : siblings.map(siblingLine)),
    '',
    `Directly before this task: ${idList(before)}`,
    `Directly after this task: ${idList(after)}`,
    '',
    'Leave the work of the other parts to them: do not repeat, change or undo it.',
  ]);
}

function inputsSection(input: PromptInput): string | undefined {
  const { reads } = input.persona;
  if (reads.length === 0) {
    return undefined;
  }

  const lines = reads.map(name => {
    const file = path.join(input.taskDir, name);

    return input.readsPresent.get(name) === true ? `- ${file}` : `- ${file} (not yet written)`;
  });

  return section('Inputs', ['Read these files before you start:', '', ...lines]);
}

function outputsSection(input: PromptInput): string | undefined {
  const { writes } = input.persona;
  if (writes.length === 0) {
    return undefined;
  }
  const lines = writes.map(name => `- ${path.join(input.taskDir, name)}`);

  return section('Outputs', ['Write these files; they are checked after you finish:', '', ...lines]);
}

function scopeReviewSection({ scopeReview }: PromptInput): string | undefined {
  if (scopeReview === undefined) {
    return undefined;
  }
  const { folder, notes, leftOut } = scopeReview;
  const leftOutLine = leftOut.length === 0 ? [] : [` Do not write ${leftOut.join(', ')}.`];

  return section('Scope review', [
    `You review the folder ${folder} for this task. Its owners ask you to apply these notes:`,
    '',
    notes.trim(),
    '',
    `Judge only the changes under ${folder}/.${leftOutLine.join('')}`,
    `Name any other task-folder file you write like ${scopedFileName('notes.md', folder)}.`,
  ]);
}

function captureSection(input: PromptInput): string | undefined {
  const { captureTo } = input.persona;
  if (captureTo === undefined) {
    return undefined;
  }
  const file = path.join(input.taskDir, captureTo);

  return section('Final answer', [`Your final message is saved to ${file}; make it complete and self-contained.`]);
}

function plannedSizeSection({ persona, sizeCap, taskDir }: PromptInput): string | undefined {
  if (sizeCap === undefined || !personaOutputs(persona).includes(sizeCap.file)) {
    return undefined;
  }

  return section('Planned size', plannedSizeLines(sizeCap, path.join(taskDir, sizeCap.file)));
}

function signalLines(input: PromptInput): string[] {
  const lines: string[] = [];
  if (input.persona.verdict) {
    lines.push(
      'End your final message with a line `VERDICT: PASS` or `VERDICT: FAIL`. A missing verdict counts as FAIL.'
    );
  }
  if (input.stage.gate === 'if-needed') {
    lines.push(
      'End your final message with a line `NEEDS_HUMAN: YES` if a human must review or answer questions before',
      'the next stage, or `NEEDS_HUMAN: NO` otherwise. A missing line counts as YES.'
    );
  }

  return lines;
}

function signalsSection(input: PromptInput): string | undefined {
  const lines = signalLines(input);

  return lines.length === 0 ? undefined : section('Signals', lines);
}

function gateQuestionsWhen(input: PromptInput, file: string): string {
  if (input.stage.gate === 'human') {
    return `Before you finish, write ${file}.`;
  }

  return `Whenever you end with \`NEEDS_HUMAN: YES\`, also write ${file}.`;
}

function gateQuestionsSection(input: PromptInput): string | undefined {
  if (input.stage.gate === 'auto') {
    return undefined;
  }
  const file = path.join(input.taskDir, input.gateFile);
  const example = JSON.stringify({ ...GATE_QUESTIONS_EXAMPLE, stage: input.stage.name }, null, 2);

  return section('Gate questions', [
    `${gateQuestionsWhen(input, file)} A Claude session shows it to the human as multiple-choice questions.`,
    `Set \`stage\` to \`${input.stage.name}\`. Put each open question or choice the human must decide into`,
    '`questions` (at most 4); when there is nothing to choose, write an empty `questions` array and say in',
    '`summary` what to review.',
    `Keep writing your markdown files (questions.md, design.md, ...) for humans; ${input.gateFile} is for tools.`,
    `Any earlier ${input.gateFile} is deleted before this run, so write it again every time.`,
    '',
    '```ts',
    GATE_QUESTIONS_CONTRACT,
    '```',
    '',
    'Example:',
    '',
    '```json',
    example,
    '```',
  ]);
}

function proposedSplitSection(input: PromptInput): string | undefined {
  if (input.stage.proposesSplit !== true) {
    return undefined;
  }

  return section('Proposed split', [
    `To propose that separate tasks do this work in place of this one, write ${path.join(input.taskDir, SPLIT_FILE)}`,
    'and the brief file of each task. When you propose no split, do not write it.',
    `Any earlier ${SPLIT_FILE} is deleted before this run, so write it again every time.`,
    'fac checks the file and creates the tasks only when a person accepts it. fac stops the task for approval itself;',
    'use `NEEDS_HUMAN: YES` only for other questions.',
    '',
    '```ts',
    SPLIT_CONTRACT,
    '```',
    '',
    'Example:',
    '',
    '```json',
    JSON.stringify(SPLIT_EXAMPLE, null, 2),
    '```',
  ]);
}

function factsSection(input: PromptInput): string | undefined {
  const entries = Object.entries(input.env).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    return undefined;
  }

  return section(
    'Environment',
    entries.map(([key, value]) => `- ${key}=${value}`)
  );
}

function contextSection(input: PromptInput): string | undefined {
  const docs = input.config.contextDocs;
  if (docs.length === 0) {
    return undefined;
  }
  const bodies = docs.map(doc => `### ${doc.name}\n\n${doc.content.trim()}`);

  return `## Context\n\n${bodies.join('\n\n')}`;
}

function feedbackSection(input: Pick<PromptInput, 'feedback'>): string | undefined {
  const feedback = input.feedback?.trim();
  if (feedback === undefined || feedback === '') {
    return undefined;
  }

  return `${FEEDBACK_OPENING}${feedback}`;
}

function firstMessage(input: PromptInput): string {
  const sections = [
    contextSection(input),
    taskSection(input),
    familySection(input),
    inputsSection(input),
    outputsSection(input),
    scopeReviewSection(input),
    captureSection(input),
    plannedSizeSection(input),
    signalsSection(input),
    gateQuestionsSection(input),
    proposedSplitSection(input),
    factsSection(input),
    feedbackSection(input),
  ];

  return `${sections.filter(part => part !== undefined).join('\n\n')}\n`;
}

export const buildPrompt: BuildPrompt = input => ({
  systemPrompt: systemPrompt(input),
  firstMessage: firstMessage(input),
});

/**
 * Compact user message for a resumed stage session: avoids re-sending static context, contracts and environment that
 * the session already saw, while reminding the agent of gate/split files deleted before this run.
 */
export function buildResumeMessage(input: Pick<PromptInput, 'feedback' | 'gateFile' | 'stage' | 'taskDir'>): string {
  const reminders: string[] = [];
  if (input.stage.gate !== 'auto') {
    const gatePath = path.join(input.taskDir, input.gateFile);

    reminders.push(
      input.stage.gate === 'human'
        ? `Any earlier ${input.gateFile} was deleted before this run; write ${gatePath} again before you finish.`
        : `Any earlier ${input.gateFile} was deleted before this run; write ${gatePath} again whenever you end with \`NEEDS_HUMAN: YES\`.`
    );
  }
  if (input.stage.proposesSplit === true) {
    reminders.push(
      `Any earlier ${SPLIT_FILE} was deleted before this run; write ${path.join(input.taskDir, SPLIT_FILE)} again if you still propose a split.`
    );
  }

  const parts = [reminders.length === 0 ? undefined : reminders.join('\n'), feedbackSection(input)].filter(
    part => part !== undefined
  );

  if (parts.length === 0) {
    return 'Revise your previous output and write the updated files.\n';
  }

  return `${parts.join('\n\n')}\n`;
}
