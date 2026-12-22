import { tr } from '@/domain/language/text';
import { listColumns } from '@/domain/preferences/list-columns';
import { menuCase, titleCase } from '@/domain/title-case';
import { normalizePreferences } from '@/domain/preferences/ui';
import {
  changePreferences,
  folderPresentation,
  updateFolderPresentation,
  applyFolderAsDefaults,
  getState,
} from '@/renderer/state/store';
import { folderCommandPath } from './folder-target';
import type { CommandContext, CommandDefinition } from './registry';
import type { SortKey } from '@/domain/contracts';

const sortKeys: readonly SortKey[] = ['name', 'modified', 'created', 'size', 'kind', 'extension'];
const sortLabels: Readonly<Record<SortKey, string>> = {
  name: 'name',
  modified: 'date modified',
  created: 'date created',
  size: 'size',
  kind: 'kind',
  extension: 'extension',
};
export const columnCommandIDs = [
  ...listColumns.filter((column) => column.id !== 'name').map((column) => 'column.' + column.id),
  'wrap-file-names',
  'reset-list-columns',
  'reset-folder-view',
  'folder-view-defaults',
  'group.none',
  'group.kind',
  'group.modified',
  ...['name', 'modified', 'created', 'size', 'kind', 'extension'].map((key) => 'sort.' + key),
];
export function columnCommands(): CommandDefinition[] {
  const list = (context: CommandContext) =>
    context.folder
      ? folderPresentation(folderCommandPath(context)!, context.paneID).list
      : getState().saved.ui.list;
  const save = (context: CommandContext, value: ReturnType<typeof list>) =>
    context.folder
      ? updateFolderPresentation(folderCommandPath(context)!, { list: value }, context.paneID)
      : changePreferences((ui) => ({ ...ui, list: value }));
  const available = (context: CommandContext) =>
    !!context.paneID &&
    ['window', 'folder', 'files'].includes(context.scope) &&
    (!context.folder || context.folder.mode === 'list');
  return [
    {
      id: 'reset-folder-view',
      label: 'Reset This Folder’s View',
      group: 'View',
      icon: 'refresh',
      when: (context) => !!context.folder,
      run: (context) => updateFolderPresentation(folderCommandPath(context)!, null, context.paneID),
    },
    {
      id: 'folder-view-defaults',
      label: 'Use as Default Folder View',
      group: 'View',
      icon: 'settings',
      aliases: ['defaults', 'other folders'],
      when: (context) => !!context.folder,
      run: (context) => applyFolderAsDefaults(folderCommandPath(context)!, context.folder!.mode),
    },
    ...(['none', 'kind', 'modified'] as const).map((group): CommandDefinition => ({
      id: 'group.' + group,
      label: () =>
        group === 'none'
          ? tr('Ungroup Files')
          : tr('Group by {value}', { value: group === 'kind' ? tr('Kind') : tr('Date Modified') }),
      group: 'View',
      icon: group === 'modified' ? 'clock' : group === 'kind' ? 'data' : 'list',
      when: (context) => !!context.folder,
      run: (context) =>
        updateFolderPresentation(folderCommandPath(context)!, { group }, context.paneID),
    })),
    // sorting as the column headers sort: again the same key reverses it
    ...sortKeys.map((key): CommandDefinition => ({
      id: 'sort.' + key,
      label: (context) => {
        const view =
          context.folder && folderPresentation(folderCommandPath(context)!, context.paneID);
        return view?.sort === key
          ? tr('Sort by {titleCase}, {value}', {
              titleCase: tr(titleCase(sortLabels[key])),
              value: view.descending ? tr('Ascending') : tr('Descending'),
            })
          : tr('Sort by {titleCase}', { titleCase: tr(titleCase(sortLabels[key])) });
      },
      group: 'View',
      icon: key === 'modified' || key === 'created' ? 'clock' : key === 'size' ? 'info' : 'list',
      // the key's name is in the label: a column's toggle keeps "date created" to itself
      aliases: ['sort', 'order'],
      when: (context) => !!context.folder,
      run: (context) => {
        const path = folderCommandPath(context)!;
        const view = folderPresentation(path, context.paneID);
        updateFolderPresentation(
          path,
          {
            sort: key,
            // the newest and the largest first, as Finder's date and size columns start
            descending:
              view.sort === key ? !view.descending : ['modified', 'created', 'size'].includes(key),
          },
          context.paneID,
        );
      },
    })),
    ...listColumns
      .filter((column) => column.id !== 'name')
      .map((column): CommandDefinition => {
        const id = column.id as Exclude<typeof column.id, 'name'>;
        return {
          id: 'column.' + id,
          label: (context) =>
            tr('{value} {titleCase} Column', {
              value: list(context).visible[id] ? tr('Hide') : tr('Show'),
              titleCase: menuCase(tr(column.label)),
            }),
          group: 'View',
          icon: id === 'modified' || id === 'created' ? 'clock' : id === 'size' ? 'info' : 'file',
          aliases: ['columns', column.label],
          when: available,
          run: (context) =>
            save(context, {
              ...list(context),
              visible: { ...list(context).visible, [id]: !list(context).visible[id] },
            }),
        };
      }),
    {
      id: 'wrap-file-names',
      label: (context) =>
        list(context).wrapNames ? tr('Keep Filenames on One Line') : tr('Wrap Long Filenames'),
      group: 'View',
      icon: 'rename',
      aliases: ['long names', 'wrap'],
      when: available,
      run: (context) => save(context, { ...list(context), wrapNames: !list(context).wrapNames }),
    },
    {
      id: 'reset-list-columns',
      label: 'Reset List Columns',
      group: 'View',
      icon: 'refresh',
      when: available,
      run: (context) => save(context, normalizePreferences().list),
    },
  ];
}
