export interface CliEnvironment {
  readonly editor: string;
  readonly xdgConfigHome: string | undefined;
  /** Everything fac was started with. */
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

export function cliEnvironment(): CliEnvironment {
  const source = processEnvironment();

  return {
    editor: resolveEditor(source),
    xdgConfigHome: source.XDG_CONFIG_HOME,
    childEnvironment: source,
  };
}
