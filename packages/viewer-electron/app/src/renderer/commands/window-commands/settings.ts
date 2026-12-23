import { inEnglish, isEnglish, tr } from '@/domain/language/text';
import { menuCase } from '@/domain/title-case';
import { overridable } from '@/domain/preferences/overrides';
import { clearWorkspaceOverrides, setWorkspaceOverride } from '@/renderer/state/workspaces';
import type { SettingDefinition } from '@/domain/preferences/catalog';
import {
  planeToolbar,
  settingCatalog,
  settingContext,
  settingNumberText,
  settingOffered,
  settingValue,
  workspaceMayChange,
} from '@/domain/preferences/catalog';
import type { HeaderPresetName } from '@/domain/preferences/header';
import {
  headerPreset,
  headerPresetLabels,
  headerPresetNames,
  headerPresetPatches,
} from '@/domain/preferences/header';
import type { UIPreferences } from '@/domain/contracts';
import {
  activeWorkspace,
  changePreferences,
  getState,
  receiveSettings,
} from '@/renderer/state/store';
import type { CommandDefinition, CommandSetting, SettingWords } from '@/renderer/commands/registry';
import type { WindowScopes } from './scope';
import {
  effectiveWindowPreferences,
  effectiveWindowUI,
  inheritedWindowPreferences,
} from '@/renderer/state/effective-ui';
import {
  presentationPath,
  presentationValue,
} from '@/domain/preferences/presentation/profile-fields';

/** Settings whose command is their own: they keep its name and shortcut, with no second one. */
const ownCommands = new Set(['ui.sidebar.visible', 'ui.titlebar.visible']);
/** A number's or colour's value as its palette row shows it: a number with its unit, as its field
 * in Settings does, and an empty colour as the automatic one. */
const shown = (definition: SettingDefinition, value: unknown) =>
  value === '' ? tr('Automatic') : settingNumberText(definition, value);
/** A setting's name away from its Settings page: "Plane toolbar › Back button". */
const settingName = (definition: SettingDefinition) => {
  const context = settingContext(definition);
  return context ? `${tr(context)} › ${tr(definition.label)}` : tr(definition.label);
};
/** A command's name with the English one beside it, for typed lines and agents. */
const named = (label: () => string): { label: string; english?: string } =>
  isEnglish() ? { label: label() } : { label: label(), english: inEnglish(label) };
/** A setting's words in English, where Viewer speaks another language: they find it too. */
const inEnglishToo = (words: () => SettingWords): Pick<CommandSetting, 'english'> =>
  isEnglish() ? {} : { english: inEnglish(words) };
const current = (path: string) => settingValue(effectiveWindowPreferences(getState()), path);
/** A copy of `value` with `keys` set, the rest shared. */
function withPath<T>(value: T, keys: readonly string[], next: unknown): T {
  if (!keys.length) return next as T;
  const record = value as Record<string, unknown>;
  return { ...record, [keys[0]!]: withPath(record[keys[0]!], keys.slice(1), next) } as T;
}
/**
 * Changes a setting from the workspace, where the workspace may (its view and presentation), and
 * otherwise opens Settings at it, where the person changes it.
 */
export async function changeSetting(path: string, value: unknown): Promise<void> {
  const keys = path.split('.');
  if (!workspaceMayChange(keys)) {
    await window.viewer.openSettings(path);
    return;
  }
  if (presentationPath(path)) {
    value = presentationValue(path, value);
    if (getState().saved.profile || activeWorkspace().profileID) {
      const inherited = settingValue(inheritedWindowPreferences(getState()), path);
      setWorkspaceOverride(
        path,
        JSON.stringify(value) === JSON.stringify(inherited) ? undefined : value,
      );
      return;
    }
  }
  if (keys[0] === 'ui') {
    changePreferences((ui) => withPath<UIPreferences>(ui, keys.slice(1), value));
    return;
  }
  receiveSettings(
    await window.viewer.settingsPatch([{ path, value }], getState().settings.revision),
  );
}
/** A setting's value as it is now, from the settings or the window's preferences. */
export const settingNow = (path: string) => current(path);
/** Every plane toolbar button as a preset has it, each changed as `changeSetting` changes one. */
export async function choosePlaneToolbar(name: HeaderPresetName): Promise<void> {
  for (const { path, value } of headerPresetPatches(name)) await changeSetting(path, value);
}
/**
 * A command for every setting: in the palette, the Settings menu, a shortcut's reach and
 * an agent's proposals. An on/off setting toggles; a choice offers each value, the current one
 * checked; a number or colour opens Settings at it. ids are `setting.<path>` and
 * `setting.<path>=<value>`, so a shortcut or an agent names one exactly.
 */
