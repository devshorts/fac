import type { CliContext } from '../../cli-context.js';
import type { ArgumentSpec, CommandSpec, Invocation } from '../../command-spec.js';

import { FactoryError } from '../../../engine/errors.js';
import { declaredGateNote } from '../../../engine/workflow/stage-lookup.js';
import { configForTask } from '../../../engine/workflow/task-workflow.js';
import {
  BOARDS_NOT_PUBLISHED,
  classifyPreview,
  describeMarkdownFiles,
  type GateOption,
  type GateQuestion,
  type GateQuestions,
  hasUnpublishedBoards,
  stageMarkdownFiles,
} from '../../../tasks/gate-questions.js';
import { parseGateAnswers } from '../../../tasks/gate-reply.js';
import { type BoardLink, boardLinkLabel, gateBoardLinks } from '../../../views/gate-boards.js';
import { localBoardUrl } from '../../../views/local-board-url.js';
import { answeredText } from '../../../views/start-outcome.js';
import { answerCommandLine } from '../../../views/task-commands.js';
import { formatOnboardingReview } from '../../output/onboarding-review-text.js';
import { requestSource, SOURCE_OPTION } from '../tasks/request-source.js';

const ID_ARGUMENT: ArgumentSpec = { syntax: '<id>', description: 'Task id, e.g. T-001' };

export function questionsCommand(context: CliContext): CommandSpec {
  return {
    name: 'questions',
    description: 'Show the open questions of the gate a task waits on, as text or as JSON for the factory skill',
    group: 'Inspect',
    arguments: [ID_ARGUMENT],
    options: [{ flags: '--json', description: 'Print the questions as GateQuestions JSON' }],
    examples: [
      { run: 'fac questions T-001', explain: 'Read the questions T-001 waits on' },
      { run: 'fac questions T-001 --json', explain: 'Machine-readable questions for the factory skill' },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const taskId = invocation.text(0);
      const gate = app.gateQuestions(taskId);
      if (invocation.flag('json')) {
        context.io.out(JSON.stringify(gate, null, 2));

        return;
      }
      const { task } = app.getTask(taskId);
      const config = configForTask(app.config, task);
      const files = stageMarkdownFiles(config, gate.stage);
      const note = declaredGateNote(config.workflow, task);
      const onboarding = app.onboardingReview(taskId, { color: context.io.isTerminal });
      const review = onboarding === undefined ? undefined : formatOnboardingReview(onboarding);

      const taskDir = app.paths.taskDir(taskId);
      const boards = gateBoardLinks(gate, name => localBoardUrl({ taskId, taskDir, name }, undefined));

      context.io.out(
        formatGateQuestions(gate, { taskId, taskDir: app.paths.relativeTaskDir(taskId), files, boards, note, review })
      );
    },
  };
}

export function answerCommand(context: CliContext): CommandSpec {
  return {
    name: 'answer',
    description:
      "Answer a gate's questions by id; the stage re-runs once with your answers, then the task goes past the gate",
    group: 'Steering',
    arguments: [ID_ARGUMENT],
    options: [
      {
        flags: '--json <answers>',
        description: 'Answers as JSON: {"answers":{"<question id>":"<option label or your text>"},"notes":"..."}',
      },
      { flags: '--file <path>', description: 'Read the answers JSON from a file instead' },
      SOURCE_OPTION,
    ],
    examples: [
      { run: 'fac answer T-001 --json \'{"answers":{"session-store":"Redis"}}\'', explain: 'Pick an option' },
      {
        run: 'fac answer T-001 --json \'{"answers":{"formats":["CSV","JSON"]},"notes":"Ship CSV first"}\'',
        explain: 'Pick several options and add a note',
      },
      { run: 'fac answer T-001 --file answers.json', explain: 'Read the answers from a file' },
      {
        run: 'fac answer T-001 --json \'{"answers":{"store":"Redis"}}\' --source skill',
        explain: 'Answer from a Claude session',
      },
    ],
    action: async invocation => {
      const taskId = invocation.text(0);
      const answers = parseGateAnswers(answersText(context, invocation));
      const source = requestSource(invocation);
      const app = await context.openApp();
      context.io.out(answeredText(taskId, app.answer(taskId, answers, source)));
    },
  };
}

