import type { AnsweredQuestion, GateSource, HoldSource, InboxEvent } from './task-state.js';

/** One decision about a task, read from its inbox; `at` is the event's ISO-8601 UTC time. */
export type DecisionEntry = { taskId: string; at: string } & (
  | { kind: 'answer'; stage: string; source: GateSource | undefined; answers: AnsweredQuestion[]; text: string }
  | { kind: 'approve'; stage: string; source: GateSource | undefined }
  | { kind: 'cancel'; source: HoldSource; reason: string | undefined }
  | { kind: 'done'; source: HoldSource; reason: string }
  | { kind: 'pause'; source: HoldSource | undefined; reason: string | undefined }
  | { kind: 'reply'; stage: string; source: GateSource | undefined; text: string }
  | { kind: 'resume'; from: string | undefined }
  | { kind: 'split'; stage: string; source: GateSource | undefined; tasks: string[] }
  | { kind: 'stop' }
);

/** Pure. A reply with `answers` becomes kind 'answer'; messages, renames and brainstorm toggles are skipped. Append order is time order. */
export function buildDecisionLog(taskId: string, events: readonly InboxEvent[]): DecisionEntry[] {
  return events.flatMap((event): DecisionEntry[] => {
    const at = event.at;
    switch (event.type) {
      case 'reply':
        if (event.answers !== undefined) {
          return [
            {
              taskId,
              at,
              kind: 'answer',
              stage: event.stage,
              source: event.source,
              answers: event.answers,
              text: event.text,
            },
          ];
        }

        return [{ taskId, at, kind: 'reply', stage: event.stage, source: event.source, text: event.text }];
      case 'approve':
        return [{ taskId, at, kind: 'approve', stage: event.stage, source: event.source }];
      case 'split':
        return [{ taskId, at, kind: 'split', stage: event.stage, source: event.source, tasks: event.tasks }];
      case 'pause':
        return [{ taskId, at, kind: 'pause', source: event.source, reason: event.reason }];
      case 'stop':
        return [{ taskId, at, kind: 'stop' }];
      case 'cancel':
        return [{ taskId, at, kind: 'cancel', source: event.source, reason: event.reason }];
      case 'done':
        return [{ taskId, at, kind: 'done', source: event.source, reason: event.reason }];
      case 'resume':
        return [{ taskId, at, kind: 'resume', from: event.from }];
      case 'brainstorm':
      case 'message':
      case 'rename':
        return [];
    }
  });
}

/**
 * Pure. Reverses each per-task log, concatenates them in the given order (task id order), then stable-sorts newest
 * first, so same-instant entries of one task stay newest first and cross-task ties keep task id order.
 */
export function newestFirst(logs: readonly (readonly DecisionEntry[])[]): DecisionEntry[] {
  const reversed = logs.flatMap(log => [...log].reverse());

  return reversed.sort((a, b) => b.at.localeCompare(a.at));
}
