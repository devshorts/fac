import { render } from 'ink';

import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { UserConfigPaths } from '../paths/user-config-paths.js';
import type { LinkOpener } from '../process/link-opener.js';
import type { PtyLauncher, PtySize } from '../process/pty-launcher.js';
import type { DashboardHost } from '../web/web-dashboard.js';
import type { ControlCommand } from './control/control-session.js';
import type { KeyBindingSet } from './key-binding-set.js';
import type { EditMode } from './line-editor.js';

import { App } from './app.js';
import { controlPaneSize, TAB_BAR_ROWS } from './control/control-pane.js';
import { TuiTabs } from './control/tui-tabs.js';
import { withControlSession } from './control/with-control-session.js';
import { LayoutAgent } from './layout/agent/layout-agent.js';
import { openLayoutFiles } from './layout/layout-files.js';
import { SavedLayoutSource } from './layout/layout-source.js';
import { LayoutStore } from './layout/layout-store.js';
import { restoreMouseOnExit, TerminalMouseMode } from './terminal/terminal-mouse-mode.js';
import { withTuiDashboard } from './tui-dashboard.js';
import { FileUiPreferences } from './ui-preferences.js';
import { waitForExitOrStop } from './wait-for-exit-or-stop.js';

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
  /** The process the in-TUI web dashboard runs in. */
  readonly web: DashboardHost;
  /** Where the layout and the divider are saved, outside any repo. */
  readonly userConfig: UserConfigPaths;
  /** Home directory, shown as ~ in paths. */
  readonly home: string;
  /** The program of the control tab, started with the TUI and stopped with it. */
  readonly control: {
    readonly launcher: PtyLauncher;
    readonly command: ControlCommand;
    /** The terminal window in cells at launch, before the tab bar is taken off. */
    readonly windowSize: PtySize;
  };
}

export function launchTui(app: FactoryAppApi, options: TuiOptions): Promise<void> {
  return withTuiDashboard(
    {
      app,
      host: options.web,
      enabled: app.config.workflow.tui.web,
      err: line => process.stderr.write(`${line}\n`),
    },
    dashboardUrl => renderTui(app, options, dashboardUrl)
  );
}

async function renderTui(
  app: FactoryAppApi,
  options: TuiOptions,
  dashboardUrl: () => string | undefined
): Promise<void> {
  const mouse = new TerminalMouseMode(sequence => process.stdout.write(sequence));
  const unregister = restoreMouseOnExit(mouse);
  const layoutFiles = openLayoutFiles(options.userConfig);
  const layouts = new SavedLayoutSource(layoutFiles);
  const layoutChanges = new LayoutStore(layoutFiles);
  const { launcher, command, windowSize } = options.control;

  await withControlSession(
    { launcher, command, size: controlPaneSize(windowSize.columns, windowSize.rows) },
    async session => {
      try {
        const instance = render(
          <TuiTabs session={session} keyBindings={options.keyBindings}>
            <App
              app={app}
              editor={options.editor}
              linkOpener={options.linkOpener}
              keyBindings={options.keyBindings}
              editMode={options.editMode}
              mouse={mouse}
              startedFromQueue={options.startedFromQueue}
              dashboardUrl={dashboardUrl}
              home={options.home}
              preferences={new FileUiPreferences(options.userConfig.uiPreferencesFile)}
              layouts={layouts}
              layoutChanges={layoutChanges}
              layoutAgent={new LayoutAgent({ app, userConfig: options.userConfig })}
              reservedRows={TAB_BAR_ROWS}
            />
          </TuiTabs>,
          { alternateScreen: true, exitOnCtrlC: false }
        );

        await waitForExitOrStop(instance);
      } finally {
        mouse.setEnabled(false);
        unregister();
      }
    }
  );
}
