import { render } from 'ink';

import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { UserConfigPaths } from '../paths/user-config-paths.js';
import type { LinkOpener } from '../process/link-opener.js';
import type { KeyBindingSet } from './key-binding-set.js';
import type { EditMode } from './line-editor.js';

import { App } from './app.js';
import { LayoutAgent } from './layout/agent/layout-agent.js';
import { openLayoutFiles } from './layout/layout-files.js';
import { SavedLayoutSource } from './layout/layout-source.js';
import { LayoutStore } from './layout/layout-store.js';
import { restoreMouseOnExit, TerminalMouseMode } from './terminal/terminal-mouse-mode.js';
import { FileUiPreferences } from './ui-preferences.js';

/** What the command that opens the TUI decides. */
export interface TuiLaunch {
  /** Ids the queue started just before launch, shown on the first status line. */
  readonly startedFromQueue: readonly string[];
  /** The keys in effect. */
  readonly keyBindings: KeyBindingSet;
  /** The edit mode the text inputs start in. */
  readonly editMode: EditMode;
}

export interface TuiOptions extends TuiLaunch {
  /** $VISUAL/$EDITOR value. */
  readonly editor: string;
  readonly linkOpener: LinkOpener;
  /** URL of the live `fac web` server, read on every poll. */
  readonly dashboardUrl: () => string | undefined;
  /** Where the layout and the divider are saved, outside any repo. */
  readonly userConfig: UserConfigPaths;
  /** Home directory, shown as ~ in paths. */
  readonly home: string;
}

export async function launchTui(app: FactoryAppApi, options: TuiOptions): Promise<void> {
  const mouse = new TerminalMouseMode(sequence => process.stdout.write(sequence));
  const unregister = restoreMouseOnExit(mouse);
  const layoutFiles = openLayoutFiles(options.userConfig);
  const layouts = new SavedLayoutSource(layoutFiles);
  const layoutChanges = new LayoutStore(layoutFiles);
  try {
    const instance = render(
      <App
        app={app}
        editor={options.editor}
        linkOpener={options.linkOpener}
        keyBindings={options.keyBindings}
        editMode={options.editMode}
        mouse={mouse}
        startedFromQueue={options.startedFromQueue}
        dashboardUrl={options.dashboardUrl}
        home={options.home}
        preferences={new FileUiPreferences(options.userConfig.uiPreferencesFile)}
        layouts={layouts}
        layoutChanges={layoutChanges}
        layoutAgent={new LayoutAgent({ app, userConfig: options.userConfig })}
      />,
      { alternateScreen: true }
    );

    await instance.waitUntilExit();
  } finally {
    mouse.setEnabled(false);
    unregister();
  }
}
