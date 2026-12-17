import { type GateQuestion, withoutRecommended } from '../tasks/gate-questions.js';
import { shellQuote } from './task-labels.js';

export function approveCommandLine(taskId: string): string {
  return `fac approve ${taskId}`;
}

export function resumeCommandLine(taskId: string): string {
  return `fac resume ${taskId}`;
}

export function openCommandLine(taskId: string): string {
  return `fac open ${taskId}`;
}

export function addDependencyCommandLine(taskId: string, dependencyId: string): string {
  return `fac queue after ${taskId} ${dependencyId}`;
}

export function removeDependencyCommandLine(taskId: string, dependencyId: string): string {
  return `${addDependencyCommandLine(taskId, dependencyId)} --remove`;
}

/** `fac answer <id> --json '<answers>'` picking the question's first option; a list for multiSelect questions. */
export function answerCommandLine(taskId: string, question: GateQuestion): string {
  const choice = withoutRecommended(question.options[0]?.label ?? '');
  const answers = { answers: { [question.id]: question.multiSelect ? [choice] : choice } };

  return `fac answer ${taskId} --json ${shellQuote(JSON.stringify(answers))}`;
}
