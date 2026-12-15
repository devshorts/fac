import { spawnSync } from 'node:child_process';

export interface Clipboard {
  copy(text: string): void;
}

/** macOS clipboard through pbcopy. */
export const pbcopyClipboard: Clipboard = {
  copy(text) {
    const result = spawnSync('pbcopy', [], { input: text });
    if (result.error !== undefined || result.status !== 0) {
      throw new Error(`pbcopy failed: ${result.error?.message ?? `exit ${result.status}`}`);
    }
  },
};
