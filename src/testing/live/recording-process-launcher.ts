import type { GroupProcess, ProcessLauncher, SpawnOptions } from '../../process/process-launcher.js';

export interface RecordedSpawn {
  command: string;
  args: readonly string[];
  cwd: string;
  /** Leader pid; equals the process-group id because NodeProcessLauncher spawns detached. */
  pid: number;
}

/** Delegates to another launcher and records every spawn. */
export class RecordingProcessLauncher implements ProcessLauncher {
  readonly spawns: RecordedSpawn[] = [];

  constructor(private readonly inner: ProcessLauncher) {}

  /** Value following `flag` in spawns[index].args; undefined when the flag is absent. */
  flagValue(index: number, flag: string): string | undefined {
    const spawn = this.spawns[index];
    if (spawn === undefined) {
      throw new Error(`RecordingProcessLauncher: no spawn at index ${index}`);
    }
    const position = spawn.args.indexOf(flag);

    return position === -1 ? undefined : spawn.args[position + 1];
  }

  killAll(): Promise<void> {
    return this.inner.killAll();
  }

  spawn(command: string, args: string[], options: SpawnOptions): GroupProcess {
    const child = this.inner.spawn(command, args, options);
    this.spawns.push({ command, args: [...args], cwd: options.cwd, pid: child.pid });

    return child;
  }
}
