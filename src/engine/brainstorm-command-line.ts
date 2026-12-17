export function brainstormCommandLine(taskId: string): string {
  return `fac brainstorm ${taskId}`;
}

export function endBrainstormCommandLine(taskId: string): string {
  return `${brainstormCommandLine(taskId)} --off`;
}
