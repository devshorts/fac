import { render } from 'ink';

import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { LinkOpener } from '../process/link-opener.js';
import { App } from './app.js';
import { restoreMouseOnExit, TerminalMouseMode } from './terminal/terminal-mouse-mode.js';
import { FileUiPreferences } from './ui-preferences.js';

export interface TuiOptions {
  /** $VISUAL/$EDITOR value. */
  readonly editor: string;
  readonly linkOpener: LinkOpener;
  /** Ids the queue started just before launch. */
  readonly startedFromQueue: readonly string[];
  /** URL of the live `fac web` server, read on every poll. */
  readonly dashboardUrl: () => string | undefined;
  /** ui.yml outside the repo, from uiPreferencesFile(). */
  readonly uiPreferencesFile: string;
}

export async function launchTui(app: FactoryAppApi, options: TuiOptions): Promise<void> {
  const mouse = new TerminalMouseMode((sequence) => process.stdout.write(sequence));
  const unregister = restoreMouseOnExit(mouse);
  try {
    const instance = render(
      <App
        app={app}
        editor={options.editor}
        linkOpener={options.linkOpener}
        mouse={mouse}
        startedFromQueue={options.startedFromQueue}
        dashboardUrl={options.dashboardUrl}
        preferences={new FileUiPreferences(options.uiPreferencesFile)}
      />,
      { alternateScreen: true },
    );
    await instance.waitUntilExit();
  } finally {
    mouse.setEnabled(false);
    unregister();
  }
}
