import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';

import type { Persona } from '../schema.js';

import { BLOCKED_PREFIX } from '../../engine/signals/blocked-report.js';
import { formatGraphText } from '../../graph/graph-text.js';
import { buildWorkflowGraph } from '../../graph/workflow-graph.js';
import { FactoryPaths } from '../../paths/factory-paths.js';
import { ShippedConfig } from '../../testing/shipped-config.js';
import { packageDefaultsDir } from '../init.js';
import { loadFactoryConfig } from '../loader.js';

const defaultsDir = packageDefaultsDir();
const repoFactoryDir = path.join(path.dirname(defaultsDir), '.factory');

function read(dir: string, relative: string): string {
  return fs.readFileSync(path.join(dir, relative), 'utf8');
}

interface RawWorkflow extends Record<string, unknown> {
  vars?: Record<string, unknown>;
  stages: Record<string, unknown>[];
}

/** factory.yaml without the keys each repo is expected to set for itself. */
function sharedWorkflow(dir: string): Record<string, unknown> {
  const parsed = YAML.parse(read(dir, 'factory.yaml')) as RawWorkflow;
  delete parsed.setup;
  delete parsed.maxParallel;
  delete parsed.pruneAfterDays;
  delete parsed.tui;
  delete parsed.limits;
  delete parsed.pathRules;
  delete parsed.riskPolicy;
  delete parsed.vars?.deploy;
  delete parsed.vars?.check;
  delete parsed.vars?.mergeCheck;
  delete parsed.vars?.skipMergeChecks;
  delete parsed.vars?.allowUnsignedCommits;
  delete parsed.vars?.autoMerge;
  const ci = parsed.stages.find(stage => stage.name === 'ci');
  if (ci !== undefined) {
    delete ci.description;
    delete ci.onFail;
    delete ci.maxLoops;
    delete ci.gate;
    delete ci.gateByRisk;
    delete ci.runsAfterConflict;
  }
  const review = parsed.stages.find(stage => stage.name === 'review');
  if (review !== undefined) {
    delete review.runsAfterConflict;
    parsed.stages.splice(parsed.stages.indexOf(review), 1);

    parsed.stages.splice(
      parsed.stages.findIndex(stage => stage.name === 'pr'),
      0,
      review
    );
  }
  const build = parsed.stages.find(stage => stage.name === 'build');
  if (build !== undefined) {
    delete build.limits;
  }
  const intake = parsed.stages.find(stage => stage.name === 'intake');
  if (intake !== undefined) {
    delete intake.escalate;
  }

  return parsed;
}

