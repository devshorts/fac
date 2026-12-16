import type { CliContext } from './cli-context.js';
import type { CommandSpec } from './command-spec.js';

import {
  type FactoryConfig,
  isApplyOnboardingStage,
  isCleanupStage,
  isCommandStage,
  isPersonaGroupStage,
  isTrialChecksStage,
  loopTarget,
  type Stage,
} from '../config/schema.js';
import { entrySizesLabel } from '../graph/graph-labels.js';
import { decisionsCommand } from './decisions-command.js';
import { questionsCommand } from './gate-commands.js';
import { graphCommand } from './graph-command.js';
import { keysCommand } from './keys-command.js';
import { LogPrinter } from './log-printer.js';
import { statsCommand } from './stats-command.js';
import { formatTable } from './text-table.js';

export function inspectCommands(context: CliContext): CommandSpec[] {
  return [
    logsCommand(context),
    statsCommand(context),
    decisionsCommand(context),
    workflowCommand(context),
    graphCommand(context),
    personasCommand(context),
    questionsCommand(context),
    keysCommand(context),
  ];
}

function logsCommand(context: CliContext): CommandSpec {
  return {
    name: 'logs',
    description: "Print the latest run's log for a task (formatted agent turns, tool calls and command output)",
    group: 'Inspect',
    arguments: [{ syntax: '<id>', description: 'Task id, e.g. T-001' }],
    options: [
      { flags: '-f, --follow', description: 'Keep printing new lines and later runs until the task rests' },
      { flags: '--raw', description: 'Print the raw JSONL lines instead of the formatted view' },
    ],
    examples: [
      { run: 'fac logs T-001', explain: 'What the latest stage did' },
      { run: 'fac logs T-001 -f', explain: 'Watch live; exits when the task reaches a gate or stops' },
      { run: 'fac logs T-001 --raw | jq .', explain: 'Inspect the raw runner events' },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const printer = new LogPrinter(app, invocation.text(0), { io: context.io, raw: invocation.flag('raw') });
      if (invocation.flag('follow')) {
        await printer.follow(context.sleep);

        return;
      }
      printer.printLatest();
    },
  };
}

function workflowCommand(context: CliContext): CommandSpec {
  return {
    name: 'workflow',
    description: 'List the workflow stages in order with what runs them, their gate, on-fail loop and description',
    group: 'Inspect',
    examples: [{ run: 'fac workflow', explain: 'See the stages from .factory/factory.yaml' }],
    action: async () => {
      const app = await context.openApp();
      context.io.out(formatWorkflow(app.config));
    },
  };
}

function personasCommand(context: CliContext): CommandSpec {
  return {
    name: 'personas',
    description: 'List personas with their runner, model and description',
    group: 'Inspect',
    examples: [{ run: 'fac personas', explain: 'See the personas from .factory/personas/' }],
    action: async () => {
      const app = await context.openApp();
      context.io.out(formatPersonas(app.config));
    },
  };
}

function stageRunner(stage: Stage): string {
  if (isCleanupStage(stage)) {
    return 'cleanup';
  }
  if (isApplyOnboardingStage(stage)) {
    return 'apply-onboarding';
  }
  if (isTrialChecksStage(stage)) {
    return 'trial-checks';
  }
  if (isCommandStage(stage)) {
    return 'command';
  }
  if (isPersonaGroupStage(stage)) {
    return `personas ${stage.personas.map(entry => `${entry.persona}${entrySizesLabel(entry.sizes)}`).join(', ')}`;
  }

  return `persona ${stage.persona}`;
}

/** "build (max 1)" when the stage has onFail; "-" otherwise (no onFail, or an action stage). */
function onFailCell(stage: Stage): string {
  const target = loopTarget(stage);

  return target === undefined ? '-' : `${target.onFail} (max ${target.maxLoops})`;
}

export function formatWorkflow(config: FactoryConfig): string {
  const rows = config.workflow.stages.map(stage => [
    stage.name,
    stageRunner(stage),
    stage.gate,
    onFailCell(stage),
    stage.description,
  ]);

  return formatTable(['STAGE', 'RUNS', 'GATE', 'ON FAIL', 'DESCRIPTION'], rows);
}

export function formatPersonas(config: FactoryConfig): string {
  const rows = [...config.personas.values()].map(persona => [
    persona.name,
    persona.runner,
    persona.model ?? 'default',
    persona.description,
  ]);

  return formatTable(['NAME', 'RUNNER', 'MODEL', 'DESCRIPTION'], rows);
}
