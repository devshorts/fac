# config

The config package reads and validates the files that tell the factory how to work in a repo. They live in the repo's
`.factory/` folder: `factory.yaml` and one YAML file per persona. `fac init` copies the defaults the package ships
into a new repo, and the loader reads them back for every command, the TUI, the web server and each task driver.

## What the files configure

`factory.yaml` names the workflow: its ordered stages, the vars stage scripts receive (such as the check command), the
cost, time and cycle limits, and path rules that decide which files a stage may touch. Each persona file describes an
agent: which runner and model it uses, its permissions, what it reads and writes, and the prompt it receives.

A stage is one step of the workflow. It runs a persona, runs a command, or waits at a gate for a person, and it names
where a task goes when it fails. A persona is an agent role such as planner, builder or reviewer; a stage may override
what its persona reads and writes. A scope is a `.factory/scope.yaml` file in a sub-folder of the repo: it adds
checks, context documents and hook steps for tasks that change files in that folder.

A scope file's `review` holds notes or a checklist for this folder's reviewer run; absent, the scope adds no reviewer
run. A persona entry's `perScope` runs that persona once more for each touched scope with review notes; it needs
`gate: auto`, and absent, the stage has no scope runs.

## Reading and validating

The loader reads `factory.yaml` and the persona files, parses the YAML, and validates each against the zod
schema in `schema.ts`, which is the contract every other package imports. It also checks rules that span files, such
as a stage naming a persona that does not exist. Each problem is reported as one line that names the file and the
field, so a broken config fails fast with a message a person can act on.

## Layout

Folders go from general to specific. The schema, the loader and `init` sit at the top. `parsing` turns YAML and zod
issues into values and one-line messages. `personas`, `stages` and `scopes` hold the options and checks for those
concepts.

`shipped` and `repo` hold only specs. Those in `shipped` guard the defaults the package ships: the workflow, the stage
scripts, the skill and every shipped persona. Those in `repo` guard this repo's own factory files, their agreement
with the shipped defaults, and its lint rules.
