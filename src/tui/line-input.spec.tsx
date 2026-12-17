import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { LineInputProps } from './line-input.js';

import { LineInputFixture } from '../testing/line-input-fixture.js';
import { KEYS } from '../testing/tui-harness.js';

const INSERT = '-- INSERT --';
const NORMAL = '-- NORMAL --';

async function open(props: Partial<LineInputProps>): Promise<LineInputFixture> {
  const fixture = await LineInputFixture.open(props);

  onTestFinished(() => {
    fixture.dispose();
  });

  return fixture;
}

describe('LineInput in vim mode', () => {
  it('shows the mode at the right end in place of the hint', async () => {
    const input = await open({ editMode: 'vim' });
    input.write('hello');
    await input.shows('hello');

    expect(input.row()).toMatch(/^Reply to T-001: hello +-- INSERT --$/);
    expect(input.row()).toHaveLength(80);

    input.write(KEYS.esc);
    await input.shows(NORMAL);

    expect(input.row()).toMatch(/^Reply to T-001: hello +-- NORMAL --$/);
    expect(input.onCancel).not.toHaveBeenCalled();
  });

  it('cancels on esc in NORMAL', async () => {
    const input = await open({ editMode: 'vim' });
    input.write('hello');
    input.write(KEYS.esc);
    await input.shows(NORMAL);

    input.write(KEYS.esc);

    await vi.waitFor(() => {
      expect(input.onCancel).toHaveBeenCalledOnce();
    });
  });

  it('submits from INSERT and from NORMAL, and opens again in INSERT', async () => {
    const input = await open({ editMode: 'vim' });
    input.write('one');
    input.write(KEYS.enter);
    input.write('two');
    input.write(KEYS.esc);
    await input.shows(NORMAL);

    input.write(KEYS.enter);
    await input.shows(INSERT);

    expect(input.onSubmit.mock.calls).toEqual([['one'], ['two']]);
  });

  it('reports each change of mode', async () => {
    const input = await open({ editMode: 'vim' });
    input.write('one');
    input.write(KEYS.esc);
    await input.shows(NORMAL);

    input.write('hA');
    input.write(KEYS.esc);
    await vi.waitUntil(() => input.modes.length === 3);
    input.write(KEYS.enter);

    expect(input.modes).toEqual(['normal', 'insert', 'normal', 'insert']);
  });

  it('goes to NORMAL on esc even when another key cancels', async () => {
    const input = await open({ editMode: 'vim', commandOf: () => undefined });
    input.write('abc');
    input.write(KEYS.esc);

    await input.shows(NORMAL);

    expect(input.row()).toContain('abc');
  });

  it('shows the error before the prompt and the mode after the text', async () => {
    const input = await open({ editMode: 'vim', error: 'A title is required.', hint: '' });

    await input.shows(INSERT);

    expect(input.row()).toMatch(/^A title is required\. Reply to T-001: +-- INSERT --$/);
  });
});

describe('LineInput with plain typing', () => {
  it('applies every key of one read', async () => {
    const input = await open({});

    input.write('abc\u007F\u007F');
    input.write(KEYS.enter);

    expect(input.onSubmit).toHaveBeenCalledWith('a');
  });

  it('submits what the same read typed before enter', async () => {
    const input = await open({});

    input.write('abc\u007F\r');

    expect(input.onSubmit).toHaveBeenCalledWith('ab');
  });

  it('shows the hint and no mode, and cancels on the first esc', async () => {
    const input = await open({});
    input.write('abc');
    await input.shows('abc');

    expect(input.row()).toBe('Reply to T-001: abc   (enter to send, esc to cancel)');

    input.write(KEYS.esc);

    await vi.waitFor(() => {
      expect(input.onCancel).toHaveBeenCalledOnce();
    });

    expect(input.modes).toEqual([]);
  });
});
