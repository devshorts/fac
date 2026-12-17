import http from 'node:http';
import net from 'node:net';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';

import type { GitCommandResult } from './teed-git-command.js';

import { processEnvironment } from '../env/process.environment.js';
import { BrokenGitSetup } from '../testing/broken-git-setup.js';
import { closedLocalPort, listenOnLocalPort } from '../testing/local-port.js';
import { classifyGitFailure, firstGitErrorLine } from './git-failure.js';
import { runTeedGit } from './teed-git-command.js';

const SSH_WITHOUT_USER_CONFIG = 'ssh -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=no';

function git(setup: BrokenGitSetup, ...args: string[]): Promise<GitCommandResult> {
  const env = {
    ...processEnvironment(),
    LANGUAGE: 'en',
    GIT_SSH_COMMAND: SSH_WITHOUT_USER_CONFIG,
    GIT_TERMINAL_PROMPT: '0',
    no_proxy: '*',
  };

  return runTeedGit(args, {
    cwd: setup.repo.root,
    env,
    stdout: new PassThrough().resume(),
    stderr: new PassThrough().resume(),
  });
}

function push(remote: string, setup = BrokenGitSetup.create()): Promise<GitCommandResult> {
  return git(setup, 'push', remote, 'HEAD:refs/heads/task');
}

function commitEmpty(setup: BrokenGitSetup): Promise<GitCommandResult> {
  return git(setup, 'commit', '--allow-empty', '-m', 'work');
}

/** Drops each connection once ssh has read the banner, which it shows by sending more than its own version line. */
function sshServerThatDrops(drop: (socket: net.Socket) => void): net.Server {
  const longestVersionLine = 255;

  return net.createServer(socket => {
    socket.on('error', () => undefined);

    socket.on('data', () => {
      if (socket.bytesRead > longestVersionLine) {
        drop(socket);
      }
    });

    socket.write('SSH-2.0-OpenSSH_9.9\r\n');
  });
}

/** What fac makes of a failed git command. */
function reading(result: GitCommandResult): { failed: boolean; cause: string; line: string } {
  return {
    failed: result.exitCode !== 0,
    cause: classifyGitFailure(result.stderr),
    line: firstGitErrorLine(result),
  };
}

function failure(cause: 'network' | 'other', line: RegExp): Record<string, unknown> {
  return { failed: true, cause, line: expect.stringMatching(line) };
}

describe('classes real git failures that a person must fix as other', () => {
  it('a rejecting pre-commit hook', async () => {
    const setup = BrokenGitSetup.create();
    setup.rejectHook('pre-commit', 'lint found 2 problems');

    expect(reading(await commitEmpty(setup))).toEqual(failure('other', /^lint found 2 problems$/));
  });

  it('a hook whose own output mentions a refused connection', async () => {
    const setup = BrokenGitSetup.create();
    setup.rejectHook('pre-commit', 'test failed: Connection refused');

    expect(reading(await commitEmpty(setup))).toEqual(failure('other', /^test failed: Connection refused$/));
  });

  it('a failing signing program', async () => {
    const setup = BrokenGitSetup.create();
    setup.failSigning();

    expect(reading(await commitEmpty(setup))).toEqual(failure('other', /^error: gpg failed to sign the data/));
  });

  it('nothing to commit', async () => {
    expect(reading(await git(BrokenGitSetup.create(), 'commit', '-m', 'work'))).toEqual(
      failure('other', /^nothing to commit/)
    );
  });

  it('a rejecting pre-push hook', async () => {
    const setup = BrokenGitSetup.create();
    setup.repo.addBareOrigin();
    setup.rejectHook('pre-push', 'test failed: Connection refused');

    expect(reading(await push('origin', setup))).toEqual(failure('other', /^error: failed to push some refs/));
  });

  it('a remote path that does not exist', async () => {
    expect(reading(await push('/no/such/remote.git'))).toEqual(failure('other', /^fatal: '\/no\/such\/remote\.git'/));
  });

  it('a push that is not a fast-forward', async () => {
    const setup = BrokenGitSetup.create();
    setup.repo.addBareOrigin();
    setup.repo.advanceOriginMain({ files: { 'b.txt': 'b\n' }, message: 'other task' });

    expect(reading(await git(setup, 'push', 'origin', 'main'))).toEqual(
      failure('other', /^error: failed to push some refs/)
    );
  });
});

