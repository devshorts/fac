import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type { FactoryAppApi, PersonaChat } from '../../../engine/engine-contracts.js';
import type { UserConfigPaths } from '../../../paths/user-config-paths.js';
import type { LayoutIssue } from '../layout-validation.js';

import { requireLayoutPersona } from '../../../config/personas/layout-persona.js';
import { FactoryError } from '../../../engine/errors.js';
import { type RuntimeEnv, systemEnv } from '../../../env/runtime-env.js';
import { FileUiPreferences } from '../../ui-preferences.js';
import { withSavedRatio } from '../dashboard-ratio.js';
import { openLayoutFiles } from '../layout-files.js';
import { type LoadedLayout, SavedLayoutSource } from '../layout-source.js';
import { LayoutStore } from '../layout-store.js';
import { parseLayoutReply } from './layout-reply.js';
import { layoutRequestPrompt, rejectedLayoutPrompt } from './layout-request-prompt.js';
import { LayoutRequestsFile } from './layout-requests-file.js';

/** Replies the agent may give to one request, the first included. */
export const MAX_LAYOUT_TRIES = 3;

export type LayoutAskOutcome =
  | { readonly kind: 'changed' | 'unchanged'; readonly summary: string }
  | { readonly kind: 'declined'; readonly reason: string; readonly taskTitle?: string }
  /** Every try failed; the issues are those of the last one. */
  | { readonly kind: 'rejected'; readonly issues: readonly LayoutIssue[] };

export interface LayoutAgentDeps {
  readonly app: Pick<FactoryAppApi, 'config' | 'openPersonaChat'>;
  readonly userConfig: UserConfigPaths;
  /** Default: systemEnv. */
  readonly env?: Pick<RuntimeEnv, 'uuid'>;
}

interface RunningRequest {
  readonly chat: PersonaChat;
  stopped: boolean;
}

/** Changes the user's layout from a request in plain words. The agent only proposes a tree; LayoutStore checks and saves it. */
export class LayoutAgent {
  private readonly preferences: FileUiPreferences;
  private readonly requests: LayoutRequestsFile;
  private running: RunningRequest | undefined;
  private readonly source: SavedLayoutSource;
  private readonly store: LayoutStore;

  constructor(private readonly deps: LayoutAgentDeps) {
    const { userConfig, env = systemEnv } = deps;

    this.preferences = new FileUiPreferences(userConfig.uiPreferencesFile);
    this.requests = new LayoutRequestsFile(path.join(userConfig.layoutAgentDir, 'requests.json'), env);
    const files = openLayoutFiles(userConfig, env);
    this.source = new SavedLayoutSource(files);
    this.store = new LayoutStore(files);
  }

  /**
   * Writes no layout unless the outcome is `changed`. Throws FactoryError for a blank request, a missing persona, a
   * failed run or an unwritable file.
   */
  async ask(request: string): Promise<LayoutAskOutcome> {
    const wanted = request.trim();
    if (wanted === '') {
      throw new FactoryError('Say what to change, e.g. fac layout ask put the task list on the bottom');
    }

    const outcome = await this.converse(wanted);
    const result = resultText(outcome);
    if (result !== undefined) {
      this.requests.add({ request: wanted, result });
    }

    return outcome;
  }

  /** Stops the running request, if any; its ask then rejects with FactoryError and nothing is saved. Never rejects. */
  async stop(): Promise<void> {
    const { running } = this;
    if (running === undefined) {
      return;
    }
    running.stopped = true;
    await running.chat.stop();
  }

  private async converse(request: string): Promise<LayoutAskOutcome> {
    const { app, userConfig } = this.deps;
    const persona = requireLayoutPersona(app.config);
    const onScreen = this.onScreen();

    const chat = app.openPersonaChat(persona, {
      dir: userConfig.layoutAgentDir,
      sessionName: `fac layout (${persona.name})`,
    });

    const running: RunningRequest = { chat, stopped: false };
    this.running = running;

    try {
      const message = layoutRequestPrompt({ request, current: onScreen.layout, past: this.requests.load() });

      return await this.settleReplies(running, message, onScreen);
    } finally {
      // A new request may have started while the stopped agent was still ending.
      if (this.running === running) {
        this.running = undefined;
      }
    }
  }

  /** The tree as `fac layout show` prints it: with the divider where the person left it. */
  private onScreen(): LoadedLayout {
    const loaded = this.source.current();

    return { ...loaded, layout: withSavedRatio(loaded.layout, this.preferences) };
  }

  /** Applies one reply of the agent. */
  private settle(text: string, onScreen: LoadedLayout): LayoutAskOutcome {
    const reply = parseLayoutReply(text);
    if (!reply.ok) {
      return { kind: 'rejected', issues: [{ path: '', message: reply.reason }] };
    }
    if (reply.value.kind === 'decline') {
      const { reason, taskTitle } = reply.value;

      return { kind: 'declined', reason, taskTitle };
    }

    const { layout, summary } = reply.value;
    if (isShown(layout, onScreen)) {
      return { kind: 'unchanged', summary };
    }
    const applied = this.store.apply(layout);
    if (!applied.ok) {
      return { kind: 'rejected', issues: applied.issues };
    }

    return { kind: applied.changed ? 'changed' : 'unchanged', summary };
  }

  /** Sends `firstMessage`, then the problems of each rejected reply, for at most MAX_LAYOUT_TRIES replies. */
  private async settleReplies(
    running: RunningRequest,
    firstMessage: string,
    onScreen: LoadedLayout
  ): Promise<LayoutAskOutcome> {
    let message = firstMessage;
    let issues: readonly LayoutIssue[] = [];

    for (let tries = 0; tries < MAX_LAYOUT_TRIES; tries += 1) {
      const reply = await running.chat.send(message);
      // The agent may have ended by itself just as it was stopped.
      if (running.stopped) {
        throw new FactoryError('The layout request was stopped.');
      }
      const outcome = this.settle(reply, onScreen);
      if (outcome.kind !== 'rejected') {
        return outcome;
      }
      ({ issues } = outcome);
      message = rejectedLayoutPrompt(issues);
    }

    return { kind: 'rejected', issues };
  }
}

/** A tree shown in place of an invalid saved one is not saved yet, so it still counts as a change. */
function isShown(layout: unknown, onScreen: LoadedLayout): boolean {
  return onScreen.problem === undefined && isDeepStrictEqual(layout, onScreen.layout);
}

/** What a later request should know about this one; undefined when nothing came of it. */
function resultText(outcome: LayoutAskOutcome): string | undefined {
  switch (outcome.kind) {
    case 'changed':
      return outcome.summary;
    case 'declined':
      return `Nothing changed: ${outcome.reason}`;
    case 'rejected':
    case 'unchanged':
      return undefined;
  }
}
