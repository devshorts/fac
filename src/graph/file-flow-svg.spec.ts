import { XMLParser } from 'fast-xml-parser';
import { SyntaxValidator } from 'fast-xml-validator';
import { describe, expect, it } from 'vitest';

import { GraphFixtures } from '../testing/graph-fixtures.js';
import { ShippedConfig } from '../testing/shipped-config.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { renderFileFlowSvg } from './file-flow-svg.js';
import { buildFileFlow, type FileFlow } from './file-flow.js';

function shippedFlow(size?: 'small'): FileFlow {
  const config = ShippedConfig.load();

  return buildFileFlow({ workflow: config.workflow, personas: config.personas, size });
}

function count(svg: string, fragment: string): number {
  return svg.split(fragment).length - 1;
}

describe('renderFileFlowSvg', () => {
  it('writes a valid SVG document', () => {
    const svg = renderFileFlowSvg(shippedFlow());

    expect(SyntaxValidator.validate(svg)).toBe(true);
    expect(Object.keys(new XMLParser().parse(svg) as object)).toEqual(['svg']);
  });

  it('draws one box per stage, one per file and one for fac', () => {
    const flow = shippedFlow();

    const svg = renderFileFlowSvg(flow);

    expect(count(svg, '<g class="stage"')).toBe(flow.stages.length + 1);
    expect(count(svg, '<g class="file"')).toBe(flow.files.length);
    expect(svg).toContain('>fac</text>');
  });

  it('draws one arrow per write and per read, marking loop-backs', () => {
    const flow = shippedFlow();
    const writes = flow.files.reduce((sum, entry) => sum + entry.writtenBy.length + (entry.writtenByFac ? 1 : 0), 0);
    const reads = flow.files.reduce((sum, entry) => sum + entry.readBy.length, 0);

    const svg = renderFileFlowSvg(flow);

    expect(count(svg, 'class="write"')).toBe(writes);
    expect(count(svg, 'class="read"')).toBe(reads - 2);
    expect(count(svg, 'class="read loop-back"')).toBe(2);
  });

  it('draws the reads and writes of every persona of a stage', () => {
    const { workflow, personas } = new TastingWorkflow({
      personas: { salt: { reads: ['brief.md'] }, heat: { reads: ['brief.md', 'menu.md'] } },
    }).config();

    const svg = renderFileFlowSvg(buildFileFlow({ workflow, personas }));

    expect(svg).toContain('>menu.md</text>');
    expect(count(svg, 'class="read"')).toBe(['brief.md', 'menu.md'].length);
    expect(count(svg, 'class="write"')).toBe(['brief.md', 'salt.md', 'heat.md', 'sour.md'].length);
  });

  it('describes the findings', () => {
    expect(renderFileFlowSvg(shippedFlow())).toContain(
      '<desc>loop-back: build reads review.md, written later by review; '
    );

    expect(renderFileFlowSvg(buildFileFlow(GraphFixtures.files().clean))).toContain('<desc>No findings.</desc>');
  });

  it('draws only the stages of a size lane', () => {
    const svg = renderFileFlowSvg(shippedFlow('small'));

    expect(SyntaxValidator.validate(svg)).toBe(true);
    expect(svg).not.toContain('>plan-review</text>');
  });
});
