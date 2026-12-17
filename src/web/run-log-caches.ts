import type { FactoryAppApi } from '../engine/engine-contracts.js';

import { RunChatCache } from '../views/run-chat-cache.js';
import { RunLogLinkScanner } from '../views/run-log-link-scanner.js';
import { RunLogEvidenceCache } from './run-log-evidence-cache.js';

/** Incremental readers of every task's run logs, kept for the server's lifetime so each request reads only new bytes. */
export class RunLogCaches {
  readonly chats: RunChatCache;
  readonly evidence: RunLogEvidenceCache;
  readonly links: RunLogLinkScanner;

  constructor(app: Pick<FactoryAppApi, 'chatParser' | 'formatLogLine' | 'paths'>) {
    this.chats = new RunChatCache(app);
    this.evidence = new RunLogEvidenceCache(app.paths, this.chats);
    this.links = new RunLogLinkScanner(app);
  }
}
