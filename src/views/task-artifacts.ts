import type { ChatEntry } from './chat-model.js';
import { scanUrls } from './url-scan.js';

export interface Artifact {
  readonly label: string;
  readonly url: string;
}

const ARTIFACT_URL = /^https:\/\/claude\.ai\/(code\/)?artifact\//;

function labelBefore(line: string, index: number): string {
  return line
    .slice(0, index)
    .replace(/^[\s#>*-]+/, '')
    .replace(/[\s:*-]+$/, '');
}

function lineArtifacts(line: string, source: string): Artifact[] {
  return scanUrls(line).flatMap(({ url, index }): Artifact[] => {
    if (!ARTIFACT_URL.test(url)) return [];
    const label = labelBefore(line, index);
    return [{ label: label.length > 0 ? label : source, url }];
  });
}

/** claude.ai artifact links, first mention wins. */
export function findArtifacts(sources: readonly { source: string; text: string }[]): Artifact[] {
  return dedupeArtifacts(sources.flatMap(({ source, text }) => text.split('\n').flatMap((line) => lineArtifacts(line, source))));
}

/** First occurrence of each URL wins; order preserved. */
export function dedupeArtifacts(artifacts: readonly Artifact[]): Artifact[] {
  const seen = new Set<string>();
  return artifacts.filter((artifact) => !seen.has(artifact.url) && seen.add(artifact.url));
}

/** A task file's name and lines. */
export interface TaskFileLines {
  readonly name: string;
  readonly lines: readonly string[];
}

/** Artifacts in the task files, then in the agents' replies. */
export function findTaskArtifacts(files: readonly TaskFileLines[], chat: readonly ChatEntry[]): Artifact[] {
  const fromFiles = files.map((file) => ({ source: file.name, text: file.lines.join('\n') }));
  const fromAgents = chat.flatMap((entry) =>
    entry.kind === 'agent' && entry.item.kind === 'text' ? [{ source: `${entry.persona} reply`, text: entry.item.text }] : [],
  );
  return findArtifacts([...fromFiles, ...fromAgents]);
}
