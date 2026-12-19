import type { DriverDeps } from '../driver/driver.js';
import type { FinishedPersonaRun } from '../driver/personas/driver-persona-runs.js';

import { requireBriefPersona } from '../../config/personas/brief-persona.js';
import {
  BRIEF_CHAT_STAGE,
  type BriefChat,
  hasUnreadBriefMessage,
  readBriefChat,
  writeBriefChat,
} from '../../tasks/brief-chat.js';
import { GATE_QUESTIONS_FILE } from '../../tasks/gate-questions.js';
import { replaceBriefHeading } from '../../tasks/task-brief.js';
import { type InboxEvent, isQueued, type TaskState } from '../../tasks/task-state.js';
import { requestedTitle } from '../../tasks/task-title.js';
import { TaskRecord } from '../driver/driver-task-record.js';
import { waitWithoutTimeout } from '../driver/driver-wait.js';
import { limitText } from '../driver/limits/run-limits.js';
import { PersonaRuns } from '../driver/personas/driver-persona-runs.js';
import { controlOf } from '../driver/run-control.js';
import { buildCommandEnv } from '../driver/stage/command-env.js';
import { errorMessage } from '../errors.js';
import { personaPrompt } from '../prompts/persona-prompt.js';
import { BriefRunChannel } from './brief-run-channel.js';

export type BriefUpdaterDeps = Pick<
  DriverDeps,
  'cliArgv' | 'config' | 'env' | 'launcher' | 'paths' | 'runners' | 'store' | 'timers'
>;

const BRIEF_STAGE = {
  name: BRIEF_CHAT_STAGE,
  description: 'Update brief.md from the messages of the person; the task has not started and stays in the queue',
  gate: 'auto',
} as const;

const INTERRUPTED_ERROR = 'the brief update was interrupted before the agent finished';

/** One turn of the conversation. */
interface BriefTurn {
  /** Every message no successful turn has handled, as paragraphs. */
  text: string;
  /** Inbox cursor past the last of them. */
  readCursor: number;
}

/**
 * Runs the agent that updates the brief of a queued task. It holds the brief lock, never the driver lock, and writes
 * only brief-chat.yaml, so the task stays queued, takes no maxParallel slot and can still be moved, held or renamed.
 */
export class BriefUpdater {
  private halted = false;
  private readonly personaRuns: PersonaRuns;
  private running: Promise<void> | undefined;

  constructor(private readonly deps: BriefUpdaterDeps) {
    this.personaRuns = new PersonaRuns(deps);
  }

  /** Kills the agent and waits until the update has recorded that and released its lock. */
  async interrupt(): Promise<void> {
    this.halted = true;
    await this.deps.launcher.killAll();
    await this.running?.catch(() => undefined);
  }

  /** Runs turns until no new message waits; an agent's failure goes to BriefChat.error. No-op while an update runs. */
  update(taskId: string): Promise<void> {
    this.running = this.updateUntilRead(taskId);

    return this.running;
  }

  wasInterrupted(): boolean {
    return this.halted;
  }

  /** Undefined when no message is new, the task left the queue, or a pause, stop or cancel waits for a driver. */
  private nextTurn(taskId: string): BriefTurn | undefined {
    const { store } = this.deps;
    const task = store.load(taskId);
    const chat = readBriefChat(store, taskId);
    if (!hasUnreadBriefMessage(store, task, chat)) {
      return undefined;
    }

    const unhandled = store.readInbox(taskId, Math.max(task.inboxCursor, chat.handledCursor));
    if (controlOf(unhandled.events) !== 'continue') {
      return undefined;
    }

    return { text: messageTexts(unhandled.events).join('\n\n'), readCursor: unhandled.nextCursor };
  }

  private patchChat(taskId: string, patch: (chat: BriefChat) => BriefChat): void {
    const { store } = this.deps;
    writeBriefChat(store, taskId, patch(readBriefChat(store, taskId)));
  }

