import { render } from 'ink-testing-library';
import { vi } from 'vitest';

import { LineInput, type LineInputProps } from '../tui/line-input.js';
import { ThemeContext, themeFor } from '../tui/text/theme.js';
import { AnsiFrame } from './ansi-frame.js';

/** Renders one LineInput, 80 columns wide, and records what it sends. */
export class LineInputFixture {
  readonly modes: unknown[] = [];
  readonly onCancel = vi.fn<() => void>();
  readonly onSubmit = vi.fn<(text: string) => void>();

  private readonly instance: ReturnType<typeof render>;

  private constructor(props: Partial<LineInputProps>) {
    this.instance = render(
      <ThemeContext.Provider value={themeFor('truecolor')}>
        <LineInput
          prompt="Reply to T-001:"
          width={80}
          onSubmit={this.onSubmit}
          onCancel={this.onCancel}
          onModeChange={mode => void this.modes.push(mode)}
          {...props}
        />
      </ThemeContext.Provider>
    );
  }

  /** Resolves once the input listens for keys. */
  static async open(props: Partial<LineInputProps>): Promise<LineInputFixture> {
    const fixture = new LineInputFixture(props);
    await vi.waitUntil(() => fixture.instance.stdin.listenerCount('readable') > 0);

    return fixture;
  }

  dispose(): void {
    this.instance.unmount();
  }

  row(): string {
    return AnsiFrame.parse(this.instance.lastFrame() ?? '').rows[0] ?? '';
  }

  /** Waits until the row contains `text`: Ink holds a lone ESC for 20 ms, so a key written too soon joins it. */
  async shows(text: string): Promise<void> {
    await vi.waitUntil(() => this.row().includes(text));
  }

  /** Writes `keys` as one stdin read. */
  write(keys: string): void {
    this.instance.stdin.write(keys);
  }
}
