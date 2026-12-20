/** "reviewer" or "reviewer for a/b"; undefined without a persona. The key that tells the runs of a round apart. */
export function runAgentLabel(run: { persona?: string; scope?: string }): string | undefined {
  if (run.persona === undefined) {
    return undefined;
  }

  return run.scope === undefined ? run.persona : `${run.persona} for ${run.scope}`;
}
