import { z } from 'zod';

import { FactoryConfigError } from '../config/loader.js';
import { readOptionalYaml } from '../config/parsing/optional-yaml-file.js';
import { issuePath } from '../config/parsing/zod-issues.js';
import { EDIT_MODES } from './line-editor.js';

const HEADING = 'Invalid user config';

const UserConfigSchema = z.strictObject({
  /** How the TUI's text inputs take keys at start. */
  editMode: z.enum(EDIT_MODES).default('emacs'),
});

export type UserConfig = z.infer<typeof UserConfigSchema>;

/** The user's config.yaml: settings for every repo. fac never writes it. */
export class UserConfigFile {
  constructor(readonly file: string) {}

  /** The defaults when the file is missing or empty. Throws FactoryConfigError listing every problem. */
  load(): UserConfig {
    const parsed = UserConfigSchema.safeParse(readOptionalYaml(this.file, HEADING) ?? {});
    if (!parsed.success) {
      const issues = parsed.error.issues.map(({ path, message }) => ({
        file: this.file,
        path: issuePath(path),
        message,
      }));

      throw new FactoryConfigError(issues, HEADING);
    }

    return parsed.data;
  }
}