  /** An agent that wrote the brief from an older read of it puts the old title back; a rename during its run wins. */
  private restoreHeading(taskId: string, previousTitle: string): void {
    const { store } = this.deps;
    const title = requestedTitle(store, store.load(taskId));
    if (title !== previousTitle) {
      replaceBriefHeading(store, taskId, { from: previousTitle, to: title });
    }
  }

  /** Resumes the conversation's last successful session, or starts one with the full prompt. */
  private async runAgent(task: TaskState, text: string): Promise<FinishedPersonaRun> {
    const { config, env, paths, store, cliArgv } = this.deps;
    const persona = requireBriefPersona(config);
    const { runs } = readBriefChat(store, task.id);

    // A run saved to state.yaml would take the task off the queue, so this record saves only the chat's runs.
    const save = (state: TaskState): TaskState => {
      this.patchChat(task.id, chat => ({ ...chat, runs: state.runs }));

      return state;
    };

    const record = new TaskRecord({ store: { save }, paths, env, halted: () => false }, { ...task, runs });

    const run = {
      record,
      channel: new BriefRunChannel(store, task, () => this.halted),
      stage: BRIEF_CHAT_STAGE,
      persona,
    };

    const sessionId = runs.findLast(past => past.persona === persona.name && past.exitCode === 0)?.sessionId;

    if (sessionId !== undefined) {
      return this.personaRuns.chat({ ...run, text, sessionId });
    }

    const commandEnv = buildCommandEnv({ task, workflow: config.workflow, paths, cliArgv });

    const prompt = personaPrompt(this.deps, {
      persona,
      stage: BRIEF_STAGE,
      task,
      env: commandEnv,
      gateFile: GATE_QUESTIONS_FILE,
      feedback: text,
    });

    return this.personaRuns.run({ ...run, prompt });
  }

  /** The error is written before the agent starts, so a process killed mid-turn leaves it behind. */
  private async runTurn(taskId: string, turn: BriefTurn): Promise<void> {
    const task = this.deps.store.load(taskId);
    const title = requestedTitle(this.deps.store, task);
    this.patchChat(taskId, chat => ({ ...chat, readCursor: turn.readCursor, error: INTERRUPTED_ERROR }));

    const error = await this.turnError(task, turn.text);
    this.restoreHeading(taskId, title);

    this.patchChat(taskId, ({ error: _started, ...chat }) =>
      error === undefined ? { ...chat, handledCursor: turn.readCursor } : { ...chat, error }
    );
  }

  private async runTurns(taskId: string): Promise<void> {
    const { store } = this.deps;

    await waitWithoutTimeout(
      this.deps,
      () => this.halted || !store.isDriverAlive(taskId) || !isQueued(store.load(taskId))
    );

    for (let turn = this.nextTurn(taskId); turn !== undefined && !this.halted; turn = this.nextTurn(taskId)) {
      await this.runTurn(taskId, turn);
    }
  }

  /** Why the turn did not handle its messages; undefined when it did. */
  private async turnError(task: TaskState, text: string): Promise<string | undefined> {
    try {
      const { limit, outcome } = await this.runAgent(task, text);
      if (limit !== undefined) {
        return `the brief update ${limitText(limit)}`;
      }

      const { exitCode, stopped } = outcome;
      if (exitCode === 0 && !stopped) {
        return undefined;
      }
      if (this.halted) {
        return INTERRUPTED_ERROR;
      }

      return stopped ? 'the brief update was stopped' : `the brief agent exited with code ${exitCode}`;
    } catch (error) {
      return errorMessage(error);
    }
  }

  /** Looks again after each release: a message sent just before one found the lock held and started no update. */
  private async updateUntilRead(taskId: string): Promise<void> {
    while (!this.halted && this.nextTurn(taskId) !== undefined) {
      const lock = this.deps.store.acquireBriefLock(taskId);
      if (lock === undefined) {
        return;
      }

      try {
        await this.runTurns(taskId);
      } finally {
        lock.release();
      }
    }
  }
}

function messageTexts(events: readonly InboxEvent[]): string[] {
  return events.flatMap(event => (event.type === 'message' ? [event.text] : []));
}
