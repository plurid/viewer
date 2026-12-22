import { tr } from '@/domain/language/text';
import { builtInProfiles, profilePaths, type SettingProfile } from '@/domain/preferences/profiles';
import type { JSONValue } from '@/domain/workspaces/project';
import { getState, receiveSettings } from '@/renderer/state/store';
import { report, savePatch } from '@/renderer/state/core';
import {
  effectiveWindowLook,
  effectiveWindowPreferences,
  effectiveWindowSettings,
} from '@/renderer/state/effective-ui';
import { presentationProfiles } from '@/domain/preferences/presentation/resolver';
import type { CommandDefinition } from '@/renderer/commands/registry';
import type { WindowScopes } from './scope';
import { changeSetting, settingNow } from './settings';
import { builtInTheme } from '@/domain/preferences/themes';
import { stopTour } from '@/renderer/workspace/tour';
import { slugID } from '@/domain/ids';

const profiles = () => presentationProfiles(getState().settings.settings.profiles);
/** Selects a window-local overlay; canonical configuration remains untouched. */
export async function applyProfile(profile: SettingProfile): Promise<void> {
  if (!profiles().some((item) => item.id === profile.id))
    throw new Error(tr('The profile “{id}” was deleted.', { id: profile.id }));
  stopTour();
  savePatch({ profile: { id: profile.id, previous: {} } });
  const issues = effectiveWindowPreferences(getState()).diagnostics;
  if (issues.length) report(new Error(issues.map((issue) => issue.message).join(' ')));
}
/** Back to what was there before the first profile. */
async function leaveProfile(): Promise<void> {
  const active = getState().saved.profile;
  if (!active) return;
  savePatch({ profile: undefined });
  stopTour();
}
/** The current values of what a profile holds, as a new profile. */
export function captureProfile(name: string): SettingProfile {
  const taken = getState().settings.settings.profiles.map((profile) => profile.id);
  return {
    id: slugID(name, 'profile', taken),
    name,
    values: Object.fromEntries(
      profilePaths.map((path) => [path, (settingNow(path) ?? null) as JSONValue]),
    ),
  };
}
export async function saveProfile(profile: SettingProfile): Promise<void> {
  receiveSettings(
    await window.viewer.settingsPatch(
      [{ path: 'settings.profiles', value: [...getState().settings.settings.profiles, profile] }],
      getState().settings.revision,
    ),
  );
}
/**
 * Setting profiles: Profile: Focus, Present, Full or one's own; Leave profile; Focus mode
 * (⇧⌘F) toggles Focus; Save profile as… keeps the current chrome and look.
 */
export function profileCommands({
  actions,
  state,
  windowScope,
}: WindowScopes): CommandDefinition[] {
  const active = state.saved.profile;
  const look = effectiveWindowLook(state);
  const settings = effectiveWindowSettings(state);
  const name = active && profiles().find((profile) => profile.id === active.id)?.name;
  const focus = builtInProfiles.find((profile) => profile.id === 'focus')!;
  return [
    {
      id: 'focus-mode',
      label: () => (active?.id === 'focus' ? tr('Leave Focus Mode') : tr('Focus Mode')),
      group: 'View',
      icon: 'eye',
      shortcut: '⇧⌘F',
      aliases: ['focus', 'zen', 'distraction free', 'hide chrome'],
      when: windowScope,
      run: () => (active?.id === 'focus' ? leaveProfile() : applyProfile(focus)),
    },
    ...profiles().map((profile): CommandDefinition => ({
      id: `profile.${profile.id}`,
      label: () => tr('Profile: {name}', { name: tr(profile.name) }),
      group: 'View',
      icon: active?.id === profile.id ? 'check' : 'settings',
      aliases: ['profile', 'mode', profile.name],
      when: windowScope,
      run: async () => {
        await applyProfile(profile);
        if (profile.id === 'present') await actions.workspace.present();
      },
    })),
    {
      id: 'profile-restore',
      label: () => (name ? tr('Leave Profile {name}', { name }) : tr('Leave Profile')),
      group: 'View',
      icon: 'restore',
      aliases: ['profile', 'restore', 'back'],
      when: (context) => windowScope(context) && !!active,
      run: leaveProfile,
    },
    // a theme for the appearance in use
    ...[builtInTheme(look), ...state.settings.settings.themes]
      .filter((theme) => theme.look === look)
      .map((theme): CommandDefinition => {
        const chosen = (settings.theme[look] || builtInTheme(look).id) === theme.id;
        return {
          id: `theme.${theme.id}`,
          label: () => tr('Theme: {name}', { name: theme.name }),
          group: 'View',
          icon: chosen ? 'check' : 'sun',
          // eslint-disable-next-line no-restricted-syntax -- British spelling finds it too
          aliases: ['theme', 'colours', 'colors', theme.name],
          when: windowScope,
          run: () =>
            changeSetting(
              `settings.theme.${look}`,
              theme.id === builtInTheme(look).id ? '' : theme.id,
            ),
        };
      }),
    {
      id: 'profile-save-as',
      label: 'Save Profile As…',
      group: 'View',
      icon: 'star',
      aliases: ['profile', 'save settings', 'preset'],
      when: windowScope,
      run: () => actions.profileDialog(),
    },
  ];
}
