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