describe("this repo's .factory against the shipped defaults", () => {
  it('keeps .factory/factory.yaml equal to the shipped workflow apart from setup, maxParallel, pruneAfterDays, tui, limits, pathRules, riskPolicy, vars.deploy, vars.check, vars.mergeCheck, vars.skipMergeChecks, vars.allowUnsignedCommits, vars.autoMerge, the ci gate, gateByRisk and runsAfterConflict, build.limits, and intake.escalate', () => {
    expect(sharedWorkflow(repoFactoryDir)).toEqual(sharedWorkflow(defaultsDir));
  });

  it('turns tui.powerline on for this repo and leaves it off in the shipped config', () => {
    const repoConfig = loadFactoryConfig(new FactoryPaths(path.dirname(defaultsDir)));

    expect(repoConfig.workflow.tui.powerline).toBe(true);
    expect(ShippedConfig.load().workflow.tui.powerline).toBe(false);
  });

  it('auto-merges every task in this repo and gates the shipped ci stage by risk', () => {
    const repoConfig = loadFactoryConfig(new FactoryPaths(path.dirname(defaultsDir)));
    const shipped = ShippedConfig.load().workflow;

    expect(repoConfig.workflow.riskPolicy?.everyTaskAuto).toBe(true);
    expect(shipped.riskPolicy).toBeUndefined();
    expect(shipped.stages.find(stage => stage.name === 'ci')).toMatchObject({ gate: 'human', gateByRisk: true });
  });

  it.each(['planner', 'synthesizer', 'designer', 'structure-reviewer', 'onboarder', 'layout-editor'])(
    'keeps .factory/personas/%s.yaml identical to the shipped one',
    name => {
      expect(read(repoFactoryDir, `personas/${name}.yaml`)).toBe(read(defaultsDir, `personas/${name}.yaml`));
    }
  );

  it('keeps the reviewer contract except for the description that the builder supplies', () => {
    const local = loadFactoryConfig(new FactoryPaths(path.dirname(defaultsDir))).personas.get('reviewer');
    const shipped = ShippedConfig.load().personas.get('reviewer');

    expect(local?.prompt).toContain('VERDICT: FAIL');

    expect(local).toEqual({
      ...shipped,
      prompt: local?.prompt,
      reads: shipped?.reads.filter(file => file !== 'pr-description.md'),
      writes: shipped?.writes.filter(file => file !== 'pr-description.md'),
    });

    expect(local?.prompt).not.toContain('pr-description.md');
  });

  it('keeps the CI inputs and verdict while restricting the repo agent to reporting checks', () => {
    const local = loadFactoryConfig(new FactoryPaths(path.dirname(defaultsDir))).personas.get('ci-shepherd');
    const shipped = ShippedConfig.load().personas.get('ci-shepherd');

    expect(shipped?.permissions).toBe('full');
    expect(local?.prompt).toContain('BLOCKED: GitHub reported no checks');

    expect(local?.prompt).toContain('Never edit, commit, push or merge.');

    expect(local).toEqual({
      ...shipped,
      permissions: 'task-files',
      allowedTools: ['Bash(gh pr view:*)', 'Bash(gh pr checks:*)', 'Bash(gh run view:*)'],
      description: 'Reports failing checks to the builder',
      prompt: local?.prompt,
    });
  });

  it('keeps .factory/personas/builder.yaml equal to the shipped one apart from local checks, lowEffort and PR description capture', () => {
    const repoBuilder = YAML.parse(read(repoFactoryDir, 'personas/builder.yaml')) as Record<string, unknown>;
    const { lowEffort, captureTo, prompt, ...shared } = repoBuilder;

    const { prompt: defaultPrompt, ...defaults } = YAML.parse(read(defaultsDir, 'personas/builder.yaml')) as Record<
      string,
      unknown
    >;

    expect(captureTo).toBe('pr-description.md');
    expect(lowEffort).toEqual({ model: 'sonnet' });

    expect(String(prompt).split('If the feedback includes')[0]).toBe(
      String(defaultPrompt).split('If the feedback includes')[0]
    );

    expect(prompt).toContain('only specs you added or edited in this run');
    expect(prompt).toContain('skip local tests');
    expect(prompt).not.toContain('full check once');
    expect(prompt).toContain('pull request description');
    expect(shared).toEqual(defaults);
  });

  it.each(['intake', 'brief-editor', 'plan-critic'])(
    'keeps .factory/personas/%s.yaml equal to the shipped one apart from its runner and model',
    name => {
      const withoutRunner = (persona: Persona | undefined): Partial<Persona> => ({
        ...persona,
        runner: undefined,
        model: undefined,
      });

      const local = loadFactoryConfig(new FactoryPaths(path.dirname(defaultsDir))).personas.get(name);
      const shipped = ShippedConfig.load().personas.get(name);

      expect(local).toBeDefined();
      expect(withoutRunner(local)).toEqual(withoutRunner(shipped));
    }
  );
});

