import fs from 'node:fs';
import path from 'node:path';

import { type Token, type Tokens, lexer, walkTokens } from 'marked';

import { FactoryError } from '../engine/errors.js';
import { TASK_ARTIFACT_FILE, readTaskArtifact } from '../tasks/task-artifact.js';

export const PR_DESCRIPTION_FILE = 'pr-description.md';
const BRIEF_FILE = 'brief.md';
const MARKDOWN_EXTENSION = '.md';
const LINKED_FILE_EXTENSIONS: ReadonlySet<string> = new Set([MARKDOWN_EXTENSION, '.json']);

/** Quotes, markdown link parens and angle brackets end a URL, so JSON strings and links never leak into it. */
const CLAUDE_URL = /https:\/\/claude\.ai\/[^\s"'`<>()[\]{}]+/g;
const TRAILING_PUNCTUATION = /[.,;:]+$/;

export interface PrBodySources {
  prose: string;
  artifactUrls: string[];
}

export interface PrBodyTask {
  /** Absolute task folder. */
  taskDir: string;
  taskId: string;
  /** Repo-relative task folder, named in the error when no prose source exists. */
  taskFolder: string;
}

/**
 * prose: pr-description.md, else the lead paragraph of brief.md. artifactUrls: the artifact.json url first, then
 * claude.ai artifact links in the top-level .md and .json files sorted by name, each once.
 */
export function readPrBodySources(task: PrBodyTask): PrBodySources {
  return { prose: readProse(task), artifactUrls: readArtifactUrls(task.taskDir) };
}

function readProse(task: PrBodyTask): string {
  const description = readOptional(path.join(task.taskDir, PR_DESCRIPTION_FILE));
  if (description !== undefined) return description;

  const brief = readOptional(path.join(task.taskDir, BRIEF_FILE));
  if (brief !== undefined) return briefLead(brief);

  throw new FactoryError(
    `${task.taskId} has neither ${PR_DESCRIPTION_FILE} nor ${BRIEF_FILE} in ${task.taskFolder}.`,
  );
}

function readArtifactUrls(taskDir: string): string[] {
  const recorded = readTaskArtifact(readOptional(path.join(taskDir, TASK_ARTIFACT_FILE)))?.url;
  const linked = linkedFiles(taskDir).flatMap((file) => fileArtifactUrls(file));
  return [...new Set([...(recorded === undefined ? [] : [recorded]), ...linked])];
}

/** Markdown yields only its links, so example URLs in code spans and code blocks stay out. */
function fileArtifactUrls(file: string): string[] {
  const text = fs.readFileSync(file, 'utf8');
  return path.extname(file) === MARKDOWN_EXTENSION ? markdownArtifactUrls(text) : claudeArtifactUrls(text);
}

function markdownArtifactUrls(markdown: string): string[] {
  const hrefs: string[] = [];
  walkTokens(lexer(markdown), (token) => {
    if (token.type === 'link') hrefs.push((token as Tokens.Link).href);
  });
  return claudeArtifactUrls(hrefs.join('\n'));
}

function linkedFiles(taskDir: string): string[] {
  return fs
    .readdirSync(taskDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && LINKED_FILE_EXTENSIONS.has(path.extname(entry.name)))
    .map((entry) => entry.name)
    .sort()
    .map((name) => path.join(taskDir, name));
}

function readOptional(file: string): string | undefined {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** The first paragraph under a "## Problem" heading, up to the next heading of depth <= 2; else the file's first
 * paragraph; '' when there is none. */
export function briefLead(markdown: string): string {
  const tokens = lexer(markdown);
  return paragraphText(problemSection(tokens).find(isParagraph) ?? tokens.find(isParagraph));
}

function problemSection(tokens: readonly Token[]): Token[] {
  const start = tokens.findIndex(
    (token) => token.type === 'heading' && (token as Tokens.Heading).depth === 2 && token.text?.toLowerCase() === 'problem',
  );
  if (start === -1) return [];

  const rest = tokens.slice(start + 1);
  const end = rest.findIndex((token) => token.type === 'heading' && (token as Tokens.Heading).depth <= 2);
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
  const urls = [...text.matchAll(CLAUDE_URL)].map((match) => match[0].replace(TRAILING_PUNCTUATION, ''));
  return [...new Set(urls.filter((url) => new URL(url).pathname.includes('artifact')))];
}