describe('classes real git failures of the network as network', () => {
  it.each(['http', 'git', 'ssh'])('a name that does not resolve over %s', async scheme => {
    const result = await push(`${scheme}://fac-test.invalid/x`);

    expect(reading(result)).toEqual(failure('network', /^(fatal|ssh):.*fac-test\.invalid/));
  });

  it.each(['http', 'git', 'ssh'])('a closed port over %s', async scheme => {
    const result = await push(`${scheme}://127.0.0.1:${await closedLocalPort()}/x`);

    expect(reading(result)).toEqual(failure('network', /^(fatal|ssh):.*127\.0\.0\.1/));
  });

  it('a 503 answer', async () => {
    const port = await listenOnLocalPort(
      http.createServer((_request, response) => {
        response.writeHead(503).end();
      })
    );

    expect(reading(await push(`http://127.0.0.1:${port}/x`))).toEqual(failure('network', /^fatal:.*error: 503/));
  });

  it.each(['http', 'ssh'])('a connection the remote resets over %s', async scheme => {
    const port = await listenOnLocalPort(
      net.createServer(socket => {
        socket.on('error', () => undefined);
        socket.once('data', () => socket.resetAndDestroy());
      })
    );

    expect(reading(await push(`${scheme}://127.0.0.1:${port}/x`))).toEqual(failure('network', /\S/));
  });

  it.each([
    { end: 'resets', drop: (socket: net.Socket) => socket.resetAndDestroy(), line: 'Connection reset by' },
    { end: 'closes', drop: (socket: net.Socket) => socket.end(), line: 'Connection closed by' },
  ])('an ssh connection the remote $end after the version exchange', async ({ drop, line }) => {
    const port = await listenOnLocalPort(sshServerThatDrops(drop));

    const result = await push(`ssh://127.0.0.1:${port}/x`);

    expect(result.stderr).toContain(`${line} 127.0.0.1 port ${port}`);
    expect(reading(result)).toEqual(failure('network', /^fatal: Could not read from remote repository\.$/));
  });
});

describe('classifyGitFailure', () => {
  it.each([
    "fatal: unable to access 'https://h/': Failed to connect to h port 443 after 2 ms: Couldn't connect to server",
    "fatal: unable to access 'https://h/': Operation timed out after 300 ms",
    "fatal: unable to access 'https://h/': SSL connection timeout",
    "fatal: unable to access 'https://h/': Empty reply from server",
    'ssh: connect to host h port 22: Connection timed out',
    'ssh: connect to host h port 22: No route to host',
    'ssh: connect to host h port 22: Network is unreachable',
    'ssh: Could not resolve hostname h: Temporary failure in name resolution',
    'h[0: 10.0.0.1]: errno=Connection refused',
    'error: RPC failed; HTTP 502 curl 22',
    'kex_exchange_identification: read: Connection reset by peer\r',
    'Connection reset by 127.0.0.1 port 22\r\nfatal: Could not read from remote repository.',
    'Connection closed by 10.0.0.1 port 22\r',
    'Connection reset by ::1 port 22',
    'Connection timed out by 10.0.0.1 port 22',
    'Connection timed out to 10.0.0.1 port 22',
    // The form OpenSSH 9.9 prints when ConnectTimeout ends during the key exchange.
    'Connection to 10.0.0.1 port 22 timed out\r',
  ])('is network for: %s', stderr => {
    expect(classifyGitFailure(`To h\n${stderr}\n`)).toBe('network');
  });

  it.each([
    '',
    'Connection refused',
    'remote: error: Connection refused',
    'test failed: Connection refused',
    'test failed: Connection reset by 1.2.3.4 port 22',
    'test failed: Connection to 1.2.3.4 port 22 timed out',
    'Connection reset by 1.2.3.4 port 22 in test 7',
    'Connection closed by 1.2.3.4',
    "fatal: unable to access 'https://h/': The requested URL returned error: 403",
    "fatal: Authentication failed for 'https://h/'",
    'something nobody has seen before',
  ])('is other for: "%s"', stderr => {
    expect(classifyGitFailure(stderr)).toBe('other');
  });
});

describe('firstGitErrorLine', () => {
  it('prefers an error line of the remote to the lines before it', () => {
    const stderr = 'Enumerating objects: 3\nremote: \nremote: error: GH006: Protected branch\nerror: failed to push\n';

    expect(firstGitErrorLine({ stderr, stdout: '' })).toBe('remote: error: GH006: Protected branch');
  });

  it('drops terminal escapes, carriage returns and outer spaces', () => {
    const stderr = 'Writing 50%\rWriting 100%\r\n\u001B[31mfatal: no\u001B[0m  \r\n';

    expect(firstGitErrorLine({ stderr, stdout: '' })).toBe('fatal: no');
  });

  it('takes the first line of stderr without an error line', () => {
    expect(firstGitErrorLine({ stderr: '\nlint failed\nsee above\n', stdout: 'x' })).toBe('lint failed');
  });

  it('takes the last line of stdout when stderr is empty', () => {
    const stdout = 'On branch main\nnothing to commit\n';

    expect(firstGitErrorLine({ stderr: ' \n', stdout })).toBe('nothing to commit');
  });

  it('is "no output" without any', () => {
    expect(firstGitErrorLine({ stderr: '', stdout: '' })).toBe('no output');
  });
});
