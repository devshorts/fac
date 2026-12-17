import type { ReactNode } from 'react';

import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  safePolygon,
  shift,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useRole,
} from '@floating-ui/react';
import { type CSSProperties, useState } from 'react';

const GAP_PX = 6;
const EDGE_PX = 8;

export interface HoverTooltipProps {
  /** Accessible name of the trigger, when its content does not give one. */
  label?: string;
  className: string;
  style?: CSSProperties;
  content: ReactNode;
  children?: ReactNode;
}

/** A button that shows a tooltip while the pointer is on it or it has keyboard focus; Escape closes the tooltip only. */
export function HoverTooltip({ label, className, style, content, children }: HoverTooltipProps) {
  const [open, setOpen] = useState(false);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [tooltip, setTooltip] = useState<HTMLDivElement | null>(null);

  const { floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    elements: { reference: trigger, floating: tooltip },
    placement: 'top',
    middleware: [offset(GAP_PX), flip(), shift({ padding: EDGE_PX })],
    whileElementsMounted: autoUpdate,
  });

  const { getReferenceProps, getFloatingProps } = useInteractions([
    useHover(context, { handleClose: safePolygon() }),
    useFocus(context),
    // Capture runs before the panel's own Escape handler, which would close the whole panel.
    useDismiss(context, { capture: { escapeKey: true }, bubbles: { escapeKey: false } }),
    useRole(context, { role: 'tooltip' }),
  ]);

  return (
    <>
      <button
        type="button"
        ref={setTrigger}
        className={className}
        style={style}
        aria-label={label}
        {...getReferenceProps()}
      >
        {children}
      </button>
      {open && (
        <FloatingPortal>
          <div ref={setTooltip} className="tooltip" style={floatingStyles} {...getFloatingProps()}>
            {content}
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
