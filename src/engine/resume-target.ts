export interface ResumeTarget {
  argv: string[];
  cwd: string;
  /** Display name of the session, e.g. "fac T-011 synthesize (synthesizer)". */
  sessionName: string;
}
