import type { ReactNode } from 'react';

import { LineInput } from './line-input.js';

const SEARCH_HINT = '  (enter to keep, esc to clear)';

export interface SearchInputProps {
  readonly initialText: string;
  readonly width: number;
  /** Called with the untrimmed text after each edit, and with '' on esc. */
  readonly onChange: (text: string) => void;
  /** Called on enter and on esc; on esc before onChange(''). */
  readonly onClose: () => void;
}

/** The `/` input of every list that filters while the person types. */
export function SearchInput({ initialText, width, onChange, onClose }: SearchInputProps): ReactNode {
  return (
    <LineInput
      prompt="/"
      hint={SEARCH_HINT}
      initialText={initialText}
      onChange={onChange}
      onSubmit={onClose}
      onCancel={() => {
        onClose();
        onChange('');
      }}
      width={width}
    />
  );
}
