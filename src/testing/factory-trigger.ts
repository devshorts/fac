import { escape } from 'minimatch';

export function rootedFactoryTrigger(root: string): string {
  return `${escape(root.replaceAll('\\', '/'))}/.factory/**`;
}
