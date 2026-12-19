import fs from 'node:fs';
import { parse as parseYaml } from 'yaml';

import { errorMessage } from '../../engine/errors.js';
import { FactoryConfigError } from '../loader.js';

/**
 * The parsed document; undefined when the file is missing. Throws FactoryConfigError with `heading` when the file cannot
 * be read or is not YAML.
 */
export function readOptionalYaml(file: string, heading: string): unknown {
  const invalid = (message: string) => new FactoryConfigError([{ file, path: '', message }], heading);

  let yaml: string;
  try {
    yaml = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw invalid(`could not read the file: ${errorMessage(error)}`);
  }

  try {
    return parseYaml(yaml);
  } catch (error) {
    throw invalid(`invalid YAML: ${errorMessage(error)}`);
  }
}
