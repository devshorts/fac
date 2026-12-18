import type { TaskView } from '../engine/tasks/view/task-view.js';
import type { TicketRef } from '../tasks/task-state.js';
import type { ChatEntry } from './chat-model.js';

import { findPullRequest, type PullRequestRef } from './pull-request-ref.js';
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
    if (!ARTIFACT_URL.test(url)) {
      return [];
    }
    const label = labelBefore(line, index);

    return [{ label: label.length > 0 ? label : source, url }];
  });
}

/** Text to scan for links, named after where it came from. */
export interface ArtifactSource {
  readonly source: string;
  readonly text: string;
}

/** claude.ai artifact links, first mention wins. */
export function findArtifacts(sources: readonly ArtifactSource[]): Artifact[] {
  return dedupeArtifacts(
    sources.flatMap(({ source, text }) => text.split('\n').flatMap(line => lineArtifacts(line, source)))
  );
}

/** First occurrence of each URL wins; order preserved. */
export function dedupeArtifacts(artifacts: readonly Artifact[]): Artifact[] {
  const seen = new Set<string>();

  return artifacts.filter(artifact => !seen.has(artifact.url) && seen.add(artifact.url));
}

/** A task file's name and lines. */
export interface TaskFileLines {
  readonly name: string;
  readonly lines: readonly string[];
}

/** The canvas link recorded by `fac artifact`; any https:// URL, so it skips the line filters of findArtifacts. */
function recordedArtifacts(artifactUrl: string | undefined): Artifact[] {
  return artifactUrl === undefined ? [] : [{ label: 'design canvas', url: artifactUrl }];
}

function ticketArtifacts(ticket: TicketRef | undefined): Artifact[] {
  return ticket === undefined ? [] : [{ label: `${ticket.source} ${ticket.id}`, url: ticket.url }];
}

/** Where a task's artifacts come from: the recorded canvas link, its ticket, the task files and the chat. */
export interface TaskArtifactSources {
  readonly artifactUrl: TaskView['artifactUrl'];
  readonly ticket: TicketRef | undefined;
  readonly files: readonly TaskFileLines[];
  readonly chat: readonly ChatEntry[];
}

/** The task files, then the agents' text replies. */
export function taskTextSources(files: readonly TaskFileLines[], chat: readonly ChatEntry[]): ArtifactSource[] {
  const fromFiles = files.map(file => ({ source: file.name, text: file.lines.join('\n') }));

  const fromAgents = chat.flatMap(entry =>
    entry.kind === 'agent' && entry.item.kind === 'text'
      ? [{ source: `${entry.persona} reply`, text: entry.item.text }]
      : []
  );

  return [...fromFiles, ...fromAgents];
}

/** The recorded canvas link, the ticket, then artifacts in the task files and the agents' replies; first mention wins. */
export function findTaskArtifacts({ artifactUrl, ticket, files, chat }: TaskArtifactSources): Artifact[] {
  return dedupeArtifacts([
    ...recordedArtifacts(artifactUrl),
    ...ticketArtifacts(ticket),
    ...findArtifacts(taskTextSources(files, chat)),
  ]);
}

/** A task's pull request and its links. */
export interface TaskArtifacts {
  readonly pullRequest: PullRequestRef | undefined;
  /** The PR url first when found, then findTaskArtifacts. */
  readonly links: readonly Artifact[];
}

/** findTaskArtifacts plus the PR, read from the task texts and the run log links (RunLogLinkScanner.read). */
export function findTaskLinks(request: TaskArtifactSources & { runLogLinks: readonly string[] }): TaskArtifacts {
  const texts = taskTextSources(request.files, request.chat).map(source => source.text);
  const pullRequest = findPullRequest([...texts, ...request.runLogLinks]);
  const prLink: Artifact[] = pullRequest === undefined ? [] : [{ label: 'pull request', url: pullRequest.url }];

  return { pullRequest, links: [...prLink, ...findTaskArtifacts(request)] };
}
