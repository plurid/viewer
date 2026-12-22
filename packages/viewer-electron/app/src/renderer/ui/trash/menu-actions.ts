import { tr } from '@/domain/language/text';
import { checkTrashSelection } from '@/domain/files/trash';
import type { TrashItem } from '@/domain/files/trash';
import type { MenuAction } from './items';

export interface TrashMenuHandlers {
  go(id: string): void;
  showPreview(ids: string[]): void;
  /** Runs one action at a time, reporting its error and refreshing afterwards. */
  act(work: () => Promise<unknown>): void;
  restore(ids: string[], destination: 'original' | 'choose'): Promise<boolean>;
  openOriginal(item: TrashItem): Promise<void>;
  information(item: TrashItem): void;
}
/** Context menu actions for the chosen Trash items, offered only where they apply. */
export function trashMenuActions(
  items: readonly TrashItem[],
  ids: string[],
  handlers: TrashMenuHandlers,
): MenuAction[] {
  const [only] = items.length === 1 ? items : [];
  return items.length
    ? [
        ...(only?.directory
          ? [
              {
                id: 'open-selection',
                label: tr('Open Folder'),
                icon: 'folder' as const,
                run: () => handlers.go(only.id),
              },
            ]
          : []),
        ...(items.some((item) => !item.directory && item.previewable !== false)
          ? [
              {
                id: 'quick-preview',
                label: tr('Quick Look'),
                icon: 'eye' as const,
                shortcut: tr('Space'),
                run: () => handlers.showPreview(ids),
              },
            ]
          : []),
        ...(items.every((item) => item.originalPath) && window.viewerNative
          ? [
              {
                id: 'restore',
                label: tr('Put Back'),
                icon: 'restore' as const,
                run: () => handlers.act(() => handlers.restore(ids, 'original')),
              },
            ]
          : []),
        ...(window.viewerNative
          ? [
              {
                id: 'restore-to',
                label: tr('Put Back To…'),
                icon: 'folder' as const,
                run: () => handlers.act(() => handlers.restore(ids, 'choose')),
              },
            ]
          : []),
        {
          id: 'copy-path',
          label: items.length === 1 ? tr('Copy Path') : tr('Copy Paths'),
          icon: 'copy',
          run: () =>
            handlers.act(() => {
              checkTrashSelection(ids);
              return window.viewer.trashCopyPaths(ids);
            }),
        },
        ...(only
          ? [
              ...(only.originalPath
                ? [
                    {
                      id: 'open-original-folder',
                      label: tr('Show Original Folder'),
                      icon: 'folder' as const,
                      run: () => handlers.act(() => handlers.openOriginal(only)),
                    },
                  ]
                : []),
              {
                id: 'info',
                label: tr('Get Info'),
                icon: 'info' as const,
                run: () => handlers.information(only),
              },
            ]
          : []),
      ]
    : [];
}
