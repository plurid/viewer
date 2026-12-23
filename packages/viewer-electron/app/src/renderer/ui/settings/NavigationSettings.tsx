import { tr, trMessage } from '@/domain/language/text';
import { useConfirmation } from './ConfirmAction';
import {
  normalizePreferences,
  sidebarSectionTitles,
  wholeSidebarOrder,
} from '@/domain/preferences/ui';
import type { SettingsEditor } from './editor';
import { useEffect, useState } from 'react';
import type { ViewerAPI } from '@/domain/contracts';
import { FileViewerSetting } from './FileViewerSetting';
import { KeyCapture } from './KeyCapture';
import { errorText } from '@/renderer/ui/error-text';
import { usePathText } from '@/renderer/ui/PathLabel';

/** Sidebar section visibility and navigation defaults. */
export function NavigationSettings({ editor }: { editor: SettingsEditor }) {
  const confirmation = useConfirmation();
  const { snapshot, patch } = editor;
  const [hotkey, setHotkey] = useState<Awaited<ReturnType<ViewerAPI['hotkeyStatus']>>>();
  const [command, setCommand] = useState<Awaited<ReturnType<ViewerAPI['shellCommand']>>>();
  const commandPath = usePathText(command?.path ?? '~/.local/bin/viewer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void window.viewer
      .hotkeyStatus?.()
      .then((value) => {
        if (live) setHotkey(value);
      })
      .catch((failure: Error) => {
        if (live) setError(failure.message);
      });
    void window.viewer
      .shellCommand?.('status')
      .then((value) => {
        if (live) setCommand(value);
      })
      .catch((failure: Error) => {
        if (live) setError(failure.message);
      });
    return () => {
      live = false;
    };
  }, [snapshot.revision]);
  const install = async (action: 'install' | 'uninstall') => {
    setBusy(true);
    setError('');
    try {
      setCommand(await window.viewer.shellCommand(action));
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {/* Quick access › Global shortcut is the catalog's row just above */}
      <div className="settings-row">
        <span>{tr('Show or hide Viewer')}</span>
        <KeyCapture
          label={tr('Global Viewer shortcut')}
          kind="global-shortcut"
          value={snapshot.settings.hotkey.shortcut}
          onChange={(value) => {
            if (value) patch('settings.hotkey.shortcut', value);
          }}
        />
      </div>
      {hotkey?.problem && <p className="error">{trMessage(hotkey.problem)}</p>}
      <h2>{tr('Shell command')}</h2>
      <p className="settings-note">
        <code>{commandPath}</code>
      </p>
      <div className="settings-actions">
        <button
          disabled={busy || !command || !!command.problem}
          onClick={() => void install(command?.installed ? 'uninstall' : 'install')}
        >
          {command?.installed ? tr('Uninstall Shell Command…') : tr('Install Shell Command')}
        </button>
      </div>
      {command?.installed && command.executable === false && (
        <p className="settings-note">
          {tr('The command is installed but can’t run. Uninstall it, then install it again.')}
        </p>
      )}
      {(error || command?.problem) && (
        <p className="error" role="alert">
          {trMessage(error) || trMessage(command?.problem)}
        </p>
      )}
      <FileViewerSetting />
      <h2>{tr('Sidebar sections')}</h2>
      {wholeSidebarOrder(snapshot.ui.sidebar.order).map((section) => (
        <label className="settings-row" key={section}>
          <span>{sidebarSectionTitles[section]}</span>
          <input
            type="checkbox"
            checked={!snapshot.ui.sidebar.collapsed.includes(section)}
            onChange={(event) =>
              patch(
                'ui.sidebar.collapsed',
                event.target.checked
                  ? snapshot.ui.sidebar.collapsed.filter((item) => item !== section)
                  : [...snapshot.ui.sidebar.collapsed, section],
              )
            }
          />
        </label>
      ))}
      <p className="settings-note">
        {tr('Drag section headings and shortcuts in any sidebar to change their order.')}
      </p>
      <div className="settings-actions">
        <button
          className="danger"
          onClick={() =>
            confirmation.ask({
              title: tr('Reset Navigation Defaults?'),
              detail: tr(
                'The sidebar sections, shortcuts and their order will return to their defaults.',
              ),
              action: tr('Reset'),
              run: () => patch('ui.sidebar', normalizePreferences().sidebar),
            })
          }
        >
          {tr('Reset Navigation Defaults')}
        </button>
      </div>
      {confirmation.dialog}
    </>
  );
}