export function artifactCommand(context: CliContext): CommandSpec {
  return {
    name: 'artifact',
    description: 'Record the published design canvas URL for a task',
    group: 'Steering',
    arguments: [ID_ARGUMENT],
    options: [{ flags: '--url <url>', description: 'The https:// URL of the published canvas' }],
    examples: [
      { run: 'fac artifact T-001 --url https://claude.ai/artifact/abc', explain: 'Record the canvas link for T-001' },
    ],
    action: async invocation => {
      const taskId = invocation.text(0);
      const url = invocation.optionText('url');
      if (url === undefined) {
        throw new FactoryError('Give the canvas URL with --url <url>.');
      }
      const app = await context.openApp();
      context.io.out(recordedArtifactText(taskId, url, app.recordArtifact(taskId, url)));
    },
  };
}

/** What fac prints after it records a canvas link; stage is the gate it marked published, if any. */
export function recordedArtifactText(taskId: string, url: string, stage: string | undefined): string {
  const marked = stage === undefined ? '' : ` Marked the boards of gate "${stage}" published.`;

  return `Recorded ${url} for ${taskId}.${marked}`;
}

function answersText(context: CliContext, invocation: Invocation): string {
  const json = invocation.optionText('json');
  const file = invocation.optionText('file');
  if (json !== undefined && file !== undefined) {
    throw new FactoryError('Use --json or --file, one at a time.');
  }
  if (json !== undefined) {
    return json;
  }
  if (file !== undefined) {
    return context.readFile(file);
  }
  throw new FactoryError('Give the answers with --json <answers> or --file <path>.');
}

export interface GateQuestionsTarget {
  taskId: string;
  /** Task folder relative to the repo root, e.g. .factory/tasks/T-001 */
  taskDir: string;
  /** Markdown files the stage writes for humans. */
  files: readonly string[];
  /** The canvas or the boards, printed under the heading. */
  boards: readonly BoardLink[];
  /** Printed on the line after the heading when defined. */
  note?: string;
  /** Printed after the questions and before the answer hints when defined (fac onboard's review). */
  review?: string;
}

/** The human-readable `fac questions` output. */
export function formatGateQuestions(gate: GateQuestions, target: GateQuestionsTarget): string {
  const title = `${target.taskId} waits at "${gate.stage}": ${gate.summary}`;
  const notes = [target.note, hasUnpublishedBoards(gate) ? BOARDS_NOT_PUBLISHED : undefined];
  const links = target.boards.map(link => `${boardLinkLabel(link)}: ${link.url}`);
  const heading = [title, ...notes.filter(line => line !== undefined), ...links].join('\n');
  const [first] = gate.questions;
  if (first === undefined) {
    const files = describeMarkdownFiles(target.files);

    return [
      heading,
      ...(target.review === undefined ? [] : ['', target.review]),
      '',
      `No questions to answer. Read ${files} in ${target.taskDir}/, then run fac approve ${target.taskId} or ` +
        `fac reply ${target.taskId} "<changes>".`,
    ].join('\n');
  }

  const blocks = gate.questions.map((question, index) => formatQuestion(question, index + 1));

  const hints = [
    `Answer: ${answerCommandLine(target.taskId, first)}`,
    `Continue without answering: fac approve ${target.taskId}`,
  ];

  const review = target.review === undefined ? [] : [target.review];

  return [heading, ...blocks, ...review, hints.join('\n')].join('\n\n');
}

function formatQuestion(question: GateQuestion, number: number): string {
  const pick = question.multiSelect ? 'pick one or more' : 'pick one';
  const options = question.options.flatMap(formatOption);

  return [`${number}. ${question.question} [${question.id}, ${pick}]`, ...options, '   - Other: your own answer'].join(
    '\n'
  );
}

function formatOption(option: GateOption): string[] {
  return [`   - ${option.label}: ${option.description}`, ...previewLines(option).map(line => `     ${line}`)];
}

function previewLines(option: GateOption): string[] {
  if (option.preview === undefined) {
    return [];
  }
  const preview = classifyPreview(option.preview);

  return preview.kind === 'url' ? [preview.url] : preview.lines;
}
