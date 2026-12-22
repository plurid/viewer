import { showsColumns } from '@/domain/preferences/folder-presentation';
import type { CommandContext } from './registry';

/** A Columns plane can browse a child without changing its root or history. */
export function folderCommandPath(
  context: Pick<CommandContext, 'folder' | 'directory'>,
): string | undefined {
  return context.folder && showsColumns(context.folder)
    ? context.directory || context.folder.path
    : context.folder?.path;
}
