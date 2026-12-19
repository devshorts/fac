# cli

The cli package turns a `fac` command line into calls on the factory app. It declares every command, parses the
arguments with Commander, and prints results as plain text. The dashboard, the web server and the task drivers live in
other packages; a command only opens them.

## Building the program

The entry point builds a `CliContext` from real services and passes it to `buildProgram`. The program registers the
root options, such as `--linear`, and then every command spec. With no command, `fac` opens the dashboard or, given
`--linear`, queues a task from a ticket.

A command spec is plain data: a name, a help group, its arguments and options, a description, examples and an action.
`registerCommand` turns a spec into a Commander command, adds its examples to the help text and registers its
subcommands the same way. The action receives an `Invocation`, which reads the parsed arguments and options by name.

Every command and option carries a description, and every command carries an Examples block. The spec type requires
at least one example, so a command cannot be registered without help.

## What a command receives

`CliContext` holds everything a command touches outside its own logic: the output streams and whether they are a
terminal, the directory fac started in, a way to open the factory app, the Linear ticket source, the TUI launcher, the
user's config paths, git and shell runners, file reads and writes, timers, exit and the host that `fac web` runs in.
Commands get these by injection, so specs pass a recording context and assert on what a command printed or ran
without touching the real terminal or process.

## Layout

The program, the context and the command spec sit at the top. `commands` holds the commands grouped by concern: `tasks`
holds the everyday commands that set up, create, queue, list and steer tasks; `gates` answers a task waiting for a
person; `inspect` reads state such as logs, stats, the workflow, the task graph and git; `setup` onboards a repo and
manages its layout, keys, scopes, boards and evals. The help command and the internal commands that stages call sit
directly in `commands`. These folders are independent of the help groups a command shows under in `fac --help`. `output`
holds the text formatting and file writing that several commands share.

Four specs sit at the top level because they exercise the whole program or the built entry point rather than one
command: config warnings, key bindings, the Linear key and the commands the shipped skill names.
