import type { Root } from 'mdast';

import { visit } from 'unist-util-visit';

/**
 * remark plugin: turns raw HTML nodes into text nodes. Without it the markdown pipeline drops raw HTML, and a brief
 * that quotes `<script>` would lose that text; as text, React escapes it.
 */
export function rawHtmlAsText() {
  return (tree: Root): void => {
    visit(tree, 'html', (node, index, parent) => {
      if (parent === undefined || index === undefined) {
        return;
      }
      parent.children[index] = { type: 'text', value: node.value };
    });
  };
}
