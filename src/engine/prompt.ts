import path from 'node:path';

import type { BuildPrompt, PromptInput } from './engine-contracts.js';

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

function taskSection(input: PromptInput): string {
  const { task, stage } = input;
  return section('Task', [
    `- Task: ${task.id} ${task.title}`,
    `- Stage: ${stage.name} (${stage.description})`,
    `- Branch: ${task.branch}`,
    `- Worktree (your working directory): ${input.worktree}`,
    `- Task folder: ${input.taskDir}`,
  ]);
}

function inputsSection(input: PromptInput): string | undefined {
  const { reads } = input.persona;
  if (reads.length === 0) {
    return undefined;
  }
  const lines = reads.map((name) => {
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
  const lines = writes.map((name) => `- ${path.join(input.taskDir, name)}`);
  return section('Outputs', ['Write these files; they are checked after you finish:', '', ...lines]);
}

function captureSection(input: PromptInput): string | undefined {
  const { captureTo } = input.persona;
  if (captureTo === undefined) {
    return undefined;
  }
  const file = path.join(input.taskDir, captureTo);
  return section('Final answer', [`Your final message is saved to ${file}; make it complete and self-contained.`]);
}

function signalLines(input: PromptInput): string[] {
  const lines: string[] = [];
  if (input.persona.verdict) {
    lines.push('End your final message with a line `VERDICT: PASS` or `VERDICT: FAIL`. A missing verdict counts as FAIL.');
  }
  if (input.stage.gate === 'if-needed') {
    lines.push(
      'End your final message with a line `NEEDS_HUMAN: YES` if a human must review or answer questions before',
      'the next stage, or `NEEDS_HUMAN: NO` otherwise. A missing line counts as YES.',
    );
  }
  return lines;
}

function signalsSection(input: PromptInput): string | undefined {
  const lines = signalLines(input);
  return lines.length === 0 ? undefined : section('Signals', lines);
}

function factsSection(input: PromptInput): string | undefined {
  const entries = Object.entries(input.env).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    return undefined;
  }
  return section('Environment', entries.map(([key, value]) => `- ${key}=${value}`));
}

function contextSection(input: PromptInput): string | undefined {
  const docs = input.config.contextDocs;
  if (docs.length === 0) {
    return undefined;
  }
  const bodies = docs.map((doc) => `### ${doc.name}\n\n${doc.content.trim()}`);
  return `## Context\n\n${bodies.join('\n\n')}`;
}

function feedbackSection(input: PromptInput): string | undefined {
  const feedback = input.feedback?.trim();
  if (feedback === undefined || feedback === '') {
    return undefined;
  }
  return section('Feedback to act on', ['Address this feedback in this run:', '', feedback]);
}

function firstMessage(input: PromptInput): string {
  const sections = [
    taskSection(input),
    inputsSection(input),
    outputsSection(input),
    captureSection(input),
    signalsSection(input),
    factsSection(input),
    contextSection(input),
    feedbackSection(input),
  ];
  return `${sections.filter((part) => part !== undefined).join('\n\n')}\n`;
}

export const buildPrompt: BuildPrompt = (input) => ({
  systemPrompt: systemPrompt(input),
  firstMessage: firstMessage(input),
});
