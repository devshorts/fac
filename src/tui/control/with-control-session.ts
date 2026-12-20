import { onExit } from 'signal-exit';

import { ControlSession, type ControlSessionDeps } from './control-session.js';

/** Registers a process-exit handler and returns its unregister. */
export type ExitRegistrar = (handler: () => void) => () => void;

export interface WithControlSessionDeps extends ControlSessionDeps {
  /** Default: signal-exit's onExit. */
  readonly registerExit?: ExitRegistrar;
}

/** Starts the session, hangs it up on process exit while `run` runs, and awaits dispose() however `run` settles. Rethrows `run`'s rejection. */
export async function withControlSession(
  deps: WithControlSessionDeps,
  run: (session: ControlSession) => Promise<void>
): Promise<void> {
  const { registerExit = onExit, ...sessionDeps } = deps;
  const session = ControlSession.start(sessionDeps);

  const unregister = registerExit(() => {
    session.hangUpNow();
  });

  try {
    await run(session);
  } finally {
    await session.dispose();
    unregister();
  }
}
