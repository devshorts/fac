import type { ReactNode } from 'react';

import type { DispatchedAction } from './key-actions.js';
import type { LineEditorState } from './line-editor.js';
import type { OverlayLayout } from './screen-layout.js';

import { Card } from './card.js';
import { useKeyBindings } from './key-bindings-context.js';
import { useLineInputKeys } from './line-input-keys.js';
import { lineInputLines } from './line-input-spans.js';
import { CARD_CHROME_ROWS } from './screen-layout.js';
import { TextViewport } from './text/text-viewport.js';

const PLACEHOLDER = 'What should the task do? The first line becomes its title.';

export interface NewTaskCardProps {
  readonly layout: OverlayLayout;
  /** Owned by the caller so it outlives the card. */
  readonly draft: LineEditorState;
  readonly onDraftChange: (draft: LineEditorState) => void;
  /** Called on the send key with the trimmed text. Returns true when the task was created, so the input clears. */
  readonly onSubmit: (text: string) => boolean;
  /** Called on the send key while the text is blank. */
  readonly onBlank: () => void;
  readonly onKeyAction: (action: DispatchedAction) => void;
}

/** The new-task form: a full-body card whose input grows with the text, wrapping long lines and showing line breaks. */
export function NewTaskCard(props: NewTaskCardProps): ReactNode {
  const { layout, draft, onDraftChange, onSubmit, onBlank, onKeyAction } = props;
  const keyBindings = useKeyBindings();

  useLineInputKeys({
    keyBindings,
    scope: 'new-task-text',
    sendAction: 'form-submit-text',
    active: true,
    draft,
    onDraftChange,
    onEmptySend: onBlank,
    onSubmit,
    onKeyAction,
  });

  const rows = Math.max(layout.box.height - CARD_CHROME_ROWS, 1);
  const lines = lineInputLines({ ...draft, placeholder: PLACEHOLDER, focused: true, width: layout.width, rows });

  return (
    <Card title="New task" focused width={layout.box.width} height={layout.box.height}>
      <TextViewport lines={lines} scroll={0} height={rows} emptyText="" position={false} />
    </Card>
  );
}
