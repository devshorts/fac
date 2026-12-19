import type { CollectedOutput } from '../../../process/collected-output.js';
import type { CliContext } from '../../cli-context.js';
import type { CommandSpec } from '../../command-spec.js';

import { BOARDS_NOT_PUBLISHED_PREFIX } from '../../../engine/app/board-publisher.js';
import { recordedArtifactText } from '../gates/gate-commands.js';

export function publishBoardsCommand(context: CliContext): CommandSpec {
  return {
    name: 'publish-boards',
    description:
      "Publish the design boards of a task's gate to claude.ai as one canvas and record its link (the design stage runs this before its gate)",
    group: 'Internal',
    arguments: [{ syntax: '<id>', description: 'Task id, e.g. T-001' }],
    examples: [{ run: 'fac publish-boards T-001', explain: 'Publish the boards again, e.g. after claude.ai was down' }],
    action: async invocation => {
      const app = await context.openApp();
      const taskId = invocation.text(0);
      const outcome = await app.publishBoards(taskId);
      if (outcome.kind === 'noBoards') {
        return;
      }
      printClaudeOutput(context, outcome.claude);

      if (outcome.kind === 'published') {
        context.io.out(recordedArtifactText(taskId, outcome.url, outcome.stage));
      } else {
        context.io.out(`${BOARDS_NOT_PUBLISHED_PREFIX}${outcome.reason}`);
        context.exit(1);
      }
    },
  };
}

function printClaudeOutput(context: CliContext, claude: CollectedOutput | undefined): void {
  const stderr = claude?.stderr.trimEnd() ?? '';
  const stdout = claude?.stdout.trimEnd() ?? '';
  if (stderr !== '') {
    context.io.err(stderr);
  }
  if (stdout !== '') {
    context.io.out(stdout);
  }
}
