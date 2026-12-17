import { describe, expect, it } from 'vitest';

import { GraphFixtures } from '../testing/graph-fixtures.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { formatGraphText, graphTextLines } from './graph-text.js';
import { buildWorkflowGraph } from './workflow-graph.js';

const { sized, unsized, largeTask, unsizedTask } = GraphFixtures;

function lineOf(text: string, fragment: string): string {
  return text.split('\n').find(line => line.includes(fragment)) ?? '';
}

describe('formatGraphText', () => {
  it('draws one branch per size', async () => {
    const text = formatGraphText(buildWorkflowGraph(sized()));

    await expect(text).toMatchFileSnapshot('./__snapshots__/graph-text.sized.txt');
    expect(text.split('\n')[0]).toBe('workflow: 13 stages, lanes small | medium | large');
    expect(text).toContain('\n\u251c\u2500\u2500 small\n');
    expect(text).toContain('\n\u251c\u2500\u2500 medium\n');
    expect(text).toContain('\n\u2514\u2500\u2500 large\n');

    expect(lineOf(text, '\u251c\u2500\u2500 plan ')).toMatch(
      /planner \(claude\)\s+gate if-needed\s+skipped: size small is not in \[medium, large\]$/
    );

    expect(text).toMatch(/synthesize\s+synthesizer \(claude\)\s+gate if-needed\s+if plan-review FINDINGS/);
    expect(text).toContain('\u2514\u2500\u2500 review \u2500\u2500FAIL\u2500\u2500\u25ba build (max 2)');
    expect(text).toContain('\u2514\u2500\u2500 structure \u2500\u2500FAIL\u2500\u2500\u25ba build (max 1)');
  });

  it('prints loop lines only where the source stage runs', () => {
    const small = formatGraphText(buildWorkflowGraph({ ...sized(), size: 'small' }));

    expect(small).not.toContain('structure \u2500\u2500FAIL\u2500\u2500\u25ba');
    expect(small).toContain('review \u2500\u2500FAIL\u2500\u2500\u25ba build (max 2)');
    expect(small.split('\n').slice(0, 2)).toEqual(['workflow: 13 stages, lanes small', '\u2514\u2500\u2500 small']);
  });

  it('prints the skipWhen and skipUnless conditions of a stage', () => {
    const text = formatGraphText(buildWorkflowGraph({ ...GraphFixtures.sizeSetIntake(), size: 'large' }));

    expect(lineOf(text, '\u2500\u2500 intake')).toMatch(/gate auto\s+unless sizeSet$/);
    expect(lineOf(text, '\u2500\u2500 plan')).toMatch(/gate auto\s+unless sizeSet {2}if intake UNCLEAR$/);
  });

  it('draws an unsized workflow as a single path', async () => {
    const text = formatGraphText(buildWorkflowGraph(unsized()));

    await expect(text).toMatchFileSnapshot('./__snapshots__/graph-text.unsized.txt');
    expect(text.split('\n')[0]).toBe('workflow: 3 stages');
    expect(text).toMatch(/^\u251c\u2500\u2500 plan\s+planner \(agy gemini-pro\)\s+gate human$/m);
    expect(text).toContain('\u2502   \u2514\u2500\u2500 build \u2500\u2500FAIL\u2500\u2500\u25ba plan (max 3)');
    expect(text).toMatch(/^\u2514\u2500\u2500 cleanup\s+cleanup\s+gate auto$/m);
  });

  it('overlays a sized task on its own lane', async () => {
    const text = formatGraphText(buildWorkflowGraph({ ...sized(), task: largeTask() }));

    await expect(text).toMatchFileSnapshot('./__snapshots__/graph-text.task.txt');
    expect(text.split('\n')[0]).toBe('T-001 (large, review, running)');
    expect(text).not.toContain('\u2500\u2500 small');
    expect(text).toContain('review x2 <- current');
    expect(text).toMatch(/build x2\s/);
    expect(lineOf(text, '\u2500\u2500 synthesize')).toMatch(/if plan-review FINDINGS\s+skipped$/);
  });

  it('overlays an unsized task without a size in the header', async () => {
    const text = formatGraphText(buildWorkflowGraph({ ...unsized(), task: unsizedTask() }));

    await expect(text).toMatchFileSnapshot('./__snapshots__/graph-text.unsized-task.txt');
    expect(text.split('\n')[0]).toBe('T-001 (build, awaiting_gate)');
    expect(text).toContain('build x2 <- current');
    expect(text).toContain('plan x2');
  });
});

describe('formatGraphText with several personas in a stage', () => {
  it('names every persona with its runner and sizes, and the loop', () => {
    const tasting = new TastingWorkflow({
      entries: { salt: { sizes: ['medium', 'large'] } },
      personas: { sour: { model: 'opus' } },
    });

    const text = formatGraphText(buildWorkflowGraph(tasting.config()));

    expect(lineOf(text, '\u251c\u2500\u2500 taste')).toMatch(
      /^\u251c\u2500\u2500 taste {2}salt \(claude\) \[medium, large\] \+ heat \(claude\) \+ sour \(claude opus\)\s+gate auto$/
    );

    expect(text).toContain('\u2502   \u2514\u2500\u2500 taste \u2500\u2500FAIL\u2500\u2500\u25ba cook (max 1)');
  });
});

describe('graphTextLines', () => {
  it('dims skipped stages and highlights the current stage', () => {
    const lines = graphTextLines(buildWorkflowGraph({ ...sized(), task: largeTask() }));

    const toneOf = (fragment: string) => lines.find(line => line.text.includes(fragment))?.tone;
    expect(toneOf('\u2500\u2500 synthesize')).toBe('dim');
    expect(toneOf('\u2500\u2500 review')).toBe('highlight');
    expect(toneOf('\u2500\u2500 build')).toBe('normal');
  });

  it('dims lane-skipped stages', () => {
    const lines = graphTextLines(buildWorkflowGraph({ ...sized(), size: 'small' }));

    expect(lines.find(line => line.text.includes('\u2500\u2500 plan '))?.tone).toBe('dim');
    expect(lines.find(line => line.text.includes('\u2500\u2500 intake'))?.tone).toBe('normal');
  });
});
