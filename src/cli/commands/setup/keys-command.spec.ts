import { afterEach, describe, expect, it } from 'vitest';

import { FactoryConfigError } from '../../../config/loader.js';
import { FactoryError } from '../../../engine/errors.js';
import { KeybindingsFileFixture } from '../../../testing/keybindings-file-fixture.js';
import { RecordingCliContext } from '../../../testing/recording-cli-context.js';
import { KEY_BINDINGS } from '../../../tui/key-bindings.js';
import { KEY_SCOPES } from '../../../tui/key-scopes.js';
import { buildProgram } from '../../program.js';

const fixtures: KeybindingsFileFixture[] = [];

function owned(fixture: KeybindingsFileFixture): KeybindingsFileFixture {
  fixtures.push(fixture);

  return fixture;
}

afterEach(() => {
  fixtures.splice(0).forEach(fixture => {
    fixture.dispose();
  });
});

/** Runs `fac keys` with no repo to open, so a command that opened the app would fail. */
async function facKeys(fixture: KeybindingsFileFixture, ...flags: string[]): Promise<string> {
  const context = new RecordingCliContext(
    () => {
      throw new Error('fac keys opens no repo');
    },
    { userConfig: fixture.paths }
  );

  await buildProgram(context).parseAsync(['keys', ...flags], { from: 'user' });

  return context.out.join('\n');
}

describe('fac keys', () => {
  it('prints every action of every context, in order, without a file', async () => {
    const fixture = owned(KeybindingsFileFixture.missing());

    const lines = (await facKeys(fixture)).split('\n');

    expect(lines.slice(0, 5)).toEqual([
      `${fixture.file} (not found, using defaults)`,
      '',
      'dashboard',
      '  up                      up/k',
      '  down                    down/j',
    ]);

    expect(lines.filter(line => /^[a-z-]+$/.test(line))).toEqual([...KEY_SCOPES]);
    expect(lines.filter(line => line.startsWith('  '))).toHaveLength(KEY_BINDINGS.flatMap(row => row.scopes).length);
    expect(lines).toContain('  help-close              any other key');
    expect(lines.join('\n')).not.toContain('(user)');
  });

  it('lists the keys that move between the Overview cards', async () => {
    const lines = (await facKeys(owned(KeybindingsFileFixture.missing()))).split('\n');
    const overview = lines.slice(lines.indexOf('overview') + 1, lines.indexOf('text'));

    expect(overview).toContain('  next-card               tab');
    expect(overview).toContain('  prev-card               shift+tab');
  });

  it('lists the keys of the gate questions', async () => {
    const lines = (await facKeys(owned(KeybindingsFileFixture.missing()))).split('\n');
    const start = lines.indexOf('gate');

    expect(lines).toContain('  focus-gate              right/l/tab');

    expect(lines.slice(start + 1, start + 16)).toEqual([
      '  gate-up                 up/k',
      '  gate-down               down/j',
      '  gate-pick               enter/space',
      '  gate-submit             a',
      '  gate-leave              esc/left/h',
      '  gate-talk-focus         t',
      '  open-boards             w',
      '  toggle-brainstorm       H',
      '  toggle-mouse            M',
      '  help                    ?',
      '  toggle-edit-mode        V',
      '  ask-layout              E',
      '  undo-layout             U',
      '  reset-layout            0',
      '  quit                    q',
    ]);
  });

  it('lists the keys of the gate tab and of the prompt in it', async () => {
    const lines = (await facKeys(owned(KeybindingsFileFixture.missing()))).split('\n');
    const gateTab = lines.slice(lines.indexOf('gate-tab') + 1, lines.indexOf('gate-tab-prompt'));
    const prompt = lines.slice(lines.indexOf('gate-tab-prompt') + 1, lines.indexOf('tabs'));

    expect(gateTab).toContain('  focus-prompt            m');
    expect(gateTab).toContain('  nav-back                esc/left/h');

    expect(prompt.filter(line => line !== '')).toEqual([
      '  send-prompt             enter',
      '  nav-back                esc',
    ]);
  });

  it('lists the keys of an own answer, of the prompt before the answers are sent and of the message input', async () => {
    const lines = (await facKeys(owned(KeybindingsFileFixture.missing()))).split('\n');
    const start = lines.indexOf('gate-input');

    expect(lines.slice(start + 1, lines.indexOf('gate-tab')).filter(line => line !== '')).toEqual([
      '  gate-text-done          enter/esc',
      'gate-confirm',
      '  confirm-yes             y',
      '  confirm-no              n/esc',
      'gate-talk',
      '  send-message            enter',
      '  gate-talk-up            up',
      '  gate-talk-down          down',
      '  gate-talk-leave         esc',
    ]);
  });

  it('lists the approve prompt keys', async () => {
    const lines = (await facKeys(owned(KeybindingsFileFixture.missing()))).split('\n');
    const confirm = lines.slice(lines.indexOf('confirm') + 1, lines.indexOf('help'));

    expect(confirm).toContain('  nav-up                  up/k');
    expect(confirm).toContain('  nav-down                down/j');
  });

  it('lists the key that clears the search and the status message', async () => {
    const lines = (await facKeys(owned(KeybindingsFileFixture.missing()))).split('\n');
    const dashboard = lines.slice(lines.indexOf('dashboard') + 1, lines.indexOf('prompt'));

    expect(dashboard).toContain('  clear-search            esc');
  });

  it("marks the user's keys and shows unbound actions", async () => {
    const fixture = owned(KeybindingsFileFixture.with('dashboard: {approve: [g, ctrl+a], graph: [G], down: []}'));

    const lines = (await facKeys(fixture)).split('\n');

    expect(lines[0]).toBe(fixture.file);
    expect(lines).toContain('  approve                 g/ctrl+a (user)');
    expect(lines).toContain('  graph                   G (user)');
    expect(lines).toContain('  down                    (none) (user)');
    expect(lines).toContain('  approve                 a');
  });

  it('fails on an invalid file', async () => {
    const fixture = owned(KeybindingsFileFixture.with('dashboard: {approve: [g]}'));

    await expect(facKeys(fixture)).rejects.toThrow(FactoryConfigError);
  });
});

describe('fac keys --init', () => {
  it('writes the starter file, which changes no key', async () => {
    const fixture = owned(KeybindingsFileFixture.missing());

    const output = await facKeys(fixture, '--init');

    expect(output).toBe(`Wrote ${fixture.file}. Uncomment a line to change its keys; fac keys shows the result.`);
    const [first, ...rest] = (await facKeys(fixture)).split('\n');
    expect(first).toBe(fixture.file);
    expect(rest).toEqual((await facKeys(owned(KeybindingsFileFixture.missing()))).split('\n').slice(1));
  });

  it('refuses to overwrite the file', async () => {
    const fixture = owned(KeybindingsFileFixture.missing());
    await facKeys(fixture, '--init');
    const written = fixture.read();

    const error: unknown = await facKeys(fixture, '--init').catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(FactoryError);
    expect((error as FactoryError).message).toContain('already exists');
    expect(fixture.read()).toBe(written);
  });
});
