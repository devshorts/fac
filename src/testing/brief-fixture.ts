import { vi } from 'vitest';

import type { BriefChat } from '../tasks/brief-chat.js';
import type { Hold, TaskState } from '../tasks/task-state.js';
import type { DriverLock } from '../tasks/task-store.js';
import type { ScriptedRun, ScriptedTurn } from './fake-runner.js';
import type { PersonaInput, WorkflowInput } from './temp-repo.js';

import { readBriefChat } from '../tasks/brief-chat.js';
import { GhDriverHarness, type GhDriverHarnessOptions } from './gh-driver-harness.js';
import { requiredValue } from './required-value.js';

const SKETCHER: PersonaInput = {
  name: 'sketcher',
  description: 'Sketches',
  prompt: 'You sketch.',
  reads: ['brief.md'],
};

const BRIEF_EDITOR: PersonaInput = {
  name: 'brief-editor',
  description: 'Updates briefs',
  prompt: 'You edit the brief.',
  reads: ['brief.md'],
};

export interface BriefFixtureOptions extends Pick<GhDriverHarnessOptions, 'env' | 'store'> {
  limits?: WorkflowInput['limits'];
  maxParallel?: number;
  /** The personas/<name>.yaml files; defaults to sketcher and brief-editor. */
  personas?: PersonaInput[];
  briefPersona?: string;
}

/** A GhDriverHarness over a workflow whose only stage is `sketch`, with readers for what brief updates leave behind. */
export class BriefFixture extends GhDriverHarness {
  static readonly briefEditor = BRIEF_EDITOR;
  static readonly sketcher = SKETCHER;

  constructor(options: BriefFixtureOptions = {}) {
    const { limits, maxParallel, personas, briefPersona, store, env } = options;

    super({
      workflow: {
        limits,
        maxParallel,
        briefPersona,
        stages: [{ name: 'sketch', description: 'Sketch', persona: 'sketcher' }],
      },
      personas: personas ?? [SKETCHER, BRIEF_EDITOR],
      store,
      env,
    });
  }

  /** One run of one turn that ends with `text`. */
  static answer(text: string, turn: Partial<ScriptedTurn> = {}): ScriptedRun {
    return { turns: [{ text, ...turn }] };
  }

  chat(taskId: string): BriefChat {
    return readBriefChat(this.h.store, taskId);
  }

  /** Resolves once the clock has left the current millisecond, so what is stamped next sorts after what came before. */
  async laterInstant(): Promise<void> {
    const now = this.h.at();
    await vi.waitUntil(() => this.h.at() > now, { interval: 1 });
  }

  /** Takes the brief lock, as a running update does. */
  lockBrief(taskId: string): DriverLock {
    return requiredValue(this.h.store.acquireBriefLock(taskId), `brief lock of ${taskId}`);
  }

  /** A queued task; held unless told otherwise, so only the test starts it. */
  queued(title = 'Add login', options: { hold?: Hold | null; after?: readonly string[] } = {}): TaskState {
    const { hold = { source: 'cli' }, after = [] } = options;

    return this.h.app.newTask({ title, brief: 'Let users log in.', after, ...(hold === null ? {} : { hold }) }).task;
  }

  /** Sends the message and runs the update that fac starts for it. */
  async talk(taskId: string, text: string): Promise<void> {
    this.h.app.say(taskId, text);
    await this.h.app.updateBrief(taskId);
  }
}
