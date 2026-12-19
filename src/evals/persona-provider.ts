import type { ApiProvider, CallApiContextParams, ProviderResponse } from 'promptfoo';

import path from 'node:path';
import { z } from 'zod';

import { loadFactoryConfig } from '../config/loader.js';
import { errorMessage } from '../engine/errors.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { LoggedShellRunner } from '../process/logged-shell-runner.js';
import { CaseVarsSchema } from './case-sandbox.js';
import { type CallOptions, controlOf, type EvalHost, systemEvalHost } from './eval-host.js';
import { PersonaCaseRunner } from './persona-case-runner.js';

const OptionsSchema = z.object({
  config: z.object({
    /** Folder of the promptfoo config, which promptfoo adds. */
    basePath: z.string(),
    /** Replaces the personas' own. */
    model: z.string().optional(),
  }),
});

/**
 * Lets promptfoo run a persona on a case. It uses the .factory of the checkout that holds the cases, so a branch that
 * edits a persona measures its edit.
 */
export default class PersonaProvider implements ApiProvider {
  private readonly settings: z.infer<typeof OptionsSchema>['config'];

  constructor(
    options: unknown,
    private readonly host: EvalHost = systemEvalHost()
  ) {
    this.settings = OptionsSchema.parse(options).config;
  }

  async callApi(_prompt: string, context?: CallApiContextParams, options?: CallOptions): Promise<ProviderResponse> {
    try {
      const { basePath, model } = this.settings;
      const { env, environment, git, launcher, runners } = this.host;
      const vars = CaseVarsSchema.parse(context?.vars);
      const paths = new FactoryPaths(git.checkoutRoot(basePath));
      const config = loadFactoryConfig(paths);
      const { evalRunsDir } = new FactoryPaths(git.mainRepoRoot(basePath));
      const logDir = path.join(evalRunsDir, 'logs', `${path.basename(vars.case)}-${env.uuid().slice(0, 8)}`);

      const runner = new PersonaCaseRunner({
        repoRoot: paths.repoRoot,
        config,
        runners: runners(config.workflow.ollamaUrl),
        shell: new LoggedShellRunner(launcher, env),
        git,
        env,
        environment,
      });

      const caseDir = path.resolve(basePath, vars.case);
      const { output, costUsd } = await runner.run({ vars, caseDir, model, logDir, control: controlOf(options) });

      return { output, cost: costUsd, metadata: { logDir } };
    } catch (error) {
      return { error: errorMessage(error) };
    }
  }

  id(): string {
    return `fac:${this.settings.model ?? 'persona model'}`;
  }
}
