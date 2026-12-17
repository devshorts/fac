import type { DispatchedAction } from '../../key-actions.js';
import type { LineEditorState } from '../../line-editor.js';

import { Card } from '../../card.js';
import { useKeyBindings } from '../../key-bindings-context.js';
import { useLineInputKeys } from '../../line-input-keys.js';
import { lineInputLines } from '../../line-input-spans.js';
import { CARD_CHROME_ROWS, innerWidth } from '../../screen-layout.js';
import { TextViewport } from '../../text/text-viewport.js';
import { fileChatPlaceholder, fileChatRoute, type FileChatSubject, fileChatTitle } from './file-chat.js';

export interface FileChatInputProps extends FileChatSubject {
  /** Takes keys only when true: it stays on screen under an open prompt. */
  readonly focused: boolean;
  /** The persona of the current stage; undefined at a command stage. */
  readonly persona: string | undefined;
  /** Owned by the caller so it outlives this component. */
  readonly draft: LineEditorState;
  readonly onDraftChange: (draft: LineEditorState) => void;
  /** Called on enter with the trimmed text. Returns true when sent, so the input clears. */
  readonly onSubmit: (text: string) => boolean;
  readonly onKeyAction: (action: DispatchedAction) => void;
  /** Outer columns. */
  readonly width: number;
  /** Outer rows. */
  readonly height: number;
}

/** The message input under the diff: where the message goes and the lines it names, then the draft. */
export function FileChatInput(props: FileChatInputProps) {
  const { task, file, hunk, persona, focused, draft, onDraftChange, onSubmit, onKeyAction, width, height } = props;
  const keyBindings = useKeyBindings();
  const textWidth = innerWidth(width);
  const title = fileChatTitle({ task, file, hunk, persona, width: textWidth });
  const placeholder = fileChatPlaceholder(fileChatRoute(task.status), hunk);

  useLineInputKeys({
    keyBindings,
    scope: 'files-input',
    sendAction: 'send-file-chat',
    active: focused,
    draft,
    onDraftChange,
    onSubmit,
    onKeyAction,
  });

  const rows = height - CARD_CHROME_ROWS;
  const lines = lineInputLines({ text: draft.text, placeholder, focused, width: textWidth, rows });

  return (
    <Card title={title} headingTone="muted" focused width={width} height={height}>
      <TextViewport lines={lines} scroll={0} height={rows} emptyText="" position={false} />
    </Card>
  );
}
