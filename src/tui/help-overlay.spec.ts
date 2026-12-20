import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { packageDefaultsDir } from '../config/init.js';
import { CUSTOM_KEYS_FILE, customKeys } from '../testing/key-overrides.js';
import { lineAt } from '../testing/line-at.js';
import { helpLines } from './help-overlay.js';
import { DEFAULT_KEY_BINDINGS, type KeyBindingSet } from './key-binding-set.js';
import { KEY_BINDINGS, REORDER_TERMINAL_NOTE } from './key-bindings.js';
import { lineText } from './text/styled-text.js';

function readReadme(): string {
  return fs.readFileSync(path.join(path.dirname(packageDefaultsDir()), 'README.md'), 'utf8');
}

describe('README', () => {
  it('repeats the reorder terminal note from the ? overlay verbatim', () => {
    expect(readReadme()).toContain(REORDER_TERMINAL_NOTE);
  });

  it('says that esc clears the status message and the search', () => {
    expect(readReadme()).toMatch(
      /^\| esc +\| step back one level: .*clear the search and the status message or error/m
    );
  });

  it('describes the cancel key after the queue keys, in the words of the key table', () => {
    const readme = fs.readFileSync(path.join(path.dirname(packageDefaultsDir()), 'README.md'), 'utf8');
    const rows = readme.split('\n').filter(line => line.startsWith('| '));
    const queueRow = rows.findIndex(line => line.startsWith('| T/shift+home, B/shift+end '));
    const description = KEY_BINDINGS.find(row => row.action === 'cancel-task')?.description ?? '';

    expect(rows[queueRow + 1]).toMatch(/^\| x /);
    expect(rows[queueRow + 1]?.toLowerCase()).toContain(description.toLowerCase());
  });
});

describe('the layout keys', () => {
  it.each(['ask-layout', 'undo-layout', 'reset-layout'] as const)(
    'has %s in the ? overlay and the README key table',
    action => {
      const key = DEFAULT_KEY_BINDINGS.keyText(action, 'dashboard');
      const description = KEY_BINDINGS.find(row => row.action === action)?.description ?? '';

      expect(
        overlayText(DEFAULT_KEY_BINDINGS).some(line => line.startsWith(`${key} `) && line.endsWith(description))
      ).toBe(true);

      expect(readReadme().toLowerCase()).toMatch(new RegExp(`^\\| ${key} +\\| ${description}`.toLowerCase(), 'm'));
    }
  );
});

describe('the brainstorm keys', () => {
  it.each([
    { action: 'toggle-brainstorm', scope: 'dashboard' },
    { action: 'form-toggle-brainstorm', scope: 'new-task-text' },
  ] as const)('has $action in the ? overlay and the README key table', ({ action, scope }) => {
    const key = DEFAULT_KEY_BINDINGS.keyText(action, scope);
    const description = KEY_BINDINGS.find(row => row.action === action)?.description ?? '';

    expect(
      overlayText(DEFAULT_KEY_BINDINGS).some(line => line.startsWith(`${key} `) && line.endsWith(description))
    ).toBe(true);

    const row = readReadme()
      .split('\n')
      .find(line => line.startsWith(`| ${key} `));

    expect(row?.toLowerCase()).toContain(`| ${description.toLowerCase()}`);
  });
});

function overlayText(keys: KeyBindingSet): string[] {
  return helpLines(100, keys).map(lineText);
}

/** The blanks before every description, read from the row of the up/k keys. */
function descriptionIndent(text: readonly string[]): string {
  const row = text.find(line => line.startsWith('up/k ')) ?? '';

  return ' '.repeat(row.indexOf('Select the previous task'));
}

