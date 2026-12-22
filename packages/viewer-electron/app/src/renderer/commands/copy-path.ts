import { tr } from '@/domain/language/text';
import { copyPaths } from '@/renderer/state/store';
import type { CommandContext, CommandDefinition } from './registry';

function paths(context: CommandContext): string[] {
  if (context.scope === 'sidebar') return context.sidebar?.path ? [context.sidebar.path] : [];
  if (context.scope === 'preview') return context.path ? [context.path] : [];
  if (!['window', 'files', 'folder'].includes(context.scope)) return [];
  if (context.selection.length) return context.selection.map((entry) => entry.path);
  if (context.subject) return [context.subject.path];
  return context.folder && context.directory ? [context.directory] : [];
}
export const copyPathCommand: CommandDefinition = {
  id: 'copy-path',
  label: (context) => (paths(context).length > 1 ? tr('Copy Paths') : tr('Copy Path')),
  group: 'Files',
  icon: 'copy',
  aliases: ['copy pathname', 'copy file path', 'copy folder path'],
  shortcut: '⌥⌘C',
  when: (context) => paths(context).length > 0,
  run: (context) => copyPaths(paths(context)),
};
