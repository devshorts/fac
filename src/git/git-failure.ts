import { stripVTControlCharacters } from 'node:util';

export type GitFailureCause = 'network' | 'other';

/** Only lines that git, ssh or the git protocol print themselves; a hook's output may name a network error too. */
const OWN_LINE = /^(?:fatal:|error:|ssh:|kex_exchange_identification:|\S+\[\d+: [^\]]*\]:)/i;

/**
 * The whole line ssh prints, without a prefix, when it loses a connection after the version exchange. A server that
 * turns the client away can cause the `closed` form too.
 */
const SSH_CONNECTION_LOST =
  /^Connection (?:(?:reset|closed|timed out) (?:by|to) \S+ port \d+|to \S+ port \d+ timed out)$/i;

const NETWORK_ERRORS = [
  'could not resolve host',
  'unable to look up',
  'temporary failure in name resolution',
  'failed to connect',
  "couldn't connect",
  'connection (?:refused|reset|timed out)',
  'operation timed out',
  'connection timeout',
  'network is unreachable',
  'no route to host',
  'empty reply from server',
  'returned error: 5\\d\\d\\b',
  'HTTP 5\\d\\d\\b',
];

const NETWORK_ERROR = new RegExp(NETWORK_ERRORS.join('|'), 'i');

const ERROR_LINE = /^(?:remote: )?(?:error|fatal|ssh):/i;

/** Progress output overwrites its line with a carriage return, so that ends a line too. */
function outputLines(output: string): string[] {
  return stripVTControlCharacters(output).split(/[\r\n]+/);
}

function filledLines(output: string): string[] {
  return outputLines(output)
    .map(line => line.trim())
    .filter(line => line !== '');
}

function namesNetworkFailure(line: string): boolean {
  return SSH_CONNECTION_LOST.test(line.trim()) || (OWN_LINE.test(line) && NETWORK_ERROR.test(line));
}

/** Decides from a failed command's stderr whether the network failed. Text it does not know is `other`. */
export function classifyGitFailure(stderr: string): GitFailureCause {
  return outputLines(stderr).some(namesNetworkFailure) ? 'network' : 'other';
}

/**
 * The first error line of git, ssh or the remote, else the first line of stderr, else the last line of stdout, where
 * `git commit` says that there is nothing to commit.
 */
export function firstGitErrorLine(output: { stderr: string; stdout: string }): string {
  const errorOutput = filledLines(output.stderr);

  return (
    errorOutput.find(line => ERROR_LINE.test(line)) ??
    errorOutput[0] ??
    filledLines(output.stdout).at(-1) ??
    'no output'
  );
}
