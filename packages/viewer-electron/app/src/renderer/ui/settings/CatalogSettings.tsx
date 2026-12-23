import { inSentence, tr, trMessage } from '@/domain/language/text';
import type { Ref } from 'react';
import { Fragment, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import type { SettingDefinition } from '@/domain/preferences/catalog';
import { planeToolbar, settingUnit, settingValue } from '@/domain/preferences/catalog';
import type { HeaderControl, HeaderPresetName } from '@/domain/preferences/header';
import {
  headerPreset,
  headerPresetLabels,
  headerPresetNames,
  headerPresetPatches,
} from '@/domain/preferences/header';
import { Icon, type IconName } from '@/renderer/ui/Icon';
import type { SettingsEditor } from './editor';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import type { RowElement } from '@/renderer/ui/primitives';
import { Button, PathField, Row } from '@/renderer/ui/primitives';
import { ColorField } from '@/renderer/ui/ColorField';
import { NumberField } from '@/renderer/ui/NumberField';
import { looks } from '@/renderer/workspace/look';
import { errorText } from '@/renderer/ui/error-text';
import { DarkPagesDetail } from './DarkPagesSettings';
import { FoundWorkspacesDetail } from './FoundWorkspacesSettings';
import { AgentNoticesDetail } from './AgentNoticesSettings';
import { baseName } from '@/domain/workspaces/planes';

/** The start-folder menus' last row: it picks a folder, and is never a value of its own. */
const otherFolder = 'other';

const toolbarIcons: Record<HeaderControl, IconName> = {
  parent: 'parent-plane',
  sidebar: 'sidebar',
  back: 'left',
  forward: 'right',
  view: 'list',
  search: 'search',
  layout: 'arrange',
  frame: 'frame',
  dock: 'dock',
  pins: 'pin',
  discover: 'help',
  formatTools: 'sliders',
  actions: 'more',
  close: 'close',
};
const headerControlsPath = 'ui.space.headerControls';
/**
 * A number setting's field. It shows the unit beside the number, and a larger unit where the
 * stored one reads badly: seconds for stored milliseconds, megapixels for stored pixels.
 */
function SettingNumber({
  definition,
  stored,
  onCommit,
}: {
  definition: SettingDefinition;
  stored: number;
  onCommit(stored: number): void;
}) {
  const { unit, name, per, step } = settingUnit(definition);
  const limit = (value: number | undefined) => (value === undefined ? undefined : value / per);
  const field = (
    <NumberField
      aria-label={
        unit
          ? tr('{label} in {name}', { label: tr(definition.label), name: tr(name) })
          : tr(definition.label)
      }
      kind={per === 1 ? 'integer' : 'decimal'}
      min={limit(definition.min)}
      max={limit(definition.max)}
      step={step}
      value={stored / per}
      onCommit={(value) => onCommit(Math.round(value * per))}
    />
  );
  if (!unit) return field;
  return (
    <span className="unit-field">
      {field}
      <span aria-hidden="true">{unit}</span>
    </span>
  );
}
/** The generic rows for catalogued settings, in one category or across search results. */
export function CatalogSettings({
  editor,
  definitions,
  flushRef,
  query,
}: {
  editor: SettingsEditor;
  definitions: readonly SettingDefinition[];
  flushRef?: Ref<() => void>;
  query: string;
}) {
  const { snapshot, patch, patches, error: setError } = editor;
  // the system colour picker reports as it is dragged: the colour is saved once it rests
  const colors = useRef(
    new Map<string, { timer: ReturnType<typeof setTimeout>; commit: () => void }>(),
  );
  const flushColors = useCallback(() => {
    for (const { timer, commit } of colors.current.values()) {
      clearTimeout(timer);
      commit();
    }
  }, []);
  useImperativeHandle(flushRef, () => flushColors, [flushColors]);
  useEffect(() => flushColors, [flushColors]);
  const patchColor = (path: string, value: string, defer = false) => {
    clearTimeout(colors.current.get(path)?.timer);
    const commit = () => {
      colors.current.delete(path);
      patch(path, value);
    };
    if (defer) colors.current.set(path, { timer: setTimeout(commit, 200), commit });
    else commit();
  };
  const settings = snapshot.settings;
  const chooseNewPlaneFolder = (field: 'newPlaneLocation' | 'emptyWorkspaceLocation') => {
    void window.viewer
      .chooseFolder()
      .then((path) => {
        if (path)
          patches([
            {
              path:
                'settings.browsing.' +
                (field === 'newPlaneLocation' ? 'newPlanePath' : 'emptyWorkspacePath'),
              value: path,
            },
            { path: 'settings.browsing.' + field, value: 'custom' },
          ]);
      })
      .catch((error) => setError(errorText(error)));
  };
  return (
    <div className="settings-group">
      {definitions.map((definition, index) => {
        const locationField =
          definition.path === 'settings.browsing.newPlaneLocation'
            ? 'newPlaneLocation'
            : definition.path === 'settings.browsing.emptyWorkspaceLocation'
              ? 'emptyWorkspaceLocation'
              : undefined;
        const customPath =
          locationField === 'newPlaneLocation'
            ? settings.browsing.newPlanePath
            : settings.browsing.emptyWorkspacePath;
        const toolbarKey = definition.path.startsWith(headerControlsPath + '.')
          ? (definition.path.split('.').at(-1) as HeaderControl)
          : undefined;
        // the preset row leads the toolbar's controls, wherever they are listed
        const presetRow =
          toolbarKey && !definitions[index - 1]?.path.startsWith(headerControlsPath + '.');
        const checked = settingValue(snapshot, definition.path) === true;
        const listed = (definition.choices ?? []).map(([value, label]) => ({
          value,
          label: tr(label),
        }));
        // a chosen start folder reads as its name, as Finder's New Finder windows show does, and
        // Other… picks another: the button never names an action as the current value
        const choices = locationField
          ? [
              ...listed.filter((choice) => choice.value !== 'custom'),
              ...(customPath
                ? [{ value: 'custom', label: baseName(customPath) || customPath }]
                : []),
              { value: otherFolder, label: tr('Other…') },
            ]
          : listed;
        // Only a checkbox's or a number's row is a label: a click on the text of a row of buttons
        // or of a choice would press the button or open the menu
        const element: RowElement =
          definition.kind === 'boolean' || definition.kind === 'number' ? 'label' : 'div';
        return (
          <Fragment key={definition.path}>
            {definition.section && definition.section !== definitions[index - 1]?.section && (
              <h2>{tr(definition.section)}</h2>
            )}
            {presetRow && (
              // a row of a choice button is no label: a click on its text would press it
              <Row
                as="div"
                className="settings-row"
                data-setting-path={headerControlsPath}
                label={tr(planeToolbar.label)}
                detail={tr(planeToolbar.detail)}
                control={
                  <ChoiceButton
                    label={`${tr(planeToolbar.section)} ${inSentence(tr(planeToolbar.label))}`}
                    value={headerPreset(snapshot.ui.space.headerControls)}
                    placeholder={tr(planeToolbar.custom)}
                    choices={headerPresetNames.map((name) => ({
                      value: name,
                      label: tr(headerPresetLabels[name]),
                    }))}
                    onChoose={(value) => patches(headerPresetPatches(value as HeaderPresetName))}
                  />
                }
              />
            )}
            <Row
              as={element}
              className="settings-row"
              data-setting-path={definition.path}
              label={
                toolbarKey ? (
                  <span className="settings-toolbar-label">
                    <span
                      className="settings-toolbar-preview"
                      data-enabled={checked}
                      aria-hidden="true"
                    >
                      <Icon name={toolbarIcons[toolbarKey]} size={18} />
                      {toolbarKey === 'view' && <Icon name="down" size={9} />}
                    </span>
                    <span>{tr(definition.label)}</span>
                  </span>
                ) : (
                  tr(definition.label)
                )
              }
              detail={
                (definition.detail || query) && (
                  <>
                    {definition.detail && tr(definition.detail)}
                    {query && <small>{tr(definition.category)}</small>}
                  </>
                )
              }
              control={
                definition.kind === 'boolean' ? (
                  <input
                    type="checkbox"
                    disabled={definition.path === 'ui.list.visible.git' && !settings.git.enabled}
                    checked={checked}
                    onChange={(event) => patch(definition.path, event.target.checked)}
                  />
                ) : definition.kind === 'choice' ? (
                  // the searchable choice menu, not a native dropdown
                  <ChoiceButton
                    label={tr(definition.label)}
                    value={String(settingValue(snapshot, definition.path))}
                    choices={choices}
                    onChoose={(value) => {
                      if (
                        locationField &&
                        (value === otherFolder || (value === 'custom' && !customPath))
                      ) {
                        chooseNewPlaneFolder(locationField);
                        return;
                      }
                      patch(
                        definition.path,
                        // a numeric setting (thumbnail size, line spacing) keeps its type
                        typeof settingValue(snapshot, definition.path) === 'number'
                          ? Number(value)
                          : value,
                      );
                    }}
                  />
                ) : definition.kind === 'color' ? (
                  <ColorField
                    label={tr(definition.label)}
                    value={String(settingValue(snapshot, definition.path) ?? '')}
                    look={snapshot.look}
                    automatic={tr('Automatic')}
                    automaticColor={looks[snapshot.look].space}
                    onChange={(value) => patchColor(definition.path, value)}
                    onPick={(value) => patchColor(definition.path, value, true)}
                  />
                ) : (
                  <SettingNumber
                    definition={definition}
                    stored={Number(settingValue(snapshot, definition.path))}
                    onCommit={(value) => patch(definition.path, value)}
                  />
                )
              }
            />
            {editor.failure?.path === definition.path && (
              <p className="settings-error settings-row-error" role="alert">
                {trMessage(editor.failure.message)}
              </p>
            )}
            {definition.path === 'settings.previews.darkPages' && (
              <DarkPagesDetail editor={editor} />
            )}
            {definition.path === 'settings.browsing.findWorkspaces' && <FoundWorkspacesDetail />}
            {definition.path === 'settings.notifications.spoken' && (
              <AgentNoticesDetail editor={editor} />
            )}
            {locationField && settings.browsing[locationField] === 'custom' && (
              <div className="settings-folder-choice">
                <PathField path={customPath} onError={(error) => setError(errorText(error))} />
                <Button variant="secondary" onClick={() => chooseNewPlaneFolder(locationField)}>
                  {tr('Change Folder…')}
                </Button>
              </div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
