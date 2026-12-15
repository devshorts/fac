import { createContext, type ReactNode, useContext } from 'react';

import type { KeyBindingSet } from './key-binding-set.js';

const KeyBindingsContext = createContext<KeyBindingSet | undefined>(undefined);

export interface KeyBindingsProviderProps {
  readonly keyBindings: KeyBindingSet;
  readonly children: ReactNode;
}

/** Gives every screen the keys in effect. */
export function KeyBindingsProvider({ keyBindings, children }: KeyBindingsProviderProps) {
  return <KeyBindingsContext.Provider value={keyBindings}>{children}</KeyBindingsContext.Provider>;
}

/** The keys in effect. Throws outside a KeyBindingsProvider, so no screen shows the defaults by accident. */
export function useKeyBindings(): KeyBindingSet {
  const keyBindings = useContext(KeyBindingsContext);
  if (keyBindings === undefined) {
    throw new Error('useKeyBindings needs a KeyBindingsProvider');
  }

  return keyBindings;
}
