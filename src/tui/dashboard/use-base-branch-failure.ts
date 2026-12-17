import { useEffect, useState } from 'react';

import type { BaseBranchFailure, FactoryAppApi } from '../../engine/engine-contracts.js';

/** Reads app.baseBranchFailure at mount, then every `pollMs`. A read that fails counts as no failure. */
export function useBaseBranchFailure(
  app: Pick<FactoryAppApi, 'baseBranchFailure'>,
  pollMs: number
): BaseBranchFailure | undefined {
  const [failure, setFailure] = useState<BaseBranchFailure | undefined>();

  useEffect(() => {
    let mounted = true;

    const read = async () => {
      const latest = await app.baseBranchFailure().catch(() => undefined);
      if (mounted) {
        setFailure(latest);
      }
    };

    void read();
    const timer = setInterval(() => void read(), pollMs);

    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [app, pollMs]);

  return failure;
}
