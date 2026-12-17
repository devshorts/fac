import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { InboxEvent, RunRecord } from './task-state.js';

import { FactoryError } from '../engine/errors.js';
import { systemEnv } from '../env/runtime-env.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { EngineFixtures } from '../testing/engine-fixtures.js';
import {
  BRIEF_CHAT_FILE,
  BRIEF_CHAT_STAGE,
  hasEventsForDriver,
  hasUnreadBriefMessage,
  hearsBriefMessages,
  readBriefChat,
  writeBriefChat,
} from './brief-chat.js';
import { FileTaskStore } from './file-task-store.js';

const AT = '2026-01-01T12:00:00.000Z';
const APPROVE: InboxEvent = { type: 'approve', stage: 'plan', at: AT };
const MESSAGE: InboxEvent = { type: 'message', text: 'Support SSO too.', at: AT };
const RENAME: InboxEvent = { type: 'rename', title: 'New title', at: AT };

const STATE_BEFORE_BRIEF_CHATS = `id: T-001
title: Dark mode
kind: change
branch: factory/T-001-dark-mode
worktree: .factory/worktrees/T-001
baseRef: dd1d01bcb7d85827c61e1d51870f5fe0b9b71d47
stage: intake
status: ready
setupDone: false
loops: {}
conflictLoops: {}
inboxCursor: 0
runs: []
queueRank: a0
dependsOn: []
createdAt: 2026-12-15T01:52:50.849Z
updatedAt: 2026-12-15T02:13:45.004Z
`;

function storeWithTask(): { paths: FactoryPaths; store: FileTaskStore; taskId: string } {
  const paths = new FactoryPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-brief-chat-')));

  onTestFinished(() => {
    fs.rmSync(paths.repoRoot, { recursive: true, force: true });
  });

  const store = new FileTaskStore(paths, systemEnv);

  return { paths, store, taskId: store.allocateId() };
}

describe('brief-chat.yaml', () => {
  it('reads as an empty conversation when it is missing', () => {
    const { store, taskId } = storeWithTask();

    expect(readBriefChat(store, taskId)).toEqual({ handledCursor: 0, readCursor: 0, runs: [] });
  });

  it('round-trips the cursors, the runs and the error', () => {
    const { store, taskId } = storeWithTask();
    const run: RunRecord = EngineFixtures.run({ stage: BRIEF_CHAT_STAGE, startedAt: '2026-01-01T00:00:00.000Z' });
    const chat = { handledCursor: 1, readCursor: 2, runs: [run], error: 'brief-editor exited with code 2' };

    writeBriefChat(store, taskId, chat);

    expect(readBriefChat(store, taskId)).toEqual(chat);
  });

  it.each([
    ['broken YAML', 'runs: [unclosed'],
    ['a wrong type', 'handledCursor: many'],
  ])('names the file when it holds %s', (_problem, content) => {
    const { store, taskId } = storeWithTask();
    store.writeTaskFile(taskId, BRIEF_CHAT_FILE, content);

    const read = (): unknown => readBriefChat(store, taskId);

    expect(read).toThrow(FactoryError);
    expect(read).toThrow(/T-001\/brief-chat\.yaml/);
  });

  it('leaves a state.yaml written before brief chats loadable', () => {
    const { paths, store, taskId } = storeWithTask();
    fs.writeFileSync(paths.stateFile(taskId), STATE_BEFORE_BRIEF_CHATS);

    expect(store.load(taskId)).toMatchObject({ id: 'T-001', status: 'ready', queueRank: 'a0', runs: [] });
  });
});

describe('hearsBriefMessages', () => {
  const run = EngineFixtures.run({ stage: 'plan', startedAt: '2026-01-01T00:00:00.000Z' });

  it.each([
    { name: 'a queued change task', task: EngineFixtures.queuedTask('T-001'), expected: true },
    {
      name: 'a held change task',
      task: EngineFixtures.queuedTask('T-001', 'a0', { hold: { source: 'cli' } }),
      expected: true,
    },
    {
      name: 'a queued onboard task',
      task: EngineFixtures.queuedTask('T-001', 'a0', { kind: 'onboard' }),
      expected: false,
    },
    { name: 'a task with a run', task: EngineFixtures.task({ status: 'ready', runs: [run] }), expected: false },
    { name: 'a paused task', task: EngineFixtures.task({ status: 'paused' }), expected: false },
  ])('$name -> $expected', ({ task, expected }) => {
    expect(hearsBriefMessages(task)).toBe(expected);
  });
});

describe('hasUnreadBriefMessage', () => {
  const queued = EngineFixtures.queuedTask('T-001');

  it.each([
    { name: 'a message no turn has read', task: queued, readCursor: 0, expected: true },
    { name: 'a message a turn has read', task: queued, readCursor: 1, expected: false },
    { name: 'a message the driver has read', task: { ...queued, inboxCursor: 1 }, readCursor: 0, expected: false },
    {
      name: 'a message to a paused task',
      task: EngineFixtures.task({ status: 'paused' }),
      readCursor: 0,
      expected: false,
    },
  ])('$name -> $expected', ({ task, readCursor, expected }) => {
    const { store, taskId } = storeWithTask();
    store.appendInbox(taskId, MESSAGE);
    store.appendInbox(taskId, RENAME);

    expect(hasUnreadBriefMessage(store, task, { readCursor })).toBe(expected);
  });
});

describe('hasEventsForDriver', () => {
  const queued = EngineFixtures.queuedTask('T-001');
  const blocked = EngineFixtures.task({ status: 'blocked' });

  it.each([
    { name: 'a message to a queued task', task: queued, events: [MESSAGE], expected: false },
    { name: 'a message to a blocked task', task: blocked, events: [MESSAGE], expected: true },
    { name: 'a rename', task: blocked, events: [RENAME], expected: false },
    { name: 'an approve among others', task: queued, events: [RENAME, MESSAGE, APPROVE], expected: true },
    { name: 'no event', task: blocked, events: [], expected: false },
  ])('$name -> $expected', ({ task, events, expected }) => {
    expect(hasEventsForDriver(task, events)).toBe(expected);
  });
});
