import type { BoardLink } from '../../src/views/gate-boards.js';
import type { TaskGate, TaskRow } from '../../src/web/web-api-contracts.js';

import {
  classifyPreview,
  type GateQuestion,
  RECOMMENDED_SUFFIX,
  withoutRecommended,
} from '../../src/tasks/gate-questions.js';
import { hasFacGateNote } from '../../src/tasks/task-state.js';
import { CopyCommand } from './copy-command.js';
import { StatusPill } from './status-pill.js';

/** Options with the recommended one first; gate.json already puts it first, this keeps the rule explicit. */
function orderedOptions(question: GateQuestion) {
  return question.options.toSorted(
    (a, b) => Number(b.label.endsWith(RECOMMENDED_SUFFIX)) - Number(a.label.endsWith(RECOMMENDED_SUFFIX))
  );
}

function NewTabLink({ url, text }: { url: string; text: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {text}
    </a>
  );
}

function Preview({ preview }: { preview: string }) {
  const classified = classifyPreview(preview);
  if (classified.kind === 'url') {
    return (
      <div>
        <NewTabLink url={classified.url} text={classified.url} />
      </div>
    );
  }

  return <pre>{classified.lines.join('\n')}</pre>;
}

/** The published canvas, or each board on this server. */
function BoardLinks({ links }: { links: readonly BoardLink[] }) {
  if (links.length === 0) {
    return null;
  }

  return (
    <div className="boards">
      {links[0]?.kind === 'board' && <span className="muted">Boards</span>}
      {links.map(link => (
        <NewTabLink key={link.url} url={link.url} text={link.kind === 'canvas' ? 'Design canvas' : link.name} />
      ))}
    </div>
  );
}

function QuestionBlock({ question, number }: { question: GateQuestion; number: number }) {
  return (
    <div className="question">
      <div className="bright">
        {number}. {question.question}
      </div>
      <ol>
        {orderedOptions(question).map(option => (
          <li key={option.label}>
            {withoutRecommended(option.label)}
            {option.label.endsWith(RECOMMENDED_SUFFIX) && <span className="recommended">recommended</span>}{' '}
            <span className="muted">{option.description}</span>
            {option.preview !== undefined && <Preview preview={option.preview} />}
          </li>
        ))}
      </ol>
    </div>
  );
}

function GateContent({ gate, keyFile }: { gate: TaskGate | undefined; keyFile: string | undefined }) {
  if (gate === undefined) {
    return null;
  }
  if (gate.kind === 'problem') {
    return (
      <>
        <div className="error">Could not read the gate questions: {gate.message}</div>
        <div className="muted">Read {keyFile ?? 'the stage files'} and answer in the task's session or the TUI.</div>
      </>
    );
  }
  const { questions } = gate.questions;

  return (
    <>
      <div className="muted">{gate.questions.summary}</div>
      <BoardLinks links={gate.boards} />
      {questions.map((question, index) => (
        <QuestionBlock key={question.id} question={question} number={index + 1} />
      ))}
      {questions.map(question => {
        const command = gate.answerCommands[question.id];

        return command === undefined ? null : <CopyCommand key={question.id} command={command} />;
      })}
    </>
  );
}

function NextContent({ row }: { row: TaskRow }) {
  const { next } = row;
  switch (next?.kind) {
    case 'approve':
      return (
        <>
          {hasFacGateNote(row.view.task) && row.view.task.note !== undefined && <div>{row.view.task.note}</div>}
          <GateContent gate={row.gate} keyFile={row.keyFile} />
          <CopyCommand command={next.command} />
        </>
      );
    case 'resume':
      return (
        <>
          {row.view.task.note !== undefined && <div>{row.view.task.note}</div>}
          <CopyCommand command={next.command} />
        </>
      );
    case 'none':
      return <div>{next.note}</div>;
    case undefined:
      return null;
  }
}

function WaitingCard({ row }: { row: TaskRow }) {
  const { task } = row.view;

  return (
    <article className="card" data-task-id={task.id}>
      <div className="card-head">
        <span className="id mono">{task.id}</span>
        <span className="title">{task.title}</span>
        <StatusPill view={row.view} />
      </div>
      <div>
        <span className="waiting">{row.waiting}</span>
        {row.keyFile !== undefined && row.next?.kind === 'approve' && (
          <>
            {' '}
            <span className="muted">key file</span> <span className="mono code">{row.keyFile}</span>
          </>
        )}
      </div>
      <NextContent row={row} />
    </article>
  );
}

/** "Waiting on you": a card per task that needs the user, in table order. */
export function WaitingSection({ rows }: { rows: readonly TaskRow[] | undefined }) {
  const waiting = rows?.filter(row => row.view.needsYou);

  return (
    <section data-section="waiting" aria-labelledby="waiting-heading">
      <h2 id="waiting-heading">
        Waiting on you{waiting !== undefined && <span className="count"> ({waiting.length})</span>}
      </h2>
      {waiting === undefined && <div className="muted">Loading tasks...</div>}
      {waiting?.length === 0 && <div className="muted">Nothing waits on you.</div>}
      {waiting !== undefined && waiting.length > 0 && (
        <div className="cards">
          {waiting.map(row => (
            <WaitingCard key={row.view.task.id} row={row} />
          ))}
        </div>
      )}
    </section>
  );
}
