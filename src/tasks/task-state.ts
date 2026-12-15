import { z } from 'zod';

import { RunnerKindSchema } from '../config/schema.js';

export const TaskStatusSchema = z.enum(['ready', 'running', 'awaiting_gate', 'paused', 'blocked', 'failed', 'done']);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const RunKindSchema = z.enum(['setup', 'persona', 'command', 'cleanup']);
export type RunKind = z.infer<typeof RunKindSchema>;

/** Token counts a runner CLI reported. Absent fields were not reported. */
export const RunTokensSchema = z.strictObject({
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  cacheReadTokens: z.number().int().nonnegative().optional(),
  cacheCreationTokens: z.number().int().nonnegative().optional(),
});
export type RunTokens = z.infer<typeof RunTokensSchema>;

/** Tokens plus the cost of one run (or a sum of runs). Absent fields were not reported. */
export const RunUsageSchema = RunTokensSchema.extend({
  /** US dollars attributable to this run, derived from what the CLI reported; fac never estimates cost. */
  costUsd: z.number().nonnegative().optional(),
});
export type RunUsage = z.infer<typeof RunUsageSchema>;

export const RunRecordSchema = z.strictObject({
  runId: z.string(),
  stage: z.string(),
  kind: RunKindSchema,
  persona: z.string().optional(),
  runner: RunnerKindSchema.optional(),
  model: z.string().optional(),
  /** claude session uuid or agy conversation_id; set as soon as it is known. */
  sessionId: z.string().optional(),
  startedAt: z.string(),
  endedAt: z.string().optional(),
  exitCode: z.number().int().nullable().optional(),
  verdict: z.enum(['pass', 'fail']).optional(),
  needsHuman: z.boolean().optional(),
  /** Milliseconds, max(0, Date.parse(endedAt) - Date.parse(startedAt)); written together with endedAt. */
  durationMs: z.number().int().nonnegative().optional(),
  ...RunUsageSchema.shape,
  /** Relative to the task folder, e.g. runs/<runId>.jsonl */
  logPath: z.string(),
});
export type RunRecord = z.infer<typeof RunRecordSchema>;

export const TaskStateSchema = z.strictObject({
  id: z.string().regex(/^T-\d{3,}$/),
  title: z.string(),
  branch: z.string(),
  /** Relative to the main repo root, e.g. .factory/worktrees/T-001 */
  worktree: z.string(),
  /** Commit sha the branch was cut from. */
  baseRef: z.string(),
  stage: z.string(),
  status: TaskStatusSchema,
  setupDone: z.boolean().default(false),
  /** stage name -> times it failed back to its onFail stage */
  loops: z.record(z.string(), z.number().int()).default({}),
  /** Why the task is blocked/failed/paused, or what the gate is waiting on. */
  note: z.string().optional(),
  /** Human feedback to deliver on the next run of the current stage (from a reply at the gate). */
  pendingFeedback: z.string().optional(),
  /** Number of inbox.jsonl lines the driver has consumed. */
  inboxCursor: z.number().int().nonnegative().default(0),
  runs: z.array(RunRecordSchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TaskState = z.infer<typeof TaskStateSchema>;

/**
 * inbox.jsonl: the only channel from the TUI/CLI/skill to a driver. Append-only.
 * approve/reply carry the stage they target so a stale or doubled keypress cannot approve a later gate.
 */
export const InboxEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('message'), text: z.string().min(1), at: z.string() }),
  z.strictObject({ type: z.literal('approve'), stage: z.string(), at: z.string() }),
  z.strictObject({ type: z.literal('reply'), stage: z.string(), text: z.string().min(1), at: z.string() }),
  z.strictObject({ type: z.literal('pause'), at: z.string() }),
  z.strictObject({ type: z.literal('stop'), at: z.string() }),
  z.strictObject({ type: z.literal('resume'), at: z.string() }),
]);
export type InboxEvent = z.infer<typeof InboxEventSchema>;

/** Statuses where no driver needs to be running. */
export const RESTING_STATUSES: ReadonlySet<TaskStatus> = new Set([
  'awaiting_gate',
  'paused',
  'blocked',
  'failed',
  'done',
]);
