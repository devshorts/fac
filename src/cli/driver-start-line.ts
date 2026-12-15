/** What `fac new` and `fac onboard` print after creating a task: how to watch it, or how to start it. */
export function driverStartLine(taskId: string, started: boolean): string {
  return started
    ? `Driver started; watch with \`fac\` or \`fac logs ${taskId} -f\`.`
    : `Not started; run \`fac resume ${taskId}\` to start it in the background, or \`fac drive ${taskId}\` in the foreground.`;
}
