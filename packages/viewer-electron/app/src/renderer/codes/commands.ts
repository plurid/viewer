import { codeFileKind } from '@/domain/barcodes/batch';
import type { FileEntry } from '@/domain/contracts';
import type { CommandContext, CommandDefinition } from '@/renderer/commands/registry';
import { getState } from '@/renderer/state/store';
import type { WorkspaceController } from '@/renderer/workspace/context';

/** What Read Codes… reads here: the selected files, one selected folder, or the folder shown. */
interface CodeTarget {
  folder: string;
  files?: readonly FileEntry[];
}
function codeTarget({ selection, directory }: CommandContext): CodeTarget | undefined {
  const [only] = selection;
  if (!only) return directory ? { folder: directory } : undefined;
  if (selection.length === 1 && only.directory) return { folder: only.path };
  // several folders, or files of other kinds alone, are not one thing to read
  return selection.some((entry) => codeFileKind(entry))
    ? { folder: only.parent, files: selection }
    : undefined;
}

export function codeCommands(
  workspace: Pick<WorkspaceController, 'openCodes'>,
): CommandDefinition[] {
  return [
    {
      id: 'read-codes',
      label: 'Read Codes…',
      group: 'Files',
      icon: 'qr',
      aliases: ['qr', 'qr codes', 'barcodes', 'scan codes', 'codes table', 'codes csv'],
      // a code can hold a password: reading them is the person's own choice
      humanOnly: true,
      // the reader is macOS's own
      when: (context) => getState().bootstrap.platform === 'darwin' && !!codeTarget(context),
      unavailable: 'Select images or PDFs, or one folder.',
      run: (context) => {
        const target = codeTarget(context)!;
        workspace.openCodes(target.folder, target.files, context.paneID);
      },
    },
  ];
}
