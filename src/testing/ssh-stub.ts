import { RECORD_CALL, RecordingProgramStub } from './recording-program-stub.js';

/** Runs the remote command on this machine, so an ssh:// origin serves a local bare repo. -G is git's option probe. */
const SCRIPT = `#!/bin/sh
for arg in "$@"; do
  [ "$arg" != "-G" ] || exit 0
  remote_command="$arg"
done
${RECORD_CALL}
exec sh -c "$remote_command"
`;

/** An executable `ssh` that records the args of each connection. */
export class SshStub extends RecordingProgramStub {
  static create(): SshStub {
    const stub = new SshStub('ssh');
    stub.writeScript(SCRIPT);

    return stub;
  }
}
