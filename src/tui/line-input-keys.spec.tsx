import { render } from 'ink-testing-library';
import { useLayoutEffect } from 'react';
import { expect, it, onTestFinished, vi } from 'vitest';

import { DEFAULT_KEY_BINDINGS } from './key-binding-set.js';
import { EMPTY_EDITOR, type LineEditorState } from './line-editor.js';
import { useLineInputKeys } from './line-input-keys.js';
import { useTerminalInput } from './terminal/terminal-input.js';

interface PromptProps {
  readonly active: boolean;
  readonly onDraftChange: (draft: LineEditorState) => void;
  /** Runs in the commit, before Ink's passive effects. */
  readonly onCommit: (active: boolean) => void;
  /** Gets every key, whether the input is active or not. */
  readonly onAnyKey: (input: string) => void;
}

function Prompt({ active, onDraftChange, onCommit, onAnyKey }: PromptProps) {
  useLineInputKeys({
    keyBindings: DEFAULT_KEY_BINDINGS,
    scope: 'prompt',
    active,
    draft: EMPTY_EDITOR,
    onDraftChange,
    onKeyAction: () => undefined,
  });

  useTerminalInput(
    {
      onKey: input => {
        onAnyKey(input);
      },
    },
    { isActive: true }
  );

  useLayoutEffect(() => {
    onCommit(active);
  }, [active, onCommit]);

  return null;
}

it('ignores a key read in the commit that makes the input inactive', async () => {
  const onDraftChange = vi.fn<(draft: LineEditorState) => void>();

  const onAnyKey = vi.fn<(input: string) => void>();

  const onCommit = (active: boolean) => {
    if (!active) {
      instance.stdin.write('s');
    }
  };

  const promptWith = (active: boolean) => (
    <Prompt active={active} onDraftChange={onDraftChange} onCommit={onCommit} onAnyKey={onAnyKey} />
  );

  const instance = render(promptWith(true));

  onTestFinished(() => {
    instance.unmount();
  });

  await vi.waitFor(() => {
    instance.stdin.write('a');
    expect(onDraftChange).toHaveBeenCalled();
  });

  onDraftChange.mockClear();

  instance.rerender(promptWith(false));

  await vi.waitFor(() => {
    expect(onAnyKey).toHaveBeenCalledWith('s');
  });

  expect(onDraftChange).not.toHaveBeenCalled();
});

function SendingPrompt({ onEmptySend, onSubmit }: { onEmptySend: () => void; onSubmit: (text: string) => boolean }) {
  useLineInputKeys({
    keyBindings: DEFAULT_KEY_BINDINGS,
    scope: 'prompt',
    active: true,
    draft: EMPTY_EDITOR,
    onDraftChange: () => undefined,
    onKeyAction: () => undefined,
    sendAction: 'send-prompt',
    onEmptySend,
    onSubmit,
  });

  return null;
}

it('calls onEmptySend when the send key is pressed on a blank draft', async () => {
  const onEmptySend = vi.fn<() => void>();
  const onSubmit = vi.fn<(text: string) => boolean>(() => true);
  const instance = render(<SendingPrompt onEmptySend={onEmptySend} onSubmit={onSubmit} />);

  onTestFinished(() => {
    instance.unmount();
  });

  await vi.waitFor(() => {
    instance.stdin.write('\r');
    expect(onEmptySend).toHaveBeenCalled();
  });

  expect(onSubmit).not.toHaveBeenCalled();
});
