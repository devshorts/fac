import { XMLParser } from 'fast-xml-parser';
import { SyntaxValidator } from 'fast-xml-validator';
import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { GraphFixtures } from '../testing/graph-fixtures.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { renderGraphSvg } from './graph-svg.js';
import { buildWorkflowGraph } from './workflow-graph.js';

const { sized, unsized, largeTask } = GraphFixtures;

function count(svg: string, pattern: RegExp): number {
  return svg.match(new RegExp(pattern.source, 'g'))?.length ?? 0;
}

/** Each `<g class="lane" ...>...</g>` block, in order. Lanes do not nest groups of class lane. */
function laneBlocks(svg: string): string[] {
  return svg.split('<g class="lane"').slice(1);
}

/** Every y coordinate of every loop path. */
function loopYs(svg: string): number[] {
  const paths = [...svg.matchAll(/<path class="loop" d="([^"]+)"/g)].map(match => match[1] ?? '');

  return paths.flatMap(d => [...d.matchAll(/[ML] [\d.]+ ([\d.-]+)/g)].map(match => Number(match[1])));
}

/** The `<g class="stage" ...>` opening tag of a stage in a lane block. */
function stageTag(lane: string, stage: string): string {
  const index = lane.indexOf(`<title>${stage}:`);
  const start = lane.lastIndexOf('<g class="stage"', index);

  return lane.slice(start, lane.indexOf('>', start) + 1);
}

describe('renderGraphSvg', () => {
  it('draws a valid SVG document with one lane per size', async () => {
    const svg = renderGraphSvg(buildWorkflowGraph(sized()));

    await expect(svg).toMatchFileSnapshot('./__snapshots__/graph-svg.sized.svg');
    expect(SyntaxValidator.validate(svg)).toBe(true);
    expect(Object.keys(new XMLParser().parse(svg) as object)).toEqual(['svg']);
    expect(svg).toContain('role="img"');
    expect(svg).toContain('<title>fac workflow: 13 stages, lanes small, medium, large</title>');
    expect(laneBlocks(svg)).toHaveLength(3);
  });

  it('draws a dashed loop with a max label where the source stage runs', () => {
    const svg = renderGraphSvg(buildWorkflowGraph(sized()));

    const lanes = laneBlocks(svg);
    expect(lanes.map(lane => count(lane, /<path class="loop"[^>]*stroke-dasharray="6 4"/))).toEqual([1, 2, 2]);
    expect(lanes.map(lane => count(lane, /<text[^>]*>max 2<\/text>/))).toEqual([1, 1, 1]);
    expect(lanes.map(lane => count(lane, /<text[^>]*>max 1<\/text>/))).toEqual([0, 1, 1]);
    expect(Math.min(...loopYs(svg))).toBeGreaterThanOrEqual(0);
  });

  it('keeps every loop inside its own row', () => {
    const svg = renderGraphSvg(buildWorkflowGraph(sized()));

    const rows = laneBlocks(svg).map(lane => {
      const boxTops = [...lane.matchAll(/<rect class="box" x="[\d.]+" y="([\d.]+)"/g)].map(match => Number(match[1]));

      return { top: Math.min(...boxTops), loops: loopYs(lane) };
    });

    rows.forEach((row, index) => {
      const previousBottom = index === 0 ? 0 : (rows[index - 1]?.top ?? 0);

      for (const y of row.loops) {
        expect(y).toBeGreaterThan(previousBottom);
        expect(y).toBeLessThanOrEqual(row.top);
      }
    });
  });

  it('marks human and if-needed stages in every lane, skipped or not', () => {
    const svg = renderGraphSvg(buildWorkflowGraph(sized()));

    expect(laneBlocks(svg).map(lane => count(lane, /class="gate gate-if-needed"/))).toEqual([3, 3, 3]);
    expect(count(svg, /class="gate gate-human"/)).toBe(0);
    expect(stageTag(laneBlocks(svg)[0] ?? '', 'plan')).toContain('opacity="0.35"');
    expect(stageTag(laneBlocks(svg)[0] ?? '', 'build')).not.toContain('opacity');
  });

  it('draws an unsized workflow as one row without a label column', async () => {
    const svg = renderGraphSvg(buildWorkflowGraph(unsized()));

    await expect(svg).toMatchFileSnapshot('./__snapshots__/graph-svg.unsized.svg');
    expect(SyntaxValidator.validate(svg)).toBe(true);
    expect(laneBlocks(svg)).toHaveLength(1);
    expect(count(svg, /class="lane-label"/)).toBe(0);
    expect(count(svg, /class="gate gate-human"/)).toBe(1);
    expect(count(svg, /<line class="next"/)).toBe(2);
    expect(svg).toContain('<text class="gate-letter"');
  });

  it('overlays a task: bold current box, run counts and dimmed skipped stages', async () => {
    const svg = renderGraphSvg(buildWorkflowGraph({ ...sized(), task: largeTask() }));

    await expect(svg).toMatchFileSnapshot('./__snapshots__/graph-svg.task.svg');
    expect(SyntaxValidator.validate(svg)).toBe(true);
    const lane = laneBlocks(svg)[0] ?? '';
    expect(lane).toMatch(/<title>review:[^<]*<\/title><rect class="box"[^>]*stroke-width="3"/);
    expect(count(lane, /stroke-width="3"/)).toBe(1);
    expect(count(lane, /<text class="runs"[^>]*>x2<\/text>/)).toBe(3);
    expect(count(lane, /<text class="runs"[^>]*>x1<\/text>/)).toBe(4);
    expect(stageTag(lane, 'synthesize')).toContain('opacity="0.35"');
  });

  it('draws a line per persona in a box tall enough for the longest list', () => {
    const config = new TastingWorkflow({ entries: { salt: { sizes: ['medium', 'large'] } } }).config();

    const svg = renderGraphSvg(buildWorkflowGraph(config));

    expect(SyntaxValidator.validate(svg)).toBe(true);
    const lane = laneBlocks(svg)[0] ?? '';
    const taste = lane.slice(lane.indexOf('<title>taste:'), lane.indexOf('<title>plate:'));
    const lines = [...taste.matchAll(/<text class="runner"[^>]* y="(\d+)"[^>]*>([^<]*)<\/text>/g)];
    expect(lines.map(line => line[2])).toEqual(['salt (claude) [medium, large]', 'heat (claude)', 'sour (claude)']);

    const boxes = [...svg.matchAll(/<rect class="box"[^>]* y="(\d+)"[^>]* height="(\d+)"/g)];
    expect(new Set(boxes.map(box => Number(box[2])))).toEqual(new Set([52 + 2 * 16]));
    expect(Number(lines.at(-1)?.[1])).toBeLessThan(Number(boxes[0]?.[1]) + Number(boxes[0]?.[2]));
  });

  it('escapes text', () => {
    const { personas } = unsized();

    const workflow = EngineFixtures.workflow({
      stages: [{ name: 'plan', description: 'Plan <&> "it"', persona: 'planner' }],
    });

    const svg = renderGraphSvg(
      buildWorkflowGraph({
        workflow,
        personas: new Map([...personas].map(([name, persona]) => [name, { ...persona, model: 'a<b&c' }])),
      })
    );

    expect(SyntaxValidator.validate(svg)).toBe(true);
    expect(svg).toContain('planner (agy a&lt;b&amp;c)');
  });
});
