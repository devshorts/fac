import type { CliContext } from '../../cli-context.js';
import type { CommandSpec } from '../../command-spec.js';

import {
  type FactoryConfig,
  isApplyOnboardingStage,
  isCleanupStage,
  isCommandStage,
  isHookStage,
  isPersonaGroupStage,
  isTrialChecksStage,
  loopTarget,
  type Persona,
  personaEntries,
  type Stage,
} from '../../../config/schema.js';
import { escalationLabel } from '../../../config/stages/escalation.js';
import { launchModel } from '../../../config/stages/low-effort.js';
import { entrySizesLabel } from '../../../graph/graph-labels.js';
import { runModelLabel } from '../../../views/run-model-label.js';
import { LogChanges } from '../../output/log-changes.js';
import { LogPrinter } from '../../output/log-printer.js';
import { formatTable } from '../../output/text-table.js';
import { decisionsCommand } from '../gates/decisions-command.js';
import { questionsCommand } from '../gates/gate-commands.js';
import { keysCommand } from '../setup/keys-command.js';
import { layoutCommand } from '../setup/layout-command.js';
import { graphCommand } from './graph-command.js';
import { statsCommand } from './stats-command.js';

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
    layoutCommand(context),
  ];
}

function logsCommand(context: CliContext): CommandSpec {
  return {
    name: 'logs',
    description:
      'Print the log of the latest run, or of every agent of the latest round (formatted turns, tool calls and command output)',
    group: 'Inspect',
    arguments: [{ syntax: '<id>', description: 'Task id, e.g. T-001' }],
    options: [
      {
        flags: '-f, --follow',
        description:
          "Keep printing new lines and later runs until the task rests, or a queued task's brief update ends",
      },
      { flags: '--raw', description: 'Print the raw JSONL lines instead of the formatted view' },
    ],
    examples: [
      { run: 'fac logs T-001', explain: 'What the latest stage did' },
      { run: 'fac logs T-001 -f', explain: 'Watch live; exits when the task reaches a gate or stops' },
      { run: 'fac logs T-002 -f', explain: 'Read the reply to `fac say` on a queued task; exits when the update ends' },
      { run: 'fac logs T-001 --raw | jq .', explain: 'Inspect the raw runner events' },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const printer = new LogPrinter(app, invocation.text(0), { io: context.io, raw: invocation.flag('raw') });
      if (invocation.flag('follow')) {
        const changes = new LogChanges(context.timers);

        try {
          await printer.follow(files => changes.next(files));
        } finally {
          changes.close();
        }

        return;
      }
      printer.printLatest();
    },
  };
}

function workflowCommand(context: CliContext): CommandSpec {
  return {
    name: 'workflow',
    description:
      'List the workflow stages in order with what runs them, their gate, on-fail loop, escalation and description',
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
    description: 'List personas with their runner, model, what low-effort fix runs use and description',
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
  if (isHookStage(stage)) {
    return 'hook';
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

/** `escalationLabel` of the stage's persona, or of each persona that escalates, after its name; "-" when none does. */
function escalationCell(stage: Stage): string {
  const labels = personaEntries(stage).flatMap(({ persona, escalate }) => {
    if (escalate === undefined) {
      return [];
    }
    const label = escalationLabel(escalate);

    return [isPersonaGroupStage(stage) ? `${persona} ${label}` : label];
  });

  return labels.length === 0 ? '-' : labels.join('; ');
}

export function formatWorkflow(config: FactoryConfig): string {
  const rows = config.workflow.stages.map(stage => [
    stage.name,
    stageRunner(stage),
    stage.gate,
    onFailCell(stage),
    escalationCell(stage),
    stage.description,
  ]);

  return formatTable(['STAGE', 'RUNS', 'GATE', 'ON FAIL', 'ESCALATE', 'DESCRIPTION'], rows);
}

/** The model and effort the persona's low-effort fix runs launch with; "-" without a lowEffort block. */
function lowEffortCell(persona: Persona): string {
  const label = runModelLabel({ kind: 'persona', ...launchModel(persona, true) });

  return persona.lowEffort === undefined || label === undefined ? '-' : label;
}

export function formatPersonas(config: FactoryConfig): string {
  const rows = [...config.personas.values()].map(persona => [
    persona.name,
    persona.runner,
    persona.model ?? 'default',
    lowEffortCell(persona),
    persona.description,
  ]);

  return formatTable(['NAME', 'RUNNER', 'MODEL', 'LOW EFFORT', 'DESCRIPTION'], rows);
}
