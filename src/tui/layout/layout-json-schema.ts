import { z } from 'zod';

import type { JsonObject } from '../../json/json-object.js';

import { UiLayoutSchema, WidgetIdSchema } from './layout-schema.js';
import { WIDGET_IDS, type WidgetCatalog, type WidgetId, WIDGETS } from './widget-catalog.js';

/** The JSON Schema of a layout, with what each widget shows and its minimum size in outer cells. */
export function layoutJsonSchema(catalog: WidgetCatalog = WIDGETS): JsonObject {
  return z.toJSONSchema(UiLayoutSchema, {
    override: ({ zodSchema, jsonSchema }) => {
      if (zodSchema === WidgetIdSchema) {
        delete jsonSchema.type;
        delete jsonSchema.enum;
        jsonSchema.oneOf = WIDGET_IDS.map(id => widgetSchema(id, catalog));
      }
    },
  });
}

function widgetSchema(id: WidgetId, catalog: WidgetCatalog) {
  const { screen, required, shows, views } = catalog[id];

  return {
    const: id,
    description: shows,
    'x-widget': {
      screen,
      required,
      views: views.map(({ name, minColumns, minRows }) => ({ name, minColumns, minRows })),
    },
  };
}
