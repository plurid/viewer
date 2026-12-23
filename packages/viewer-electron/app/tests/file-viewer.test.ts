import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { FileViewer, memoryFileViewer, viewerBundleID } from '@/desktop/native/file-viewer';

const mail = '/System/Applications/Mail.app/Contents/MacOS/Mail';
const finder = '/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder';

describe('Show in Finder from other apps', () => {
  it('is Finder’s until the person gives it to Viewer, and goes back', () => {
    const viewer = new FileViewer(memoryFileViewer());
    expect(viewer.status()).toEqual({ available: true, active: false });
    expect(viewer.shows(mail)).toBe(false);
    expect(viewer.set(true)).toEqual({ available: true, active: true });
    expect(viewer.shows(mail)).toBe(true);
    expect(viewer.set(false)).toEqual({ available: true, active: false });
    expect(viewer.shows(mail)).toBe(false);
  });

  it('still opens a file from Finder, the Dock, a finished command or its own Shortcuts action', () => {
    const viewer = new FileViewer(memoryFileViewer());
    viewer.set(true);
    for (const sender of [
      finder,
      '/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock',
      '/Applications/Viewer.app/Contents/Extensions/ViewerActions.appex/Contents/MacOS/ViewerActions',
      null,
      undefined,
    ])
      expect(viewer.shows(sender)).toBe(false);
  });

  it('names another file manager that has it, and never takes it back from one when turned off', () => {
    let chosen: string | null = 'com.example.manager';
    const change = vi.fn((bundleID: string | null) => {
      chosen = bundleID;
      return true;
    });
    const viewer = new FileViewer({ current: () => chosen, change });
    expect(viewer.status()).toEqual({
      available: true,
      active: false,
      other: 'com.example.manager',
    });
    viewer.set(false);
    expect(change).not.toHaveBeenCalled();
    viewer.set(true);
    expect(chosen).toBe(viewerBundleID);
  });

  it('says so when macOS keeps the old choice', () => {
    const refused = new FileViewer({ current: () => null, change: () => false });
    expect(() => refused.set(true)).toThrow('did not save');
    const ignored = new FileViewer({ current: () => null, change: () => true });
    expect(() => ignored.set(true)).toThrow('did not save');
  });

  it('is out of reach without a port, as in the App Store build', () => {
    const viewer = new FileViewer(undefined);
    expect(viewer.status()).toEqual({ available: false, active: false });
    expect(viewer.shows(mail)).toBe(false);
    expect(() => viewer.set(true)).toThrow('This build');
  });

  it('uses the bundle ID Viewer is packaged with', () => {
    expect(readFileSync('forge.config.ts', 'utf8')).toContain(`'${viewerBundleID}'`);
  });
});
