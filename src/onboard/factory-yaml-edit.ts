import { type Document, isMap, isScalar, type Pair, parseDocument, YAMLMap, YAMLSeq } from 'yaml';

import type { OnboardingProposal } from './onboarding-files.js';

import { firstIssue } from '../config/parsing/zod-issues.js';
import { WorkflowSchema } from '../config/schema.js';
import { FactoryError } from '../engine/errors.js';

/** factory.yaml has syntax errors or its root is not a map; the person must fix the file. */
export class FactoryYamlParseError extends FactoryError {
  constructor(detail: string) {
    super(`factory.yaml does not parse: ${detail}`);
  }
}

/** The edited factory.yaml would not pass WorkflowSchema. */
export class FactoryYamlInvalidError extends FactoryError {
  constructor(detail: string) {
    super(`the new factory.yaml is invalid: ${detail}`);
  }
}

/**
 * Pure. Applies the proposal to factory.yaml text through the yaml Document API so comments survive.
 * baseBranch is set in place or inserted first; setup is updated, deleted on null, or inserted after branchPrefix,
 * else after baseBranch; vars is created before stages when absent; vars.deploy changes only for deploy.kind
 * 'command'. The deploy stage (remove-stage) and the design stage (designStage 'remove') are removed when present.
 * Throws FactoryYamlParseError or FactoryYamlInvalidError.
 */
export function applyProposalToFactoryYaml(yamlText: string, proposal: OnboardingProposal): string {
  const doc = parseDocument(yamlText);
  const root = rootMap(doc);

  setBaseBranch(doc, root, proposal.baseBranch);
  setSetup(doc, root, proposal.setup);
  setVars(doc, root, proposal);
  if (proposal.deploy.kind === 'remove-stage') {
    removeStage(root, 'deploy');
  }
  if (proposal.designStage === 'remove') {
    removeStage(root, 'design');
  }

  validate(doc);

  return doc.toString({ lineWidth: 0 });
}

function rootMap(doc: Document): YAMLMap {
  const error = doc.errors[0];
  if (error !== undefined) {
    throw new FactoryYamlParseError(error.message.split('\n')[0] ?? error.message);
  }
  if (!isMap(doc.contents)) {
    throw new FactoryYamlParseError('the top level is not a map of keys');
  }

  return doc.contents;
}

function setBaseBranch(doc: Document, root: YAMLMap, baseBranch: string): void {
  if (root.has('baseBranch')) {
    root.set('baseBranch', baseBranch);

    return;
  }
  root.items.unshift(doc.createPair('baseBranch', baseBranch));
}

function setSetup(doc: Document, root: YAMLMap, setup: string | null): void {
  if (setup === null) {
    root.delete('setup');

    return;
  }
  if (root.has('setup')) {
    root.set('setup', setup);

    return;
  }
  const after = keyIndex(root, 'branchPrefix') ?? keyIndex(root, 'baseBranch');
  const at = after === undefined ? firstIndexOf(root, ['vars', 'stages']) : after + 1;
  root.items.splice(at, 0, doc.createPair('setup', setup));
}

function setVars(doc: Document, root: YAMLMap, proposal: OnboardingProposal): void {
  const vars = varsMap(doc, root);
  vars.set('check', proposal.check);
  if (proposal.deploy.kind === 'command') {
    vars.set('deploy', proposal.deploy.run);
  }
}

/** The vars map; created before stages when absent or not a map (e.g. `vars:` with no value). */
function varsMap(doc: Document, root: YAMLMap): YAMLMap {
  const existing = root.get('vars');
  if (isMap(existing)) {
    return existing;
  }

  const vars = new YAMLMap();
  const pair = doc.createPair('vars', vars);
  const index = keyIndex(root, 'vars');
  if (index === undefined) {
    root.items.splice(firstIndexOf(root, ['stages']), 0, pair);
  } else {
    root.items[index] = pair;
  }

  return vars;
}

/** Removes the named stage; a comment above it moves to the stage that follows, or to the end of the list. */
function removeStage(root: YAMLMap, name: string): void {
  const stages = root.get('stages');
  if (!(stages instanceof YAMLSeq)) {
    return;
  }
  const index = stages.items.findIndex(item => isMap(item) && item.get('name') === name);
  if (index < 0) {
    return;
  }

  const removed: unknown = stages.items[index];
  stages.items.splice(index, 1);
  const comment = isMap(removed) ? removed.commentBefore : undefined;
  if (comment === undefined || comment === null) {
    return;
  }
  const next: unknown = stages.items[index];
  if (isMap(next)) {
    next.commentBefore = joinComments(comment, next.commentBefore);
  } else {
    stages.comment = joinComments(stages.comment, comment);
  }
}

function joinComments(first: string | null | undefined, second: string | null | undefined): string {
  return [first, second].filter((part): part is string => typeof part === 'string' && part !== '').join('\n');
}

function validate(doc: Document): void {
  const result = WorkflowSchema.safeParse(doc.toJS());
  if (!result.success) {
    throw new FactoryYamlInvalidError(firstIssue(result.error));
  }
}

function keyIndex(root: YAMLMap, key: string): number | undefined {
  const index = root.items.findIndex((pair: Pair) => isScalar(pair.key) && pair.key.value === key);

  return index < 0 ? undefined : index;
}

/** Index of the first of keys present in root; the end of the map when none is. */
function firstIndexOf(root: YAMLMap, keys: readonly string[]): number {
  const found = keys.map(key => keyIndex(root, key)).filter(index => index !== undefined);

  return found.length === 0 ? root.items.length : Math.min(...found);
}
