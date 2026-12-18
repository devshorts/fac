# Create a task from a Linear ticket with fac --linear

# Create a task from a Linear ticket with fac --linear

## Problem

To work on a Linear ticket with fac, a person copies its title and description into `fac new` by hand, and the task keeps no link to the ticket.

## Desired behaviour

`fac --linear <ticket>` (for example `fac --linear ENG-123`) reads the ticket from Linear and queues a fac task for it.

- The ticket's title becomes the task's title, and its description becomes the brief. Intake then runs on that brief as for any other task.
- The task records the ticket's id and URL, and shows the link where fac shows a task's other links.
- The task goes to the bottom of the queue and is scheduled like any other. The options of `fac new` that decide scheduling and size (`--hold`, `--after`, `--parent`, `--size`) work with it.
- A missing key, an unknown ticket or a Linear error prints one line that says what to do, exits 1 and creates no task.

Today bare `fac` opens the dashboard and `fac new` creates tasks, so the planner decides how `--linear` fits the command spec. `fac --linear <ticket>` must work as written.

## Scope

A person runs the command for one ticket at a time. Out of scope for now: polling Linear or picking up tickets by itself, changing the ticket's status, commenting on it, and importing its comments, attachments or sub-issues.

## Constraints

- Keep Linear behind an interface, so another ticket source can be added later without changing how tasks are created.
- No `src/` code may name a team, project or workspace.
- The API key comes from the environment (`LINEAR_API_KEY`). It never goes into factory.yaml, task files, logs or an agent's environment.
- Tests do not call Linear.