describe('helpLines', () => {
  it('lists the sort key', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);

    expect(text.some(line => line.startsWith('O') && line.includes('Sort the list: default, id, status, title'))).toBe(
      true
    );
  });

  it('lists the divider keys', () => {
    const text = helpLines(100, DEFAULT_KEY_BINDINGS).map(lineText);

    expect(text.some(line => line.startsWith('<') && line.includes('Move the divider up or left'))).toBe(true);

    expect(text.some(line => line.startsWith('>') && line.includes('Move the divider down or right'))).toBe(true);

    expect(text.some(line => line.startsWith('=') && line.includes('where the layout puts it'))).toBe(true);
  });

  it('lists the cancel key first in the task actions', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);
    const taskActions = text.indexOf('Task actions: in the list and the task view');

    expect(text[taskActions + 1]).toMatch(/^x +Cancel /);
    expect(text.filter(line => line.startsWith('x '))).toHaveLength(1);
  });

  it('lists the dashboard pane keys and the prompt section', () => {
    const text = helpLines(100, DEFAULT_KEY_BINDINGS).map(lineText).join('\n');

    expect(text).toMatch(/^m +Type a message to the selected task in the detail pane$/m);
    expect(text).toMatch(/^i +Show or hide branch, worktree, session and resume in the pane$/m);
    expect(text).toMatch(/^u +Count the changed files and lines of the selected task again$/m);
    expect(text).toContain('In the task list: prompt');
    expect(text).toMatch(/^esc +Leave the prompt; the draft stays$/m);
  });

  it('names the key that focuses the gate questions and the keys that work there', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);
    const start = text.indexOf('Gate questions: task list and Input tab');

    expect(text.join('\n')).toMatch(/^right\/l\/tab +Answer the gate questions in the detail pane$/m);

    expect(text.slice(start + 1, start + 13).map(line => line.split(/ {2,}/))).toEqual([
      ['up/k', 'Highlight the previous option, or scroll up'],
      ['down/j', 'Highlight the next option, or scroll down'],
      ['enter/space', 'Pick or clear the option; on Other, type your own answer'],
      ['a', 'Send the answers, or approve if none are asked (asks first)'],
      ['esc/left/h', 'Return to the task list'],
      ['enter/esc', 'While typing: stop; the text stays'],
      ['y', 'When asked: send the answers to the gate'],
      ['n/esc', 'When asked: send nothing; the picks stay'],
      ['m', 'In the Input tab: type a message to the task'],
      ['esc/left/h', 'In the Input tab: focus the tab bar'],
      ['enter', "In the Input tab's message: send it"],
      ['esc', "In the Input tab's message: leave it; the draft stays"],
    ]);

    expect(start).toBeGreaterThan(text.indexOf('In the task list: prompt'));
    expect(text.indexOf('In the task list: talking at a gate')).toBe(start + 14);
    expect(start).toBeLessThan(text.indexOf('In the new-task form'));
  });

  it('lists the key that clears the search and the status message', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS).join('\n');

    expect(text).toMatch(/^esc +Clear the search and the status message or error/m);
  });

  it('names the keys of the panes, of the Overview cards and of Brief and Log inside a tab', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);
    const start = text.indexOf('Task view: inside a tab');

    expect(text.slice(start + 1, start + 11).map(line => line.split(/ {2,}/))).toEqual([
      ['tab', 'On a tab with several panes, focus the next pane'],
      ['shift+tab', 'On a tab with several panes, focus the previous pane'],
      ['tab', 'Overview: next card (Stage times, Sent back reason, Now, Changes)'],
      ['shift+tab', 'Overview: previous card (Brief, Decisions, Links)'],
      ['up/k', 'On Overview, scroll the card up or select the previous link'],
      ['down/j', 'On Overview, scroll the card down or select the next link'],
      ['up/k', 'On Brief and Log, scroll up; at the top, focus the tab bar'],
      ['down/j', 'On Brief and Log, scroll down'],
      ['esc', 'Focus the tab bar'],
      ['u', 'On Overview, read the changed files from git again'],
    ]);
  });

  it('names the task files in the Context section', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);
    const start = text.indexOf('Task view: Context');

    expect(text.slice(start + 1, start + 8).map(line => line.split(/ {2,}/))).toEqual([
      ['up/k', 'Select the previous task file; at the top, focus the tab bar'],
      ['down/j', 'Select the next task file'],
      ['right/enter/l', 'Read the selected task file'],
      ['esc', 'Focus the tab bar'],
      ['up/k', 'Scroll the task file up'],
      ['down/j', 'Scroll the task file down'],
      ['esc', 'Return to the task files'],
    ]);
  });

  it('names the changed files, the diff and the message input in the Files section', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);
    const start = text.indexOf('Task view: Files');

    expect(text.slice(start + 1, start + 17).map(line => line.split(/ {2,}/))).toEqual([
      ['up/k', 'Select the previous row; at the top, focus the tab bar'],
      ['down/j', 'Select the next file or folder'],
      ['right/enter/l', "Show the selected file's diff; on a folder, expand or enter it"],
      ['space', 'Collapse or expand the selected folder'],
      ['/', 'Find changed files by path; enter keeps the search'],
      ['esc', 'Clear the search, or focus the tab bar'],
      ['up/k', 'Scroll the diff up'],
      ['down/j', 'Scroll the diff down'],
      ['[', 'Select the previous hunk'],
      [']', 'Select the next hunk'],
      ['e', 'Show more lines of a long diff'],
      ['u', 'Reload the changes from git'],
      ['m', 'Ask the agent about the selected lines'],
      ['esc', 'Return to the changed files'],
      ['enter', 'Send the message with the file and lines attached'],
      ['esc', 'Close the message input; the draft stays'],
    ]);

    expect(start).toBeGreaterThan(text.indexOf('Task view: Context'));
    expect(start).toBeLessThan(text.indexOf('Task view: Chat input'));
  });

  it('lists the Timing key in the tab bar and the Timing keys in their section', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);
    const tabs = text.slice(text.indexOf('Task view: tab bar') + 1, text.indexOf('Task view: inside a tab'));
    const start = text.indexOf('Task view: Timing');

    expect(tabs.map(line => line.split(/ {2,}/))).toContainEqual([
      'Z',
      'Show the Timing tab, longest tool calls first',
    ]);

    expect(text.slice(start + 1, start + 5).map(line => line.split(/ {2,}/))).toEqual([
      ['up/k', 'Scroll the tool calls up; at the top, focus the tab bar'],
      ['down/j', 'Scroll the tool calls down'],
      ['/', 'Find tool calls by tool name or input; enter keeps the search'],
      ['esc', 'Clear the search, or focus the tab bar'],
    ]);
  });

  it('lists the approve prompt keys', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);
    const start = text.indexOf('In the approve prompt');

    expect(text.slice(start + 1, start + 5).map(line => line.split(/ {2,}/))).toEqual([
      ['y', 'Approve the gate, or create the proposed tasks'],
      ['n/esc', 'Cancel and leave the task unchanged'],
      ['up/k', 'Scroll the file up'],
      ['down/j', 'Scroll the file down'],
    ]);
  });

  it('lists the control tab keys', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);
    const start = text.indexOf('In the control tab');

    expect(text.slice(start + 1, start + 3).map(line => line.split(/ {2,}/))).toEqual([
      ['ctrl+\\', 'Switch between the tasks and control tabs'],
      ['enter', 'Start the control session again'],
    ]);
  });

  it('keeps the section order and b between p and s', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);

    const headings = [
      'In the task list: navigation',
      'In the task list: queue',
      'Task actions: in the list and the task view',
      'In the task list: views',
      'In the list and the task view',
      'In the task list: prompt',
      'Gate questions: task list and Input tab',
      'In the new-task form',
      'Task view: tab bar',
      'Task view: inside a tab',
      'Task view: Context',
      'Task view: Files',
      'Task view: Timing',
      'Task view: Chat input',
      'In the approve prompt',
      'In the stage picker',
      'In the control tab',
      'In the graph',
      'In the decisions log',
      'In this help',
    ];

    const taskActions = text.slice(text.indexOf('Task actions: in the list and the task view') + 1);
    const keys = taskActions.map(line => line.split(/ {2,}/)[0]);

    expect(text.filter(line => headings.includes(line))).toEqual(headings);
    expect(keys.slice(keys.indexOf('p'), keys.indexOf('p') + 3)).toEqual(['p', 'b', 's']);
  });

  it('lists n and the new-task form keys', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);
    const section = text.slice(text.indexOf('In the new-task form'));

    expect(text.some(line => /^n +New task: type what it should do$/.test(line))).toBe(true);

    expect(section.slice(1, 4).map(line => line.split(/ {2,}/)[0])).toEqual(['enter', 'ctrl+b', 'esc']);
  });

  it('starts every description at the column the longest default keys need', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);

    expect(text).toContain('up/k                   Select the previous task');
    expect(text).toContain('J/shift+down/alt+down  Move the queued task down one place');
  });

  it('prints the keys that follow a lost prompt on their own line', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);
    const keyLine = text.indexOf('esc/enter/up/down/left/right');

    expect(text[keyLine + 1]).toBe(
      `${descriptionIndent(text)}Task left the list, takes no messages or left the gate: use list keys`
    );
  });

  it('prints keys too long for the column on their own line', () => {
    const text = overlayText(customKeys({ dashboard: { new: ['ctrl+n', 'alt+n', 'ctrl+alt+n'] } }));

    const keyLine = text.indexOf('ctrl+n/alt+n/ctrl+alt+n');
    expect(text[keyLine + 1]).toBe(`${descriptionIndent(text)}New task: type what it should do`);
  });

  it('ends with the mouse note and names no file while no key is customized', () => {
    const text = overlayText(DEFAULT_KEY_BINDINGS);

    expect(text.at(-1)).toBe('While mouse mode is on, Option-drag selects text in iTerm2; M turns mouse mode off.');
    expect(text).toContain(REORDER_TERMINAL_NOTE.split('\n')[0]);
  });

  it('ends with the keybindings file once it sets an action', () => {
    const lines = helpLines(100, customKeys({ dashboard: { approve: ['g'], graph: ['G'] } }));

    expect(lineText(lineAt(lines, -1))).toBe(`Custom keys from ${CUSTOM_KEYS_FILE}; fac keys lists them.`);
    expect(lines.at(-1)?.spans.every(piece => piece.tone === 'dim')).toBe(true);
  });

  it.each(['queue-up', 'queue-down', 'queue-top', 'queue-bottom'] as const)(
    'hides the reorder note when %s is customized',
    action => {
      const text = overlayText(customKeys({ dashboard: { [action]: ['ctrl+g'] } })).join('\n');

      for (const line of REORDER_TERMINAL_NOTE.split('\n')) {
        expect(text).not.toContain(line);
      }
    }
  );

  it('names the mouse key in effect in the mouse note', () => {
    const remapped = overlayText(customKeys({ dashboard: { 'toggle-mouse': ['ctrl+o', 'O'] } })).join('\n');
    const unbound = overlayText(customKeys({ dashboard: { 'toggle-mouse': [] } }));

    expect(remapped).toContain('Option-drag selects text in iTerm2; ctrl+o turns mouse mode off.');
    expect(unbound).toContain('While mouse mode is on, Option-drag selects text in iTerm2.');
  });
});
