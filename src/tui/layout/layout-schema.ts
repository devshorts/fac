import { z } from 'zod';

import { WIDGET_IDS, type WidgetId } from './widget-catalog.js';

/** row: first child left, second right. column: first child on top. */
export type SplitDirection = 'column' | 'row';

export interface PaneNode {
  readonly type: 'pane';
  readonly widget: WidgetId;
  /** Absent: the widget's default view. */
  readonly view?: string;
}

export interface SplitNode {
  readonly type: 'split';
  readonly direction: SplitDirection;
  /** First child's share, 0 < ratio < 1; absent: the built-in default. */
  readonly ratio?: number;
  /** Columns; a row narrower than this stacks. A column ignores it. */
  readonly stackBelow?: number;
  readonly children: readonly [LayoutNode, LayoutNode];
}

export type LayoutNode = PaneNode | SplitNode;

export interface TabsNode {
  readonly type: 'tabs';
  readonly children: readonly { readonly label: string; readonly node: LayoutNode }[];
}

/** How the TUI arranges its widgets. Plain data: focus, scroll positions and drafts are not part of it. */
export interface UiLayout {
  readonly dashboard: LayoutNode;
  readonly taskView: LayoutNode | TabsNode;
}

/** The id is the name of the widget definition in the published JSON Schema. */
export const WidgetIdSchema = z.enum(WIDGET_IDS).meta({ id: 'Widget', description: 'What a pane shows.' });

const PaneSchema = z
  .strictObject({
    type: z.literal('pane'),
    widget: WidgetIdSchema,
    view: z.string().optional().describe("One of the widget's views; absent: its first view."),
  })
  .meta({ id: 'Pane', description: 'One widget.' });

/** An array with a length, because z.tuple stops at a short array and hides the problems of the child it has. */
const SplitChildrenSchema = z
  .array(z.lazy(() => LayoutNodeSchema))
  .length(2, 'a split has exactly two children') as unknown as z.ZodType<SplitNode['children']>;

const SplitSchema = z
  .strictObject({
    type: z.literal('split'),
    direction: z
      .enum(['row', 'column'])
      .describe('row: the first child left, the second right. column: the first child on top.'),
    ratio: z.number().gt(0).lt(1).optional().describe("The first child's share; absent: the built-in default."),
    stackBelow: z
      .int()
      .positive()
      .optional()
      .describe('Columns; a row narrower than this stacks its children. A column ignores it.'),
    children: SplitChildrenSchema,
  })
  .meta({ id: 'Split', description: 'Two nodes beside or above each other.' });

const LayoutNodeSchema: z.ZodType<LayoutNode> = z
  .discriminatedUnion('type', [PaneSchema, SplitSchema])
  .meta({ id: 'LayoutNode', description: 'A pane, or a split of two nodes.' });

const TabsSchema = z
  .strictObject({
    type: z.literal('tabs'),
    children: z.array(z.strictObject({ label: z.string().min(1), node: LayoutNodeSchema })).min(1),
  })
  .meta({ id: 'Tabs', description: 'Nodes that share the screen, one at a time, under a row of labels.' });

/** Field names and types only; validateLayout also checks the widget rules. */
export const UiLayoutSchema: z.ZodType<UiLayout> = z
  .strictObject({
    dashboard: LayoutNodeSchema,
    taskView: z.discriminatedUnion('type', [PaneSchema, SplitSchema, TabsSchema]),
  })
  .describe(
    "How fac's TUI arranges its widgets. Beyond this schema, fac checks that a widget appears at most once and on its " +
      'own screen (x-widget.screen), that every required widget is there, that a view belongs to its widget, and that ' +
      'only Overview cards share a tab.'
  );