describe.each([
  { folder: 'defaults', dir: defaultsDir },
  { folder: '.factory', dir: repoFactoryDir },
])('the personas of $folder', ({ dir }) => {
  const personas = fs
    .readdirSync(path.join(dir, 'personas'))
    .filter(file => file.endsWith('.yaml'))
    .map(file => YAML.parse(read(dir, `personas/${file}`)) as Persona);

  it('every persona with full permissions carries the stop rule', () => {
    const agents = personas.filter(persona => persona.permissions === 'full');

    expect(agents.map(persona => persona.name)).toContain('builder');

    const rule = [
      'if `git commit` or `git push` fails for any other reason but the network, stop at that first failure',
      'When a pre-commit hook rejects the commit because of the code itself',
      'Do not retry, wait or work around it',
      '--no-verify',
      'no git config change',
      'try again at most twice',
      `${BLOCKED_PREFIX} git commit failed:`,
    ];

    const incomplete = agents.filter(({ prompt }) => {
      const text = prompt.replace(/\s+/g, ' ');

      return rule.some(phrase => !text.includes(phrase));
    });

    expect(incomplete.map(persona => persona.name)).toEqual([]);
  });

  it('no persona names a signing program, hook manager or credential tool', () => {
    const tools = /\b(gpg|1password|ssh-agent|keychain|husky|credential helper)\b/i;

    expect(personas.filter(persona => tools.test(persona.prompt)).map(persona => persona.name)).toEqual([]);
  });
});

describe("this repo's workflow graph", () => {
  it('prints the repo workflow with one branch per size and its four loop-backs', () => {
    const config = loadFactoryConfig(new FactoryPaths(path.dirname(defaultsDir)));

    const text = formatGraphText(buildWorkflowGraph({ workflow: config.workflow, personas: config.personas }));

    expect(text.split('\n')[0]).toBe('workflow: 12 stages, lanes small | medium | large');

    for (const branch of ['\u251c\u2500\u2500 small', '\u251c\u2500\u2500 medium', '\u2514\u2500\u2500 large']) {
      expect(text.split('\n')).toContain(branch);
    }

    for (const loop of [
      'review \u2500\u2500FAIL\u2500\u2500\u25ba build (max 1)',
      'pr \u2500\u2500FAIL\u2500\u2500\u25ba build (max 1)',
      'ci \u2500\u2500FAIL\u2500\u2500\u25ba build (max 1)',
      'merge \u2500\u2500FAIL\u2500\u2500\u25ba build (max 1)',
    ]) {
      expect(text).toContain(loop);
    }
  });
});

describe('shipped gate question prompts', () => {
  it.each(['designer', 'synthesizer'])('tells the %s to fill option preview', name => {
    const prompt = (ShippedConfig.load().personas.get(name)?.prompt ?? '').replace(/\s+/g, ' ');

    expect(prompt).toContain("set the option's `preview`");
  });
});

describe('shipped builder prompt', () => {
  it('tells the builder how to resolve a rebase conflict', () => {
    const prompt = (ShippedConfig.load().personas.get('builder')?.prompt ?? '').replace(/\s+/g, ' ');

    for (const phrase of [
      'a line starting with "rebase conflict:"',
      'git fetch origin <FAC_BASE_BRANCH>',
      'git rebase origin/<FAC_BASE_BRANCH>',
      'literal FAC_BASE_BRANCH value given to you',
      'git rebase --continue',
      'git reset --soft $(git merge-base HEAD origin/<FAC_BASE_BRANCH>)',
      'the specs of the files you touched, not the full test suite',
      'Do not push',
      'read review.md, structure.md and the feedback first',
      "both this task's change and the change already on the base branch survive",
      'commit the fixes',
      'Change no behaviour beyond what the merge needs',
    ]) {
      expect(prompt).toContain(phrase);
    }
    expect(prompt).not.toContain('$FAC_BASE_BRANCH');
  });
});

describe('shipped reviewer prompt', () => {
  it('tells the reviewer to write a short pr-description.md on every run', () => {
    const reviewer = ShippedConfig.load().personas.get('reviewer');
    const prompt = (reviewer?.prompt ?? '').replace(/\s+/g, ' ');

    for (const phrase of ['pr-description.md', 'four short paragraphs', 'PASS or FAIL', 'Strunk and White']) {
      expect(prompt).toContain(phrase);
    }
    expect(reviewer?.writes).toContain('pr-description.md');
  });
});
