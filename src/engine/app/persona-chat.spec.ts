import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ScriptedRun } from '../../testing/fake-runner.js';
import type { PersonaChat } from '../engine-contracts.js';

import { PersonaSchema } from '../../config/schema.js';
import { ClaudeStubHarness } from '../../testing/claude-stub-harness.js';
import { DriverHarness } from '../../testing/driver-harness.js';
import { FactoryError } from '../errors.js';

const PERSONA = PersonaSchema.parse({
  name: 'helper',
  description: 'Answers',
  model: 'sonnet',
  permissions: 'none',
  prompt: 'Answer in one word.',
});

const REPO = {
  workflow: { stages: [{ name: 'ship', description: 'Ship it', run: 'echo ship' }], claudeExtensions: true },
  personas: [],
};

class ChatFixture {
  readonly h = DriverHarness.create(REPO);
  /** Does not exist until a chat creates it. */
  readonly dir = path.join(this.h.repo.root, 'chat', 'helper');

  get requests() {
    return this.h.runner.runs.map(run => run.request);
  }

  constructor() {
    onTestFinished(() => this.h.dispose());
  }

  log(): string {
    return fs.readFileSync(path.join(this.dir, 'log.jsonl'), 'utf8');
  }

  open(...runs: ScriptedRun[]): PersonaChat {
    this.h.runner.enqueue(...runs);

    return this.h.app.openPersonaChat(PERSONA, { dir: this.dir, sessionName: 'fac helper' });
  }
}

function reply(text: string): ScriptedRun {
  return { turns: [{ text }] };
}

describe('FactoryApp.openPersonaChat', () => {
  it('runs the persona in its folder, with no other folder, check command or extensions', async () => {
    const f = new ChatFixture();

    expect(await f.open(reply('Yes.')).send('Is it on?')).toBe('Yes.');

    expect(f.requests).toMatchObject([
      {
        cwd: f.dir,
        systemPrompt: 'Answer in one word.',
        firstMessage: 'Is it on?',
        model: 'sonnet',
        permissions: 'none',
        claudeExtensions: false,
        allowedTools: [],
        addDirs: [],
        checkCommand: undefined,
        resumeSessionId: undefined,
        sessionName: 'fac helper',
      },
    ]);
  });

  it('resumes its session for a later message and keeps one log', async () => {
    const f = new ChatFixture();
    const chat = f.open(reply('Yes.'), reply('No.'));

    await chat.send('Is it on?');
    expect(await chat.send('And now?')).toBe('No.');

    expect(f.requests[1]).toMatchObject({ firstMessage: 'And now?', resumeSessionId: f.h.runner.runs[0]?.sessionId });
    expect(f.log()).toContain('Yes.');
    expect(f.log()).toContain('No.');
  });

  it('starts a new session and log for a new chat', async () => {
    const f = new ChatFixture();
    await f.open(reply('Yes.')).send('Is it on?');

    await f.open(reply('No.')).send('Is it on?');

    expect(f.requests[1]?.resumeSessionId).toBeUndefined();
    expect(f.log()).not.toContain('Yes.');
  });

  it.each<{ name: string; run: ScriptedRun; reason: string }>([
    { name: 'an exit code', run: { ...reply('Half an answer'), exitCode: 1 }, reason: 'exited with code 1' },
    { name: 'no text', run: reply('  \n'), reason: 'ended without a reply' },
  ])('names the log of a run that ends with $name', async ({ run, reason }) => {
    const f = new ChatFixture();

    const error: unknown = await f
      .open(run)
      .send('Is it on?')
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(FactoryError);
    expect((error as Error).message).toContain(reason);
    expect((error as Error).message).toContain(path.join(f.dir, 'log.jsonl'));
  });

  it('fails when the run ends without a session', async () => {
    const f = new ChatFixture();
    const chat = f.open(reply('Yes.'));
    const run = f.h.runner.run.bind(f.h.runner);

    vi.spyOn(f.h.runner, 'run').mockImplementation(async request => ({
      ...(await run(request)),
      sessionId: undefined,
    }));

    await expect(chat.send('Is it on?')).rejects.toThrow(/without a session/);
  });

  it('fails when it cannot create its folder', async () => {
    const f = new ChatFixture();
    f.h.repo.writeFile('chat', 'a file where the folder belongs');

    await expect(f.open(reply('Yes.')).send('Is it on?')).rejects.toThrow(FactoryError);
  });
});

describe('PersonaChat.stop', () => {
  it('kills the agent and makes send reject', async () => {
    const h = ClaudeStubHarness.create(REPO);
    const chat = h.app.openPersonaChat(PERSONA, { dir: path.join(h.repo.root, 'chat'), sessionName: 'fac helper' });
    const sent = chat.send('Is it on?').catch((thrown: unknown) => thrown);
    const [pid = 0] = await h.waitForPids(1);

    await chat.stop();

    expect(await sent).toEqual(new FactoryError('The helper agent was stopped.'));
    expect(() => process.kill(pid, 0)).toThrow('ESRCH');
  });

  it('leaves no signal handler behind', async () => {
    const f = new ChatFixture();
    const before = process.listenerCount('SIGINT');
    let during = 0;

    const run: ScriptedRun = {
      turns: [
        {
          text: 'Yes.',
          during: () => {
            during = process.listenerCount('SIGINT');
          },
        },
      ],
    };

    await f.open(run).send('Is it on?');

    expect(during).toBe(before + 1);
    expect(process.listenerCount('SIGINT')).toBe(before);
  });

  it('starts no agent after it', async () => {
    const f = new ChatFixture();
    const chat = f.open(reply('Yes.'));
    await chat.stop();

    await expect(chat.send('Is it on?')).rejects.toThrow('The helper agent was stopped.');

    expect(f.requests).toEqual([]);
  });
});
