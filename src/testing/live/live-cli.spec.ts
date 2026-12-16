import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { RunnerKind } from '../../config/schema.js';

import { LiveCli, type LiveCliLookupInput } from './live-cli.js';

const OPT_IN_SUFFIX = '[skipped: live tests call real models; run pnpm test:live]';
const KINDS: readonly RunnerKind[] = ['claude', 'agy'];

class LookupDirs {
  private readonly dirs: string[] = [];

  /** A PATH dir holding executable claude and agy scripts. */
  binDir(): string {
    const dir = this.empty();

    KINDS.forEach(kind => {
      this.writeExecutable(path.join(dir, kind));
    });

    return dir;
  }

  empty(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-live-cli-'));
    this.dirs.push(dir);

    return dir;
  }

  remove(): void {
    this.dirs.splice(0).forEach(dir => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
  }

  writeExecutable(file: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 });
  }
}

describe('LiveCli', () => {
  const dirs = new LookupDirs();

  afterEach(() => {
    dirs.remove();
  });

  describe('with the opt-in gate closed', () => {
    it.each([undefined, '', '0', 'true', 'yes'])(
      'skips every suite for FAC_LIVE=%s even with both CLIs on PATH',
      liveFlag => {
        const input: LiveCliLookupInput = { pathEnv: dirs.binDir(), home: dirs.empty(), liveFlag };

        for (const kind of KINDS) {
          const cli = LiveCli.detect(kind, input);

          expect(cli.enabled).toBe(false);
          expect(cli.path).toBeUndefined();
          expect(cli.suiteTitle('X (live)')).toBe(`X (live) ${OPT_IN_SUFFIX}`);
          expect(() => cli.requirePath()).toThrow('run pnpm test:live');
        }
      }
    );
  });

  describe('with the opt-in gate open', () => {
    it('finds both CLIs on PATH and leaves titles unchanged', () => {
      const bin = dirs.binDir();
      const input: LiveCliLookupInput = { pathEnv: bin, home: dirs.empty(), liveFlag: '1' };

      for (const kind of KINDS) {
        const cli = LiveCli.detect(kind, input);

        expect(cli.enabled).toBe(true);
        expect(cli.path).toBe(path.join(bin, kind));
        expect(cli.requirePath()).toBe(path.join(bin, kind));
        expect(cli.suiteTitle('X (live)')).toBe('X (live)');
      }
    });

    it('names claude when it is not on PATH', () => {
      const cli = LiveCli.detect('claude', { pathEnv: dirs.empty(), home: dirs.empty(), liveFlag: '1' });

      expect(cli.enabled).toBe(false);
      expect(cli.suiteTitle('ClaudeRunner (live)')).toBe('ClaudeRunner (live) [skipped: claude not found on PATH]');
      expect(() => cli.requirePath()).toThrow('claude is not installed');
    });

    it('names agy and its fallback path when it is missing', () => {
      const cli = LiveCli.detect('agy', { pathEnv: dirs.empty(), home: dirs.empty(), liveFlag: '1' });

      expect(cli.enabled).toBe(false);

      expect(cli.suiteTitle('AgyRunner (live)')).toBe(
        'AgyRunner (live) [skipped: agy not found on PATH or at ~/.local/bin/agy]'
      );

      expect(() => cli.requirePath()).toThrow('agy is not installed');
    });

    it('finds agy at ~/.local/bin/agy when PATH lacks it', () => {
      const home = dirs.empty();
      const fallback = path.join(home, '.local', 'bin', 'agy');
      dirs.writeExecutable(fallback);

      const cli = LiveCli.detect('agy', { pathEnv: dirs.empty(), home, liveFlag: '1' });

      expect(cli.enabled).toBe(true);
      expect(cli.path).toBe(fallback);
    });
  });
});
