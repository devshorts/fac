import { useEffect, useRef, useState } from 'react';

const COPIED_MS = 2000;

type CopyState = 'copied' | 'failed' | 'idle';

const BUTTON_TEXT: Readonly<Record<CopyState, string>> = { idle: 'Copy', copied: 'Copied', failed: 'Select and copy' };

function selectText(element: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** One command on a line with a Copy button; when the clipboard refuses, the button selects the text instead. */
export function CopyCommand({ command }: { command: string }) {
  const [state, setState] = useState<CopyState>('idle');
  const code = useRef<HTMLElement>(null);

  useEffect(() => {
    if (state !== 'copied') {
      return undefined;
    }

    const timer = setTimeout(() => {
      setState('idle');
    }, COPIED_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [state]);

  const copy = (): void => {
    if (state === 'failed') {
      if (code.current !== null) {
        selectText(code.current);
      }

      return;
    }

    navigator.clipboard.writeText(command).then(
      () => {
        setState('copied');
      },
      () => {
        setState('failed');
      }
    );
  };

  return (
    <div className="cmd mono">
      <code ref={code} title={command}>
        {command}
      </code>
      <button type="button" className="button" aria-label={`Copy ${command}`} onClick={copy}>
        {BUTTON_TEXT[state]}
      </button>
      <span className="visually-hidden" aria-live="polite">
        {state === 'copied' ? 'Copied' : ''}
      </span>
    </div>
  );
}
