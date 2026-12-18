import type { CallApiContextParams } from 'promptfoo';

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { PersonaInput } from '../testing/temp-repo.js';

import { FakeRunner } from '../testing/fake-runner.js';
import { TempRepo } from '../testing/temp-repo.js';
import { type EvalHost, systemEvalHost } from './eval-host.js';
import JudgeProvider from './judge-provider.js';
import PersonaProvider from './persona-provider.js';

const PATCH = `diff --git a/README.md b/README.md
--- a/README.md
+++ b/README.md
@@ -1 +1 @@
-# temp repo
+# changed repo
`;

/** promptfoo types the output as any. */
interface Reply {
  readonly output?: string;
  readonly error?: string;
}

class EvalFixture {
  readonly repo: TempRepo;
  readonly runner = new FakeRunner();

  constructor(persona: Partial<PersonaInput> = {}) {
    this.repo = TempRepo.create({
      workflow: { stages: [{ name: 'critique', description: 'Critique', persona: 'critic' }] },
      personas: [
        { name: 'critic', description: 'Critic', prompt: 'Criticize.', reads: ['brief.md'], writes: [], ...persona },
      ],
    });

    onTestFinished(() => {
      this.repo.remove();
    });
  }

  judge(prompt: string): Promise<Reply> {
    return new JudgeProvider({ config: { basePath: this.repo.root, model: 'judge-model' } }, this.host()).callApi(
      prompt
    );
  }

  /** Runs the case in evals/one, with `files` in it, from the repo's first commit. */
  run(files: Record<string, string>, vars: Record<string, string> = {}, abortSignal?: AbortSignal): Promise<Reply> {
    const base = this.repo.git('rev-list', '--max-parents=0', 'HEAD');

    for (const [file, content] of Object.entries({ 'task/brief.md': '# Fix it\n', ...files })) {
      this.repo.writeFile(path.join('evals/one', file), content);
    }

    const provider = new PersonaProvider({ config: { basePath: path.join(this.repo.root, 'evals') } }, this.host());

    const context: CallApiContextParams = {
      prompt: { raw: '', label: '' },
      vars: { case: 'one', persona: 'critic', base, ...vars },
    };

    return provider.callApi('', context, { abortSignal });
  }

  private host(): EvalHost {
    const { runner } = this;

    return { ...systemEvalHost(), claude: runner, runners: () => ({ claude: runner, agy: runner, ollama: runner }) };
  }
}

describe('PersonaProvider', () => {
  it('runs the persona on the base commit plus the patch, without any later commit', async () => {
    const fixture = new EvalFixture();
    fixture.repo.commitIn(fixture.repo.root, { files: { 'later.txt': 'the fix' }, message: 'later' });
    const seen: string[] = [];

    fixture.runner.enqueue({
      turns: [
        {
          text: 'VERDICT: FAIL',
          during: ({ cwd }) => {
            seen.push(fs.readFileSync(path.join(cwd, 'README.md'), 'utf8'), ...fs.readdirSync(cwd));
          },
        },
      ],
    });

    const { output } = await fixture.run({ 'change.patch': PATCH });

    expect(output).toBe('# FINAL MESSAGE\n\nVERDICT: FAIL');
    expect(seen[0]).toBe('# changed repo\n');
    expect(seen).not.toContain('later.txt');

    const request = fixture.runner.runs[0]?.request;
    expect(request?.firstMessage).toContain('Fix it');
    expect(fs.existsSync(request?.cwd ?? '')).toBe(false);
  });

  it('returns what the persona wrote, and checks it with files it could not see', async () => {
    const fixture = new EvalFixture({ writes: ['notes.md'] });
    const seen: string[] = [];

    fixture.runner.enqueue({
      turns: [
        {
          text: 'Built.',
          files: { 'notes.md': 'My notes' },
          during: ({ cwd }) => {
            seen.push(...fs.readdirSync(cwd));
            fs.writeFileSync(path.join(cwd, 'answer.txt'), '42');
          },
        },
      ],
    });

    const { output } = await fixture.run({ 'hidden/expected.txt': '42' }, { verify: 'cmp answer.txt expected.txt' });

    expect(output).toContain('# FILE: notes.md\n\nMy notes');
    expect(output).not.toContain('FILE: brief.md');
    expect(output).toContain('+42');
    expect(output).toContain('# VERIFY: exit code 0');
    expect(seen).not.toContain('expected.txt');
  });

  it.each([
    ['a run that fails', {}, 'code 1'],
    ['a persona that no stage runs', { persona: 'critik' }, 'critik'],
    ['a short sha', { base: 'abc123' }, 'full commit sha'],
  ])('reports %s as an error, not as a wrong answer', async (_name, vars, message) => {
    const fixture = new EvalFixture();
    fixture.runner.enqueue({ turns: [{ text: 'VERDICT: PASS' }], exitCode: 1 });

    const { error, output } = await fixture.run({}, vars);

    expect(error).toContain(message);
    expect(output).toBeUndefined();
  });

  it('tells the agent to stop once promptfoo aborts the call', async () => {
    const fixture = new EvalFixture();
    fixture.runner.enqueue({ turns: [{ text: 'VERDICT: PASS' }] });

    await fixture.run({}, {}, AbortSignal.abort());

    expect(fixture.runner.runs[0]?.request.channel.control()).toBe('stop');
  });
});

describe('JudgeProvider', () => {
  it('asks the judge without tools and returns its JSON', async () => {
    const fixture = new EvalFixture();
    fixture.runner.enqueue({ turns: [{ text: '{"pass":true}' }] });

    const chat = [
      { role: 'system', content: 'Grade it.' },
      { role: 'user', content: 'The output' },
    ];

    const { output } = await fixture.judge(JSON.stringify(chat));

    expect(output).toBe('{"pass":true}');

    expect(fixture.runner.runs[0]?.request).toMatchObject({
      systemPrompt: 'Grade it.',
      firstMessage: 'The output',
      model: 'judge-model',
      permissions: 'none',
    });
  });
});
