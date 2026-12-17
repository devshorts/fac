import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { initFactory } from '../config/init.js';
import { loadFactoryConfig } from '../config/loader.js';
import {
  type BeforeGate,
  beforeGateOf,
  type CommandStage,
  type FactoryConfig,
  isCommandStage,
} from '../config/schema.js';
import { FactoryPaths } from '../paths/factory-paths.js';

/** The config `fac init` ships, loaded from a throwaway dir. */
export const ShippedConfig = {
  beforeGate(config: FactoryConfig, name: string): BeforeGate {
    const stage = config.workflow.stages.find(candidate => candidate.name === name);
    const beforeGate = stage === undefined ? undefined : beforeGateOf(stage);
    if (beforeGate === undefined) {
      throw new Error(`the shipped workflow has no stage named "${name}" with a beforeGate command`);
    }

    return beforeGate;
  },

  commandStage(config: FactoryConfig, name: string): CommandStage {
    const stage = config.workflow.stages.find(candidate => candidate.name === name);
    if (stage === undefined || !isCommandStage(stage)) {
      throw new Error(`the shipped workflow has no command stage named "${name}"`);
    }

    return stage;
  },

  load(): FactoryConfig {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-shipped-'));
    try {
      const paths = new FactoryPaths(root);
      initFactory(paths, { force: false });

      return loadFactoryConfig(paths);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
};
