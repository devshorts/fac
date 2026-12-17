import fs from 'node:fs';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

import { errorMessage, FactoryError } from '../engine/errors.js';
import { type RuntimeEnv, systemEnv } from '../env/runtime-env.js';
import { writeFileAtomically } from '../files/atomic-write.js';
import { isJsonObject, type JsonObject } from '../json/json-object.js';

export type UiFileContent =
  | { readonly ok: false; /** One line. */ readonly problem: string }
  | { readonly ok: true; readonly values: JsonObject };

const MISSING_FILE_CODES: readonly (string | undefined)[] = ['ENOENT', 'ENOTDIR'];

/** ui.yml: a YAML mapping that fac's TUI settings share with each other and with other tools. */
export class UiFile {
  constructor(
    private readonly file: string,
    private readonly env: Pick<RuntimeEnv, 'uuid'> = systemEnv
  ) {}

  /** A missing or empty file has no values. Never throws. */
  read(): UiFileContent {
    let text: string;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (error) {
      return MISSING_FILE_CODES.includes((error as NodeJS.ErrnoException).code)
        ? { ok: true, values: {} }
        : { ok: false, problem: `could not read the file: ${errorMessage(error)}` };
    }

    return parseMapping(text);
  }

  /**
   * Sets the given keys, removes those that are undefined and keeps the rest. Throws FactoryError when the file cannot
   * be read, so that its content is never lost; filesystem errors pass through.
   */
  update(changes: Readonly<Record<string, unknown>>): void {
    const content = this.read();
    if (!content.ok) {
      throw new FactoryError(`Could not change ${this.file}: ${content.problem}. Fix the file or move it aside.`);
    }

    // stringifyYaml drops undefined values.
    writeFileAtomically(this.file, stringifyYaml({ ...content.values, ...changes }), this.env);
  }
}

function parseMapping(text: string): UiFileContent {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    // The lines after the first quote the file.
    const [summary = ''] = errorMessage(error).split('\n');

    return { ok: false, problem: `invalid YAML: ${summary.replace(/:$/, '')}` };
  }

  if (raw === null || raw === undefined) {
    return { ok: true, values: {} };
  }

  return isJsonObject(raw) ? { ok: true, values: raw } : { ok: false, problem: 'expected a mapping' };
}
