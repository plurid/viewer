import { tr } from '@/domain/language/text';
import { shell, type BrowserWindow } from 'electron';
import type { ApiHandlers } from './schemas';
import type { SettingsService } from '@/desktop/preferences/settings';
import type { Credentials } from '@/desktop/models/providers';
import type { PersonalBackups } from '@/desktop/persistence/backup';
import { confirmNatively } from '@/desktop/native/native-confirmation';
import { openOnce, saveOnce, type DialogAccess } from '@/desktop/native/dialogs';

type SettingHandlers = Pick<
  ApiHandlers,
  | 'settingsGet'
  | 'settingsPatch'
  | 'configOpen'
  | 'configValidate'
  | 'configRestore'
  | 'configTransfer'
  | 'backup'
>;
interface SettingPorts {
  settings: Pick<
    SettingsService,
    | 'load'
    | 'snapshot'
    | 'patch'
    | 'reload'
    | 'restoreConfiguration'
    | 'exportConfiguration'
    | 'importConfiguration'
  >;
  credentials: Pick<Credentials, 'load' | 'ids'>;
  backups: Pick<PersonalBackups, 'request'>;
  fileAccess: DialogAccess;
  window(owner: number): BrowserWindow | undefined;
  isSettings(owner: number): boolean;
  markSettingsReady?(owner: number): void;
}

/** Outside Settings, a patch is limited to what a workspace window may change. */
export function createSettingHandlers(ports: SettingPorts): SettingHandlers {
  return {
    settingsGet: async (_args, owner) => {
      ports.markSettingsReady?.(owner);
      await ports.settings.load();
      await ports.credentials.load();
      return ports.settings.snapshot(ports.credentials.ids());
    },
    settingsPatch: async ([patches, revision], owner) => ({
      ...(await ports.settings.patch(
        patches,
        revision,
        ports.isSettings(owner) ? undefined : 'workspace',
      )),
      credentials: ports.credentials.ids(),
    }),
    configOpen: async () => {
      await ports.settings.load();
      const error = await shell.openPath(ports.settings.snapshot().config!.path);
      if (error) throw new Error(error);
    },
    configValidate: () => ports.settings.reload(),
    configRestore: () => ports.settings.restoreConfiguration(),
    configTransfer: async ([direction], owner) => {
      if (direction === 'export') {
        const file = await saveOnce(ports.fileAccess, ports.window(owner), {
          title: tr('Export configuration'),
          defaultPath: 'config.jsonc',
        });
        if (file) await ports.settings.exportConfiguration(file);
      } else {
        const file = await openOnce(ports.fileAccess, ports.window(owner), {
          title: tr('Import configuration'),
          filters: [{ name: tr('Configuration'), extensions: ['jsonc', 'json'] }],
        });
        if (file)
          return ports.settings.importConfiguration(file, (changes) =>
            confirmNatively(
              ports.window(owner),
              tr('Import this configuration?'),
              tr(
                'It changes {changes}.\n\nThe current config.jsonc is kept beside it as config.jsonc.before-import-….',
                { changes: changes.join('; ') },
              ),
              tr('Import'),
            ),
          );
      }
      return ports.settings.snapshot();
    },
    backup: ([request], owner) => ports.backups.request(request, owner),
  };
}
