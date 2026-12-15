import { lexer, type Token, type Tokens, walkTokens } from 'marked';
import path from 'node:path';

import type { TaskStore } from './task-store.js';

import { FactoryError } from '../engine/errors.js';
import { readTaskArtifact, TASK_ARTIFACT_FILE } from './task-artifact.js';
import { TASK_BRIEF_FILE } from './task-brief.js';

export const PR_DESCRIPTION_FILE = 'pr-description.md';
const MARKDOWN_EXTENSION = '.md';
const LINKED_FILE_EXTENSIONS: ReadonlySet<string> = new Set([MARKDOWN_EXTENSION, '.json']);

/** Quotes, markdown link parens and angle brackets end a URL, so JSON strings and links never leak into it. */
const CLAUDE_URL = /https:\/\/claude\.ai\/[^\s"'`<>()[\]{}]+/g;
const TRAILING_PUNCTUATION = /[.,;:]+$/;

export interface PrBodySources {
  prose: string;
  artifactUrls: string[];
}

export type TaskFolderReader = Pick<TaskStore, 'listTaskFiles' | 'readTaskFile'>;

export interface PrBodyTask {
  taskId: string;
  /** Repo-relative task folder, named in the error when no prose source exists. */
  taskFolder: string;
}

/**
 * prose: pr-description.md, else the lead paragraph of brief.md. artifactUrls: the artifact.json url first, then
 * claude.ai artifact links in the top-level .md and .json files sorted by name, each once.
 */
export function readPrBodySources(store: TaskFolderReader, task: PrBodyTask): PrBodySources {
  return { prose: readProse(store, task), artifactUrls: readArtifactUrls(store, task.taskId) };
}

function readProse(store: TaskFolderReader, task: PrBodyTask): string {
  const description = store.readTaskFile(task.taskId, PR_DESCRIPTION_FILE);
  if (description !== undefined) {
    return description;
  }

  const brief = store.readTaskFile(task.taskId, TASK_BRIEF_FILE);
  if (brief !== undefined) {
    return briefLead(brief);
  }

  throw new FactoryError(
    `${task.taskId} has neither ${PR_DESCRIPTION_FILE} nor ${TASK_BRIEF_FILE} in ${task.taskFolder}.`
  );
}

function readArtifactUrls(store: TaskFolderReader, taskId: string): string[] {
  const recorded = readTaskArtifact(store.readTaskFile(taskId, TASK_ARTIFACT_FILE))?.url;

  const linked = linkedFiles(store, taskId).flatMap(name => fileArtifactUrls(name, store.readTaskFile(taskId, name)));

  return [...new Set([...(recorded === undefined ? [] : [recorded]), ...linked])];
}

function linkedFiles(store: TaskFolderReader, taskId: string): string[] {
  return store.listTaskFiles(taskId).filter(name => LINKED_FILE_EXTENSIONS.has(path.extname(name)));
}

/** Markdown yields only its links, so example URLs in code spans and code blocks stay out. */
function fileArtifactUrls(name: string, text: string | undefined): string[] {
  if (text === undefined) {
    return [];
  }

  return path.extname(name) === MARKDOWN_EXTENSION ? markdownArtifactUrls(text) : claudeArtifactUrls(text);
}

function markdownArtifactUrls(markdown: string): string[] {
  const hrefs: string[] = [];

  walkTokens(lexer(markdown), token => {
    if (token.type === 'link') {
      hrefs.push((token as Tokens.Link).href);
    }
  });

  return claudeArtifactUrls(hrefs.join('\n'));
}

/** The first paragraph under a "## Problem" heading, up to the next heading of depth <= 2; else the file's first
 * paragraph; '' when there is none. */
export function briefLead(markdown: string): string {
  const tokens = lexer(markdown);

  return paragraphText(problemSection(tokens).find(isParagraph) ?? tokens.find(isParagraph));
}

function problemSection(tokens: readonly Token[]): Token[] {
  const start = tokens.findIndex(
    token =>
      token.type === 'heading' && (token as Tokens.Heading).depth === 2 && token.text?.toLowerCase() === 'problem'
  );

  if (start === -1) {
    return [];
  }

  const rest = tokens.slice(start + 1);
  const end = rest.findIndex(token => token.type === 'heading' && (token as Tokens.Heading).depth <= 2);

  return end === -1 ? rest : rest.slice(0, end);
}

function isParagraph(token: Token): boolean {
  return token.type === 'paragraph';
}

function paragraphText(token: Token | undefined): string {
  return token === undefined ? '' : token.raw.trim();
}

/** https://claude.ai/ URLs whose path contains "artifact", in first-seen order, each once. */
export function claudeArtifactUrls(text: string): string[] {
  const urls = [...text.matchAll(CLAUDE_URL)].map(match => match[0].replace(TRAILING_PUNCTUATION, ''));

  return [...new Set(urls.filter(url => new URL(url).pathname.includes('artifact')))];
}
