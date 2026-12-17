export interface CliEnvironment {
  readonly editor: string;
  readonly xdgConfigHome: string | undefined;
  readonly linearApiKey: string | undefined;
  /** Everything fac was started with but LINEAR_API_KEY. */
  readonly childEnvironment: NodeJS.ProcessEnv;
}

/** The values that name the user's editor. */
interface EditorVariables {
  readonly VISUAL?: string | undefined;
  readonly EDITOR?: string | undefined;
}

/** VISUAL, then EDITOR, then 'vi'; an empty or whitespace-only value counts as unset. */
export function resolveEditor({ VISUAL, EDITOR }: EditorVariables): string {
  return [VISUAL, EDITOR].find(value => value !== undefined && value.trim() !== '') ?? 'vi';
}

export function processEnvironment(): NodeJS.ProcessEnv {
  return process.env;
}

/** Removes LINEAR_API_KEY from `environment` and returns it trimmed; undefined when unset or blank. */
export function takeLinearApiKey(environment: NodeJS.ProcessEnv): string | undefined {
  const key = environment.LINEAR_API_KEY?.trim();
  delete environment.LINEAR_API_KEY;

  return key === '' ? undefined : key;
}

/** Takes LINEAR_API_KEY out of process.env, so no child process inherits it. */
export function cliEnvironment(): CliEnvironment {
  const source = processEnvironment();
  const linearApiKey = takeLinearApiKey(source);

  return {
    editor: resolveEditor(source),
    xdgConfigHome: source.XDG_CONFIG_HOME,
    linearApiKey,
    childEnvironment: source,
  };
}
