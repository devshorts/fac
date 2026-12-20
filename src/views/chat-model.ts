import type { AgentChatItem } from '../runners/runner.js';
import type { InboxEvent, RunRecord } from '../tasks/task-state.js';

import { runAgentLabel } from '../tasks/run-agent.js';

/** What the agent said during one run, parsed from its log. */
export interface RunChat {
  readonly run: RunRecord;
  readonly items: readonly AgentChatItem[];
}

/** What an agent said last. */
export interface AgentReply {
  readonly persona: string;
  readonly text: string;
}

export type YouEventType = 'approve' | 'message' | 'reply' | 'split';

export type ChatEntry =
  | {
      readonly kind: 'agent';
      readonly runId: string;
      readonly at: string;
      readonly stage: string;
      readonly persona: string;
      readonly item: AgentChatItem;
    }
  | {
      readonly kind: 'you';
      readonly type: YouEventType;
      readonly at: string;
      readonly stage: string | undefined;
      readonly text: string | undefined;
    };

function speakerOf(run: RunRecord): string {
  return runAgentLabel(run) ?? run.stage;
}

/** The last text item of the last run; undefined when that run said nothing. */
export function lastReply(runChats: readonly RunChat[]): AgentReply | undefined {
  const last = runChats.at(-1);
  const said = last?.items.findLast(item => item.kind === 'text');

  return last === undefined || said === undefined ? undefined : { persona: speakerOf(last.run), text: said.text };
}

function stageAt(runs: readonly RunRecord[], at: string): string | undefined {
  return runs.filter(run => run.startedAt <= at).at(-1)?.stage;
}

function messageEntry({ at }: InboxEvent, text: string, runs: readonly RunRecord[]): ChatEntry {
  return { kind: 'you', type: 'message', at, stage: stageAt(runs, at), text };
}

function youEntries(events: readonly InboxEvent[], runs: readonly RunRecord[]): ChatEntry[] {
  return events.flatMap((event): ChatEntry[] => {
    switch (event.type) {
      case 'approve':
        return [{ kind: 'you', type: 'approve', at: event.at, stage: event.stage, text: undefined }];
      case 'reply':
        return [{ kind: 'you', type: 'reply', at: event.at, stage: event.stage, text: event.text }];
      case 'split': {
        const text = `split into ${event.tasks.join(', ')}`;

        return [{ kind: 'you', type: 'split', at: event.at, stage: event.stage, text }];
      }
      case 'message':
        return [messageEntry(event, event.text, runs)];
      case 'resume':
        return event.text === undefined ? [] : [messageEntry(event, event.text, runs)];
      case 'brainstorm':
      case 'cancel':
      case 'done':
      case 'pause':
      case 'rename':
      case 'stop':
        return [];
    }
  });
}

function agentEntries(runChat: RunChat): ChatEntry[] {
  const { run } = runChat;

  return runChat.items.map(item => ({
    kind: 'agent',
    runId: run.runId,
    at: run.startedAt,
    stage: run.stage,
    persona: speakerOf(run),
    item,
  }));
}

/**
 * Your messages, replies, approvals and splits plus every agent turn, oldest first. Agent items carry their run's
 * start time, so a message sent during a run sorts after that run's items.
 */
export function buildChat(events: readonly InboxEvent[], runChats: readonly RunChat[]): ChatEntry[] {
  const runs = runChats.map(runChat => runChat.run).toSorted((a, b) => a.startedAt.localeCompare(b.startedAt));
  const entries = [...youEntries(events, runs), ...runChats.flatMap(agentEntries)];

  return entries.toSorted((a, b) => a.at.localeCompare(b.at));
}

export type ChatBlock =
  | { readonly kind: 'divider'; readonly stage: string; readonly at: string }
  | {
      readonly kind: 'message';
      readonly speaker: 'you' | 'agent';
      readonly name: string;
      readonly at: string;
      readonly text: string;
    }
  /** One or more consecutive tool calls of one run; each call's text is like "Bash pnpm test". */
  | { readonly kind: 'tools'; readonly at: string; readonly calls: readonly AgentChatItem[] }
  | { readonly kind: 'thinking'; readonly name: string }
  /** Why an agent did not finish what your last message asked for. */
  | { readonly kind: 'failure'; readonly text: string };

function messageBlock(entry: ChatEntry): ChatBlock {
  if (entry.kind === 'agent') {
    return { kind: 'message', speaker: 'agent', name: entry.persona, at: entry.at, text: entry.item.text };
  }
  const text = entry.text ?? `approved ${entry.stage ?? '-'}`;

  return { kind: 'message', speaker: 'you', name: 'you', at: entry.at, text };
}

function isTool(entry: ChatEntry): entry is Extract<ChatEntry, { kind: 'agent' }> {
  return entry.kind === 'agent' && entry.item.kind === 'tool';
}

function continuesToolRun(
  previous: ChatEntry | undefined,
  entry: ChatEntry
): entry is Extract<ChatEntry, { kind: 'agent' }> {
  return isTool(entry) && previous !== undefined && isTool(previous) && previous.runId === entry.runId;
}

/**
 * Folds entries into blocks: a divider before the first entry and whenever an entry's stage differs from
 * the last divider's (entries with no stage never start one); consecutive tool items of one run become one
 * 'tools' block; `thinking` (persona names) appends one thinking block per name, in order.
 */
export function foldChat(entries: readonly ChatEntry[], thinking: readonly string[]): ChatBlock[] {
  const blocks: ChatBlock[] = [];
  let dividerStage: string | undefined;

  entries.forEach((entry, index) => {
    if (entry.stage !== undefined && entry.stage !== dividerStage) {
      blocks.push({ kind: 'divider', stage: entry.stage, at: entry.at });
      dividerStage = entry.stage;
    }
    const last = blocks.at(-1);
    if (last?.kind === 'tools' && continuesToolRun(entries[index - 1], entry)) {
      blocks[blocks.length - 1] = { ...last, calls: [...last.calls, entry.item] };

      return;
    }
    blocks.push(isTool(entry) ? { kind: 'tools', at: entry.at, calls: [entry.item] } : messageBlock(entry));
  });

  return [...blocks, ...thinking.map(name => ({ kind: 'thinking' as const, name }))];
}

function toolName(call: string): string {
  return call.trim().split(/\s+/)[0] ?? call;
}

/** "ran N tools (Bash x3, Edit x2)": tool name = first word of the call; count desc, ties by first appearance. */
export function toolRunSummary(calls: readonly string[]): string {
  const counts = new Map<string, number>();
  calls.forEach(call => counts.set(toolName(call), (counts.get(toolName(call)) ?? 0) + 1));
  const ranked = [...counts.entries()].toSorted((a, b) => b[1] - a[1]);

  return `ran ${calls.length} tools (${ranked.map(([name, count]) => `${name} x${count}`).join(', ')})`;
}
