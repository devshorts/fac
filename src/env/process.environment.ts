export interface CliEnvironment {
  readonly editor: string;
  readonly xdgConfigHome: string | undefined;
  /** Everything fac was started with, for the processes it starts. */
  readonly childEnvironment: NodeJS.ProcessEnv;
}

export function processEnvironment(): NodeJS.ProcessEnv {
  return process.env;
}

export function cliEnvironment(source: NodeJS.ProcessEnv): CliEnvironment {
  return {
    editor: source.VISUAL ?? source.EDITOR ?? 'vi',
    xdgConfigHome: source.XDG_CONFIG_HOME,
    childEnvironment: source,
  };
}
