import { render } from 'ink';

import type { FactoryAppApi } from '../engine/engine-contracts.js';
import { App } from './app.js';

export interface TuiOptions {
  /** $VISUAL/$EDITOR value. */
  readonly editor: string;
}

export async function launchTui(app: FactoryAppApi, options: TuiOptions): Promise<void> {
  const instance = render(<App app={app} editor={options.editor} />, { alternateScreen: true });
  await instance.waitUntilExit();
}
