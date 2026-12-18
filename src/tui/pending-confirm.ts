import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { GateAnswers } from '../tasks/gate-questions.js';
import type { AnsweredCount } from './gate-panel/gate-panel-state.js';
import type { ConfirmScope } from './key-scopes.js';

import { withStartOutcome } from '../views/start-outcome.js';

/** The gate approval waiting for confirm-yes or confirm-no. */
export interface PendingApproval {
  readonly kind: 'approve';
  readonly taskId: string;
  readonly stage: string;
}

/** The proposed split whose tasks are created on confirm-yes. */
export interface PendingSplit {
  readonly kind: 'split';
  readonly taskId: string;
  readonly stage: string;
}

/** The answers waiting for confirm-yes or confirm-no. */
export interface PendingAnswers extends AnsweredCount {
  readonly kind: 'answer';
  readonly taskId: string;
  readonly answers: GateAnswers;
}

interface PendingByKind {
  readonly answer: PendingAnswers;
  readonly approve: PendingApproval;
  readonly split: PendingSplit;
}

type PendingKind = keyof PendingByKind;

export type PendingConfirm = PendingByKind[PendingKind];

/** What a y/n prompt asks, and what each answer to it does. */
export interface ConfirmPrompt {
  readonly scope: ConfirmScope;
  readonly question: string;
  /** Sends what the prompt asks about; returns the status text. */
  readonly send: (app: FactoryAppApi) => string;
  /** The status text after confirm-no. */
  readonly cancelled: string;
  /** Sending removes the task's worktree, so its changes are read again. */
  readonly removesWorktree: boolean;
}

const CONFIRM_PROMPTS: { readonly [Kind in PendingKind]: (pending: PendingByKind[Kind]) => ConfirmPrompt } = {
  answer: ({ taskId, answered, total, answers }) => ({
    scope: 'gate-confirm',
    question: `Send ${answered} of ${total} answers for ${taskId}?`,
    send: app => withStartOutcome(`Answered ${taskId}; the stage will revise.`, app.answer(taskId, answers, 'tui')),
    cancelled: 'Nothing sent; your picks stay.',
    removesWorktree: false,
  }),
  approve: ({ taskId, stage }) => ({
    scope: 'confirm',
    question: `Approve ${stage} for ${taskId}?`,
    send: app => withStartOutcome(`Approved ${stage} for ${taskId}.`, app.approve(taskId, 'tui')),
    cancelled: 'Approval cancelled.',
    removesWorktree: false,
  }),
  split: ({ taskId, stage }) => ({
    scope: 'confirm',
    question: `Create the tasks ${stage} proposes in place of ${taskId}?`,
    send: app => {
      const { created, unfinished } = app.split(taskId, 'tui');

      return [`Split ${taskId} into ${created.map(task => task.taskId).join(', ')}.`, ...unfinished].join(' ');
    },
    cancelled: 'Split cancelled.',
    removesWorktree: true,
  }),
};

function promptOfKind<Kind extends PendingKind>(kind: Kind, pending: PendingByKind[Kind]): ConfirmPrompt {
  return CONFIRM_PROMPTS[kind](pending);
}

export function confirmPrompt(pending: PendingConfirm): ConfirmPrompt {
  return promptOfKind(pending.kind, pending);
}
