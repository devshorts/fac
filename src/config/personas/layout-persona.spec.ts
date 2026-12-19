import { describe, expect, it } from 'vitest';

import { FactoryError } from '../../engine/errors.js';
import { type FactoryConfig, type Persona, PersonaSchema, WorkflowSchema } from '../schema.js';
import { requireLayoutPersona } from './layout-persona.js';

const LAYOUT_EDITOR = personaNamed('layout-editor', 'none');

function personaNamed(name: string, permissions: Persona['permissions']): Persona {
  return PersonaSchema.parse({ name, description: 'Changes the layout', permissions, prompt: 'Change the layout.' });
}

function configWith(personas: readonly Persona[], layoutPersona?: string): FactoryConfig {
  const stages = [{ name: 'ship', description: 'Ship it', run: 'echo ship' }];

  return {
    workflow: WorkflowSchema.parse({ stages, layoutPersona }),
    personas: new Map(personas.map(persona => [persona.name, persona])),
    contextDocs: [],
    localNotes: new Map(),
  };
}

describe('requireLayoutPersona', () => {
  it('finds the layout-editor, or the persona that layoutPersona names', () => {
    const own = personaNamed('arranger', 'none');

    expect(requireLayoutPersona(configWith([LAYOUT_EDITOR, own]))).toBe(LAYOUT_EDITOR);
    expect(requireLayoutPersona(configWith([LAYOUT_EDITOR, own], 'arranger'))).toBe(own);
  });

  it('says how to add a missing persona', () => {
    const find = () => requireLayoutPersona(configWith([]));

    expect(find).toThrow(FactoryError);
    expect(find).toThrow(/personas\/layout-editor\.yaml is missing.*`fac init`.*layoutPersona/);
  });

  it('names the file, the command and the key for a missing persona', () => {
    const find = () => requireLayoutPersona(configWith([], 'arranger'));

    expect(find).toThrow(
      '.factory/personas/arranger.yaml is missing; it defines the agent that changes the layout. Run `fac init` to ' +
        'add the shipped personas, or set layoutPersona in .factory/factory.yaml to a persona you have.'
    );
  });

  it('refuses a persona that has tools', () => {
    const find = () => requireLayoutPersona(configWith([personaNamed('layout-editor', 'task-files')]));

    expect(find).toThrow(FactoryError);
    expect(find).toThrow(/layout-editor\.yaml.*permissions: none/);
  });
});
