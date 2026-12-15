import { findingLabel } from './file-flow-labels.js';
import type { FileEntry, FileFinding, FileFlow, StageFiles } from './file-flow.js';
import { runnerLabel } from './graph-labels.js';
import type { GraphTextLine, LineTone } from './graph-text.js';

const BRANCH = '\u251c\u2500\u2500 ';
const LAST_BRANCH = '\u2514\u2500\u2500 ';
const RAIL = '\u2502   ';
const BLANK = '    ';
const FAC_WRITER = 'fac';

interface TreeNode {
  text: string;
  tone: LineTone;
  children: TreeNode[];
}

function leaf(text: string, tone: LineTone = 'normal'): TreeNode {
  return { text, tone, children: [] };
}

function branch(text: string, children: TreeNode[]): TreeNode[] {
  return children.length === 0 ? [] : [{ text, tone: 'normal', children }];
}

function readLine(file: string, finding: FileFinding | undefined): TreeNode {
  return finding === undefined ? leaf(file) : leaf(`${file}   <- ${findingLabel(finding)}`, 'highlight');
}

function stageNode(stage: StageFiles, findings: readonly FileFinding[]): TreeNode {
  const findingFor = (file: string) =>
    findings.find((finding) => finding.kind !== 'unread' && finding.reader === stage.stage && finding.file === file);
  return {
    text: `${stage.stage}  ${runnerLabel(stage.runner)}`,
    tone: 'normal',
    children: [
      ...branch('reads', stage.reads.map((file) => readLine(file, findingFor(file)))),
      ...branch('writes', stage.writes.map((file) => leaf(file))),
    ],
  };
}

function fileNode(entry: FileEntry, findings: readonly FileFinding[]): TreeNode {
  const writers = entry.writtenByFac ? [FAC_WRITER, ...entry.writtenBy] : entry.writtenBy;
  const unread = findings.find((finding) => finding.kind === 'unread' && finding.file === entry.file);
  const children = [
    ...(writers.length === 0 ? [] : [leaf(`written by: ${writers.join(', ')}`)]),
    ...(entry.readBy.length === 0 ? [] : [leaf(`read by: ${entry.readBy.join(', ')}`)]),
    ...(unread === undefined ? [] : [leaf(findingLabel(unread), 'highlight')]),
  ];
  return { text: entry.file, tone: 'normal', children };
}

function treeLines(nodes: readonly TreeNode[], indent: string): GraphTextLine[] {
  return nodes.flatMap((node, index) => {
    const last = index === nodes.length - 1;
    const line = { text: `${indent}${last ? LAST_BRANCH : BRANCH}${node.text}`, tone: node.tone };
    return [line, ...treeLines(node.children, `${indent}${last ? BLANK : RAIL}`)];
  });
}

/** "By stage" then "By file", as box-drawing trees, one tone-tagged line each; finding lines are highlight. */
export function fileFlowTextLines(flow: FileFlow): GraphTextLine[] {
  const stages = flow.stages.map((stage) => stageNode(stage, flow.findings));
  const files = flow.files.map((entry) => fileNode(entry, flow.findings));
  return [
    { text: 'By stage', tone: 'normal' },
    ...treeLines(stages, ''),
    { text: '', tone: 'normal' },
    { text: 'By file', tone: 'normal' },
    ...treeLines(files, ''),
  ];
}

export function formatFileFlowText(flow: FileFlow): string {
  return fileFlowTextLines(flow)
    .map((line) => line.text)
    .join('\n');
}
