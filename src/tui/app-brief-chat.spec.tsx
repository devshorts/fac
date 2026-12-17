import { describe, expect, it, onTestFinished } from 'vitest';

import type { ScriptedRun } from '../testing/fake-runner.js';

import { writeBriefChat } from '../tasks/brief-chat.js';
import { BriefFixture, type BriefFixtureOptions } from '../testing/brief-fixture.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const LABEL = 'update the brief; does not start the task';
const WORKING = 'An agent is updating the brief...';
const FAILURE = 'The brief update failed: the brief agent exited with code 2';

const REWRITTEN: ScriptedRun = BriefFixture.answer('Added SSO to the brief.', {
  files: { 'brief.md': '# Add login\n\nUsers log in with SSO.' },
});

const FAILING: ScriptedRun = { ...BriefFixture.answer('No luck.'), exitCode: 2 };

/** The dashboard over the real engine and store, with one held task in the queue; only the agent is faked. */
class BriefScreen {
  readonly f: BriefFixture;
  readonly taskId: string;
  readonly tui: TuiHarness;

  private constructor(options: BriefFixtureOptions) {
    this.f = new BriefFixture(options);
    this.taskId = this.f.queued().id;
    this.tui = TuiHarness.over(this.f.h.app, { appProps: { pollMs: 20 } });

    onTestFinished(() => {
      this.tui.dispose();
    });
  }

  static async open(options: BriefFixtureOptions = {}): Promise<BriefScreen> {
    const screen = new BriefScreen(options);
    await screen.tui.start();

    return screen;
  }

  async openChat(): Promise<void> {
    await this.tui.press(KEYS.enter, 't');
  }

  async sendFromChat(text: string): Promise<void> {
    await this.openChat();
    await this.tui.type(text);
    await this.tui.press(KEYS.enter);
  }

  async sendFromPrompt(text: string): Promise<void> {
    await this.tui.press('m');
    await this.tui.type(text);
    await this.tui.press(KEYS.enter);
  }

  async shows(text: string): Promise<void> {
    await this.tui.waitFor(frame => frame.includes(text));
  }

  /** Plays the update that fac starts for the messages sent so far. */
  async update(run: ScriptedRun): Promise<void> {
    this.f.h.runner.enqueue(run);
    await this.f.h.app.updateBrief(this.taskId);
  }
}

describe('the dashboard prompt of a queued task', () => {
  it('m on a queued task sends to the brief agent', async () => {
    const screen = await BriefScreen.open();
    const { f, taskId, tui } = screen;

    expect(tui.frame()).toContain(`> m: ${LABEL}`);
    expect(tui.footerRow()).toContain('m update brief');

    await screen.sendFromPrompt('Support SSO too.');

    expect(tui.statusRow()).toContain(`Sent to ${taskId}; an agent updates its brief.`);
    expect(tui.frame()).toContain('Your message waits for the agent that updates the brief.');
    expect(f.h.starter).toMatchObject({ briefUpdates: [taskId], started: [] });
  });

  it('keeps the label in the focused prompt until text is typed', async () => {
    const { tui } = await BriefScreen.open();

    await tui.press('m');

    expect(tui.frame()).toContain(LABEL);
    expect(tui.frame()).not.toContain(`m: ${LABEL}`);
  });

  it('shows the reply and the updated summary', async () => {
    const screen = await BriefScreen.open();
    await screen.sendFromPrompt('Support SSO too.');

    await screen.update(REWRITTEN);

    await screen.shows('brief-editor replied:');
    expect(screen.tui.frame()).toContain('Added SSO to the brief.');
    expect(screen.tui.frame()).toContain('Users log in with SSO.');
    expect(screen.tui.frame()).toContain(`> m: ${LABEL}`);
  });

  it('puts the text back when the update fails', async () => {
    const screen = await BriefScreen.open();
    await screen.sendFromPrompt('Support SSO too.');
    expect(screen.tui.frame()).not.toContain('Support SSO too.');

    await screen.update(FAILING);

    await screen.shows('> Support SSO too.');
    expect(screen.tui.frame()).toContain(FAILURE);
    expect(screen.tui.frame()).toContain('Send a message to try again.');
  });

  it('does not put the text back when the update succeeds', async () => {
    const screen = await BriefScreen.open();
    await screen.sendFromPrompt('Support SSO too.');
    await screen.update(REWRITTEN);
    await screen.shows('brief-editor replied:');

    screen.f.h.app.say(screen.taskId, 'From another terminal.');
    await screen.update(FAILING);

    await screen.shows(FAILURE);
    expect(screen.tui.frame()).not.toContain('> Support SSO too.');
  });

  it('does not replace newer text', async () => {
    const screen = await BriefScreen.open();
    await screen.sendFromPrompt('Support SSO too.');
    await screen.tui.press('m');
    await screen.tui.type('And passkeys.');

    await screen.update(FAILING);

    await screen.shows(FAILURE);
    expect(screen.tui.frame()).toContain('> And passkeys.');
    expect(screen.tui.frame()).not.toContain('Support SSO too.');
  });

  it('does not put the text back once the task has started, because the first stage gets it', async () => {
    const screen = await BriefScreen.open();
    const { f, taskId, tui } = screen;
    await screen.sendFromPrompt('Support SSO too.');

    writeBriefChat(f.h.store, taskId, { ...f.chat(taskId), readCursor: 1, error: 'exit 2' });
    f.h.store.save({ ...f.h.task(taskId), status: 'running' });

    await tui.waitFor(frame => !frame.includes(LABEL) && frame.includes('running'));
    expect(f.h.app.getTask(taskId).briefChat?.status).toBe('failed');
    expect(tui.frame()).not.toContain('Support SSO too.');
  });

  it('keeps the draft when say throws', async () => {
    const screen = await BriefScreen.open({ personas: [BriefFixture.sketcher] });

    await screen.sendFromPrompt('Support SSO too.');

    expect(screen.tui.statusRow()).toContain('brief-editor');
    expect(screen.tui.frame()).toContain('> Support SSO too.');
  });

  it('says so while the agent works', async () => {
    const screen = await BriefScreen.open();
    await screen.sendFromPrompt('Support SSO too.');

    screen.f.lockBrief(screen.taskId);

    await screen.shows(WORKING);
    await screen.openChat();
    expect(screen.tui.frame()).toContain('... thinking');
  });
});

describe('the Chat tab of a queued task', () => {
  it('sends to the brief agent and shows both sides', async () => {
    const screen = await BriefScreen.open();
    await screen.openChat();
    expect(screen.tui.frame()).toContain(LABEL);
    await screen.tui.press(KEYS.esc);
    expect(screen.tui.frame()).toContain(`down to ${LABEL}`);

    await screen.tui.press('t');
    await screen.tui.type('Support SSO too.');
    await screen.tui.press(KEYS.enter);
    expect(screen.tui.statusRow()).toContain(`Sent to ${screen.taskId}; an agent updates its brief.`);
    await screen.update(REWRITTEN);

    await screen.shows('Added SSO to the brief.');
    expect(screen.tui.frame()).toContain('Support SSO too.');
    expect(screen.tui.frame()).toContain(LABEL);
  });

  it('puts the text back when the update fails', async () => {
    const screen = await BriefScreen.open();
    await screen.sendFromChat('Support SSO too.');

    await screen.update(FAILING);

    await screen.shows('> Support SSO too.');
    expect(screen.tui.frame()).toContain(FAILURE);
  });
});
