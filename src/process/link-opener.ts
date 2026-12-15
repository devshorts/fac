import { spawnSync } from 'node:child_process';

export interface LinkOpener {
  open(url: string): void;
}

/** Hands the URL to the desktop's opener (macOS `open`, else `xdg-open`), which picks the default browser. */
export function systemLinkOpener(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): LinkOpener {
  const program = platform === 'darwin' ? 'open' : 'xdg-open';

  return {
    open(url) {
      const result = spawnSync(program, [url], { env, stdio: 'ignore' });
      if (result.error !== undefined || result.status !== 0) {
        throw new Error(`${program} failed: ${result.error?.message ?? `exit ${result.status}`}`);
      }
    },
  };
}