export function settingsCommands({ windowScope }: WindowScopes): CommandDefinition[] {
  const overrides = activeWorkspace().overrides;
  const clear: CommandDefinition[] =
    overrides && Object.keys(overrides).length
      ? [
          {
            id: 'workspace-overrides-clear',
            label: () =>
              getState().saved.profile || activeWorkspace().profileID
                ? tr('Use Profile Defaults in This Workspace')
                : tr('Use the General Settings in This Workspace'),
            group: 'Settings',
            icon: 'restore',
            aliases: ['override', 'workspace settings', 'reset workspace'],
            when: windowScope,
            run: clearWorkspaceOverrides,
          },
        ]
      : [];
  const preset = headerPreset(effectiveWindowUI(getState()).space.headerControls);
  const planeToolbarPresets = headerPresetNames.map((name): CommandDefinition => ({
    id: 'plane-toolbar.' + name,
    label: () => `${tr(planeToolbar.section)}: ${tr(headerPresetLabels[name])}`,
    group: 'Settings',
    detail: tr('Space'),
    icon: preset === name ? 'check' : 'settings',
    aliases: ['header buttons', 'toolbar buttons', 'plane header'],
    setting: {
      name: tr(planeToolbar.section),
      choice: tr(headerPresetLabels[name]),
      current: preset === name,
      ...inEnglishToo(() => ({
        name: tr(planeToolbar.section),
        choice: tr(headerPresetLabels[name]),
        category: tr('Space'),
      })),
    },
    when: windowScope,
    run: () => choosePlaneToolbar(name),
  }));
  return [
    ...clear,
    ...planeToolbarPresets,
    ...settingCatalog.flatMap((definition): CommandDefinition[] => {
      if (ownCommands.has(definition.path) || definition.path.startsWith('ui.list.')) return [];
      if (!settingOffered(definition, getState().settings)) return [];
      const name = settingName(definition);
      const english = (choice?: string) =>
        inEnglishToo(() => ({
          name: settingName(definition),
          choice,
          category: definition.category,
        }));
      const base = {
        group: 'Settings',
        detail: tr(definition.category),
        aliases: [
          definition.path,
          definition.category,
          ...(definition.section ? [definition.section] : []),
        ],
        when: windowScope,
      };
      const { path } = definition;
      if (definition.kind === 'boolean') {
        const on = current(path) === true;
        const shows = definition.label.startsWith('Show ') && !settingContext(definition);
        const toggle = (value: boolean) =>
          shows
            ? menuCase(
                tr(value ? 'Hide ' + definition.label.slice('Show '.length) : definition.label),
              )
            : value
              ? tr('Turn Off: {name}', { name: settingName(definition) })
              : tr('Turn On: {name}', { name: settingName(definition) });
        const commands: CommandDefinition[] = [
          {
            ...base,
            id: 'setting.' + path,
            ...named(() => toggle(on)),
            icon: on ? 'check' : 'settings',
            setting: { name, value: on, ...english() },
            run: () => changeSetting(path, !on),
          },
        ];
        // this workspace's own, over the general setting
        if (overridable(path)) {
          const here = current(path) === true;
          const inherited = settingValue(inheritedWindowPreferences(getState()), path) === true;
          commands.push({
            ...base,
            id: `setting.${path}@workspace`,
            ...named(() => tr('This workspace: {toggle}', { toggle: toggle(here) })),
            icon: here ? 'check' : 'settings',
            setting: { name, value: here, workspace: true, ...english() },
            aliases: [...base.aliases, 'workspace', 'this workspace', 'override'],
            // back to the general setting when it is the same again
            run: () => setWorkspaceOverride(path, !here === inherited ? undefined : !here),
          });
        }
        return commands;
      }
      if (definition.kind === 'choice') {
        const value = String(current(path));
        return (definition.choices ?? []).map(([choice, label]) => ({
          ...base,
          id: `setting.${path}=${choice}`,
          ...named(() => `${settingName(definition)}: ${tr(label)}`),
          icon: choice === value ? 'check' : 'settings',
          setting: { name, choice: tr(label), current: choice === value, ...english(label) },
          // a custom folder is chosen in Settings, with its folder picker
          run: () =>
            choice === 'custom'
              ? window.viewer.openSettings(path)
              : changeSetting(path, typeof current(path) === 'number' ? Number(choice) : choice),
        }));
      }
      return [
        {
          ...base,
          id: 'setting.' + path,
          ...named(() => tr('Change {name}…', { name: menuCase(settingName(definition)) })),
          icon: 'settings',
          setting: { name, value: shown(definition, current(path)), ...english() },
          run: () => window.viewer.openSettings(path),
        },
      ];
    }),
  ];
}
