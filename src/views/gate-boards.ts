import type { GateQuestions } from '../tasks/gate-questions.js';

/** Where a person can look at the design boards of a gate. */
export type BoardLink =
  | { readonly kind: 'board'; readonly name: string; readonly url: string }
  | { readonly kind: 'canvas'; readonly url: string };

/** The path of a board on the `fac web` server. */
export function boardPath(taskId: string, name: string): string {
  return `/tasks/${taskId}/boards/${name}`;
}

/** One canvas link when the boards are published, else one link per board in file order; [] without boards. */
export function gateBoardLinks(gate: GateQuestions, boardUrl: (name: string) => string): BoardLink[] {
  const { boards = [], published } = gate.artifact ?? {};
  if (published !== undefined) {
    return [{ kind: 'canvas', url: published }];
  }

  return boards.map(name => ({ kind: 'board', name, url: boardUrl(name) }));
}

/** 'Design canvas', or 'Board <name>'. */
export function boardLinkLabel(link: BoardLink): string {
  return link.kind === 'canvas' ? 'Design canvas' : `Board ${link.name}`;
}
