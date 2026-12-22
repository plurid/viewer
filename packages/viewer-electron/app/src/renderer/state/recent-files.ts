// The files the person opened or saved in Viewer: kept on this Mac, never told to an agent.
import { tr } from '@/domain/language/text';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { baseName } from '@/domain/workspaces/planes';
import { errorMessage } from '@/domain/errors';
import { maximumRecentFiles, remembersFile, withRecentFile } from '@/domain/files/recent-files';
import { currentAgentDispatch } from '@/renderer/app/agent-dispatch';
import { announce, getState, savePatch } from './core';

export function rememberFile(path: string): void {
  // what an agent opens is its own work, not the person's
  if (currentAgentDispatch() || !remembersFile(path)) return;
  const files = getState().saved.recentFiles ?? [];
  if (files[0] !== path) savePatch({ recentFiles: withRecentFile(files, path) });
}

export function forgetFile(path: string): void {
  const files = getState().saved.recentFiles ?? [];
  if (files.includes(path)) savePatch({ recentFiles: files.filter((file) => file !== path) });
}

export function clearRecentFiles(): void {
  const files = getState().saved.recentFiles ?? [];
  if (!files.length) return;
  savePatch({ recentFiles: [] });
  announce(tr('Recent Files cleared.'), async () => {
    const since = getState().saved.recentFiles ?? [];
    savePatch({ recentFiles: [...new Set([...since, ...files])].slice(0, maximumRecentFiles) });
  });
}

/** Opens a file in its own app, and remembers it. */
export async function openInApp(path: string): Promise<void> {
  await window.viewer.openExternal(path);
  rememberFile(path);
}

/** Opens a remembered file; one that is gone leaves the list, and says so. */
export async function openRecentFile(
  workspace: Pick<WorkspaceController, 'openPath'>,
  path: string,
  target?: Parameters<WorkspaceController['openPath']>[1],
): Promise<void> {
  try {
    await window.viewer.stat(path);
  } catch (error) {
    const code = (error as { code?: string }).code ?? '';
    const gone =
      ['ENOENT', 'ENOTDIR'].includes(code) || /^(?:ENOENT|ENOTDIR)/.test(errorMessage(error));
    if (!gone) throw error;
    forgetFile(path);
    announce(
      tr('“{baseName}” was moved or deleted. It is no longer in Recent Files.', {
        baseName: baseName(path),
      }),
    );
    return;
  }
  await workspace.openPath(path, target);
  rememberFile(path);
}
