// Pure folder presentation: safe to use during bootstrap and configuration updates.
import type { FolderPane, UIPreferences, Workspace, Look } from '../../domain/contracts';
import type { ApplicationSettings } from '../../domain/services';
import {
  panePresentation,
  resolveFolderPresentation,
  type FolderPresentation,
} from '../../domain/preferences/folder-presentation';
import { resolveWindowPreferences } from '../../domain/preferences/presentation/resolver';
import { hasRemoteLocationScheme } from '../../domain/remote/location';

interface PresentationOptions {
  profileID?: string;
  systemLook?: Look;
}

export function scopedPresentation(
  path: string,
  settings: ApplicationSettings,
  ui: UIPreferences,
  space: Workspace,
  options: PresentationOptions = {},
): FolderPresentation {
  const effective = resolveWindowPreferences({
    settings,
    ui,
    workspace: space,
    profileID: options.profileID,
    systemLook: options.systemLook ?? 'dark',
  });
  settings = effective.settings;
  ui = effective.ui;
  const override = space.project?.folders[path];
  return resolveFolderPresentation(
    path,
    override
      ? {
          ...settings,
          folders: {
            ...settings.folders,
            [path]: {
              ...settings.folders[path],
              ...override,
              ...(override.list
                ? {
                    list: {
                      ...settings.folders[path]?.list,
                      ...override.list,
                      visible: {
                        ...settings.folders[path]?.list?.visible,
                        ...override.list.visible,
                      },
                      widths: { ...settings.folders[path]?.list?.widths, ...override.list.widths },
                    },
                  }
                : {}),
            },
          },
        }
      : settings,
    ui,
  );
}

/**
 * What the settings say of a folder plane's view. Nothing for a folder on a server: its view is its
 * plane's own, since folder settings name folders on this Mac only.
 */
export function scopedPanePresentation(
  pane: FolderPane,
  settings: ApplicationSettings,
  ui: UIPreferences,
  space: Workspace,
  options: PresentationOptions = {},
): Partial<ReturnType<typeof panePresentation>> {
  if (hasRemoteLocationScheme(pane.path)) {
    return {};
  }
  return panePresentation(scopedPresentation(pane.path, settings, ui, space, options));
}
