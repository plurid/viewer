import { tr } from '@/domain/language/text';
import { BrowserWindow, shell } from 'electron';
import { showViewerMessage } from '@/desktop/native/native-confirmation';
import path from 'node:path';
import { browserAddress } from '@/domain/previews/browser';
import { updateFeedConfiguration } from '@/desktop/release';
import { installedRelease } from '@/desktop/windows/about';
import { Updates } from './updates';
import type { UpdateNotice } from './updates';

async function presentNotice(notice: UpdateNotice): Promise<boolean | undefined> {
  const options = {
    type: 'info' as const,
    message: notice.message,
    detail: notice.detail,
    buttons: notice.download ? [tr('Download'), tr('Later')] : ['OK'],
    defaultId: 0,
    cancelId: notice.download ? 1 : 0,
  };
  const parent = BrowserWindow.getFocusedWindow();
  const reply = await showViewerMessage(parent ?? undefined, options);
  if ('interrupted' in reply && reply.interrupted) return;
  if (reply.response === options.cancelId && parent?.isDestroyed()) return;
  return !!notice.download && reply.response === 0;
}

/** The address check of a browser plane's external open, limited to https. */
async function openDownload(url: string): Promise<void> {
  const address = new URL(browserAddress(url));
  if (address.protocol !== 'https:')
    throw new Error('Viewer opens update downloads only from https addresses.');
  await shell.openExternal(address.href);
}

/** Updates for this copy of Viewer; its record stays in `dataPath`. */
export function applicationUpdates(dataPath: string, checkAtLaunch: () => boolean): Updates {
  return new Updates(path.join(dataPath, 'updates-v1.json'), {
    configuration: updateFeedConfiguration,
    store: !!process.mas,
    installed: installedRelease(),
    systemVersion: () => process.getSystemVersion(),
    checkAtLaunch,
    present: presentNotice,
    open: openDownload,
  });
}
