import { parse as parseYaml } from 'yaml';

import type { LayoutProblem } from '../tui/layout/layout-source.js';
import type { CliContext } from './cli-context.js';
import type { CommandSpec } from './command-spec.js';

import { FactoryConfigError } from '../config/loader.js';
import { errorMessage, FactoryError } from '../engine/errors.js';
import { withSavedRatio } from '../tui/layout/dashboard-ratio.js';
import { layoutJsonSchema } from '../tui/layout/layout-json-schema.js';
import { shownLayout } from '../tui/layout/layout-problem-text.js';
import { LayoutStore } from '../tui/layout/layout-store.js';
import { FileUiPreferences } from '../tui/ui-preferences.js';

const INVALID_LAYOUT = 'Invalid layout';

export function layoutCommand(context: CliContext): CommandSpec {
  return {
    name: 'layout',
    description: 'Show the layout of the TUI; its subcommands change, undo and describe it',
    group: 'Inspect',
    examples: [
      { run: 'fac layout', explain: 'Print the layout in effect as JSON, like fac layout show' },
      { run: 'fac layout undo', explain: 'Go back to the layout before, also when the TUI is hard to use' },
    ],
    action: () => {
      show(context);
    },
    subcommands: [
      showCommand(context),
      applyCommand(context),
      undoCommand(context),
      resetCommand(context),
      schemaCommand(context),
    ],
  };
}

function showCommand(context: CliContext): CommandSpec {
  return {
    name: 'show',
    description: 'Print the layout in effect as JSON, with the divider where you left it',
    group: 'Inspect',
    examples: [{ run: 'fac layout show > layout.json', explain: 'Start a layout of your own from the current one' }],
    action: () => {
      show(context);
    },
  };
}

function applyCommand(context: CliContext): CommandSpec {
  return {
    name: 'apply',
    description: 'Replace the layout with the one in a file; an invalid one changes nothing',
    group: 'Inspect',
    options: [{ flags: '--file <path>', description: 'A JSON or YAML file that follows fac layout schema' }],
    examples: [
      {
        run: 'fac layout apply --file layout.json',
        explain: 'Check the layout and save it; a running TUI shows it within a second',
      },
    ],
    action: invocation => {
      const file = invocation.optionText('file');
      if (file === undefined) {
        throw new FactoryError('Name the file with the layout: fac layout apply --file <path>.');
      }
      apply(context, file);
    },
  };
}

function undoCommand(context: CliContext): CommandSpec {
  return {
    name: 'undo',
    description: 'Restore the layout before the last apply or reset; repeat it to go back further',
    group: 'Inspect',
    examples: [{ run: 'fac layout undo', explain: 'Take back the last change; fac keeps 20 layouts' }],
    action: () => {
      if (storeOf(context).undo() === 'nothing-to-undo') {
        throw new FactoryError('No earlier layout. fac layout reset restores the default.');
      }
      context.io.out('Restored the layout before.');
    },
  };
}

function resetCommand(context: CliContext): CommandSpec {
  return {
    name: 'reset',
    description: 'Restore the default layout and divider',
    group: 'Inspect',
    examples: [{ run: 'fac layout reset', explain: 'Drop your layout; fac layout undo brings it back' }],
    action: () => {
      const { changed } = storeOf(context).reset();

      context.io.out(changed ? 'Restored the default layout.' : 'The layout is already the default.');
    },
  };
}

function schemaCommand(context: CliContext): CommandSpec {
  return {
    name: 'schema',
    description: 'Print the JSON Schema of a layout: every node type and widget, what it shows and its minimum size',
    group: 'Inspect',
    examples: [
      { run: 'fac layout schema', explain: 'What a layout file may contain' },
      { run: "fac layout schema | jq '.$defs.Widget.oneOf'", explain: 'List the widgets' },
    ],
    action: () => {
      context.io.out(asJson(layoutJsonSchema()));
    },
  };
}

function storeOf(context: CliContext): LayoutStore {
  return new LayoutStore(context.userConfig);
}

function show(context: CliContext): void {
  const { layout, problem } = storeOf(context).current();
  if (problem !== undefined) {
    context.io.err(problemText(problem));
  }

  context.io.out(asJson(withSavedRatio(layout, new FileUiPreferences(context.userConfig.uiPreferencesFile))));
}

function problemText(problem: LayoutProblem): string {
  const { message } = new FactoryConfigError(
    problem.issues.map(issue => ({ ...issue, file: problem.file })),
    INVALID_LAYOUT
  );

  return `${message}\nShowing ${shownLayout(problem)}.`;
}

function apply(context: CliContext, file: string): void {
  const result = storeOf(context).apply(parseLayoutFile(file, context.readFile(file)));
  if (!result.ok) {
    throw new FactoryConfigError(
      result.issues.map(issue => ({ ...issue, file })),
      INVALID_LAYOUT
    );
  }

  context.io.out(
    result.changed ? 'Applied the layout. fac layout undo restores the one before.' : 'The layout is already like that.'
  );
}

/** JSON is YAML too. */
function parseLayoutFile(file: string, text: string): unknown {
  try {
    return parseYaml(text);
  } catch (error) {
    throw new FactoryError(`${file}: invalid YAML: ${errorMessage(error)}`);
  }
}

function asJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
