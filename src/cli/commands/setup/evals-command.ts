import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { CliContext } from '../../cli-context.js';
import type { CommandSpec } from '../../command-spec.js';

import { shellQuoteWords } from '../../../process/shell-quote.js';

const CONFIG_FILE = 'promptfooconfig.yaml';

/** Starts promptfoo's own CLI. Its history and fac's logs stay in the main checkout, in a folder that ignores itself. */
async function promptfoo(context: CliContext, args: readonly string[]): Promise<void> {
  const { paths } = await context.openApp();
  const { evalRunsDir } = paths;
  await fs.mkdir(evalRunsDir, { recursive: true });
  await fs.writeFile(path.join(evalRunsDir, '.gitignore'), '*\n');

  const entrypoint = fileURLToPath(new URL('./entrypoint.js', import.meta.resolve('promptfoo')));
  // Keeps fac alive on Ctrl-C while promptfoo stops its agents and saves what finished.
  void context.web.untilStopped();

  const exitCode = await context.runShell(shellQuoteWords([process.execPath, entrypoint, ...args]), {
    cwd: context.cwd,
    env: {
      FAC_PERSONA_PROVIDER: fileURLToPath(import.meta.resolve('../../../evals/persona-provider.js')),
      FAC_JUDGE_PROVIDER: fileURLToPath(import.meta.resolve('../../../evals/judge-provider.js')),
      PROMPTFOO_CONFIG_DIR: evalRunsDir,
      PROMPTFOO_DISABLE_REMOTE_GENERATION: 'true',
      PROMPTFOO_DISABLE_SHARING: 'true',
      PROMPTFOO_DISABLE_TELEMETRY: 'true',
      PROMPTFOO_DISABLE_UPDATE: 'true',
    },
  });

  context.exit(exitCode);
}

export function evalsCommand(context: CliContext): CommandSpec {
  return {
    name: 'evals',
    description: 'Run personas on saved cases with promptfoo and check what they say; calls paid models',
    group: 'Inspect',
    arguments: [
      { syntax: '<folder>', description: `Folder with a ${CONFIG_FILE}` },
      { syntax: '[options...]', description: 'After --, options for promptfoo eval' },
    ],
    examples: [
      { run: 'fac evals evals', explain: 'Run every case' },
      { run: 'fac evals evals -- --filter-metadata persona=reviewer --repeat 3', explain: 'One persona, three times' },
      { run: 'fac evals evals -- --output report.html', explain: 'Also write a report' },
    ],
    action: invocation =>
      promptfoo(context, [
        'eval',
        '--config',
        path.resolve(context.cwd, invocation.text(0), CONFIG_FILE),
        ...invocation.textList(1),
      ]),
    subcommands: [
      {
        name: 'view',
        description: "Open promptfoo's web page to compare past runs",
        group: 'Inspect',
        examples: [{ run: 'fac evals view', explain: 'Open the history of this checkout in the browser' }],
        action: () => promptfoo(context, ['view', '--yes']),
      },
    ],
  };
}
