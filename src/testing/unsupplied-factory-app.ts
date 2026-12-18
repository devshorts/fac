import type { FactoryConfig } from '../config/schema.js';
import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { FactoryPaths } from '../paths/factory-paths.js';

import { FactoryApp } from '../engine/app/factory-app.js';

type FactoryAppConstructor = new (paths: FactoryPaths, config: FactoryConfig) => FactoryAppApi;

class PathsAndConfig {
  constructor(
    readonly paths: FactoryPaths,
    readonly config: FactoryConfig
  ) {}
}

function unsuppliedMethod(name: string): () => never {
  return () => {
    throw new Error(`FakeFactoryApp does not supply ${name}(); mock it in the spec that calls it.`);
  };
}

for (const name of Object.getOwnPropertyNames(FactoryApp.prototype).filter(key => key !== 'constructor')) {
  Object.defineProperty(PathsAndConfig.prototype, name, {
    value: unsuppliedMethod(name),
    configurable: true,
    writable: true,
  });
}

/** A FactoryAppApi with paths and config; every method throws an error that names it until a subclass overrides it. */
export const UnsuppliedFactoryApp = PathsAndConfig as FactoryAppConstructor;
