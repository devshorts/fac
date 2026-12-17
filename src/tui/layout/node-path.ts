// Paths are dotted, in the format of issuePath, so that a path built here equals the path of a zod issue at the same node.

/** Path of the child at the 0-based `index` of the node at `path`. */
export function childPath(path: string, index: number): string {
  return `${path}.children.${index}`;
}

/** Path of the `node` field of the object at `path`. */
export function nodeFieldPath(path: string): string {
  return `${path}.node`;
}

/** Path of the node in the tab at the 0-based `index` of the tabs at `path`. */
export function tabNodePath(path: string, index: number): string {
  return nodeFieldPath(childPath(path, index));
}
