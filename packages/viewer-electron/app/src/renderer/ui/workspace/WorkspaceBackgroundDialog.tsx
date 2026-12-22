import { tr } from '@/domain/language/text';
import { workspaceLookPaths } from '@/domain/preferences/overrides';
import { settingCatalog, settingValue } from '@/domain/preferences/catalog';
import { activeWorkspace, changeWorkspace, useViewer } from '@/renderer/state/store';
import { presentationProfiles } from '@/domain/preferences/presentation/resolver';
import { effectiveWindowLook, inheritedWindowPreferences } from '@/renderer/state/effective-ui';
import { setWorkspaceOverride, setWorkspaceSpaceColor } from '@/renderer/state/workspaces';
import { looks } from '@/renderer/workspace/look';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { ColorField } from '@/renderer/ui/ColorField';
import { Dialog } from '@/renderer/ui/primitives';

/**
 * A WORKSPACE'S LOOK: its space colour and its own chrome over the general settings:
 * each toggle General, On or Off. Changes show at once.
 */
export function WorkspaceBackgroundDialog({ onClose }: { onClose(): void }) {
  const workspace = useViewer(activeWorkspace);
  const look = useViewer(effectiveWindowLook);
  const inherited = useViewer(inheritedWindowPreferences);
  const explicit = useViewer((state) => state.saved.profile?.id);
  const profiles = useViewer((state) => state.settings.settings.profiles);
  const general = inherited.ui.space.color;
  const inheritLabel = explicit || workspace.profileID ? tr('Profile default') : tr('General');
  const catalog = presentationProfiles(profiles);
  const missing =
    workspace.profileID && !catalog.some((profile) => profile.id === workspace.profileID);
  const toggles = workspaceLookPaths.flatMap((path) => {
    const definition = settingCatalog.find((item) => item.path === path && item.kind === 'boolean');
    return definition ? [definition] : [];
  });
  return (
    <Dialog title={tr('Workspace Look')} onClose={onClose} className="workspace-background-dialog">
      <div className="workspace-look">
        <div className="workspace-look-row">
          <span className="workspace-look-label">{tr('Default profile')}</span>
          <ChoiceButton
            label={tr('Workspace default profile')}
            value={workspace.profileID ?? ''}
            choices={[
              { value: '', label: tr('General') },
              ...catalog.map((profile) => ({
                value: profile.id,
                label: profile.name,
              })),
              ...(missing
                ? [
                    {
                      value: workspace.profileID!,
                      label: tr('Missing profile ({profileID})', {
                        profileID: workspace.profileID,
                      }),
                    },
                  ]
                : []),
            ]}
            onChoose={(profileID) =>
              changeWorkspace((space) => ({ ...space, profileID: profileID || undefined }))
            }
          />
        </div>
        {missing && (
          <p role="status">
            {tr('The saved default profile was deleted. Choose another profile or General.')}
          </p>
        )}
        <span className="workspace-look-label">{tr('Background')}</span>
        <ColorField
          label={tr('Workspace background')}
          value={workspace.spaceColor ?? ''}
          look={look}
          automatic={inheritLabel}
          automaticColor={general || looks[look].space}
          onChange={setWorkspaceSpaceColor}
        />
        {toggles.map((definition) => {
          const own = workspace.overrides?.[definition.path as (typeof workspaceLookPaths)[number]];
          const generalOn = settingValue(inherited, definition.path) === true;
          return (
            <div className="workspace-look-row" key={definition.path}>
              <span className="workspace-look-label">{tr(definition.label)}</span>
              <ChoiceButton
                label={tr(definition.label)}
                value={own === undefined ? 'general' : own ? 'on' : 'off'}
                choices={[
                  {
                    value: 'general',
                    label: generalOn
                      ? tr('{choice} (on)', { choice: inheritLabel })
                      : tr('{choice} (off)', { choice: inheritLabel }),
                  },
                  { value: 'on', label: tr('On') },
                  { value: 'off', label: tr('Off') },
                ]}
                onChoose={(value) =>
                  setWorkspaceOverride(
                    definition.path,
                    value === 'general' ? undefined : value === 'on',
                  )
                }
              />
            </div>
          );
        })}
      </div>
      <footer>
        <button className="primary" data-autofocus onClick={onClose}>
          {tr('Done')}
        </button>
      </footer>
    </Dialog>
  );
}
