import { spawnSync } from 'node:child_process';

export interface LinkOpener {
  open(url: string): void;
}

/** macOS: hands the URL to `open`, which picks the default browser. */
export const macLinkOpener: LinkOpener = {
  open(url) {
    const result = spawnSync('open', [url]);
    if (result.error !== undefined || result.status !== 0) {
      throw new Error(`open failed: ${result.error?.message ?? `exit ${result.status}`}`);
    }
  },
};
