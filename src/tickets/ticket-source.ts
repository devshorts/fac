import type { TicketRef } from '../tasks/task-state.js';

export interface Ticket {
  readonly ref: TicketRef;
  readonly title: string;
  /** Markdown; '' when the ticket has none. */
  readonly description: string;
}

/** A system that tasks can be made from, such as an issue tracker. */
export interface TicketSource {
  /** Rejects with a one-line FactoryError when the ticket cannot be read. */
  read(ticketId: string): Promise<Ticket>;
}
