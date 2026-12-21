/**
 * A volume on a server, such as a WebDAV folder Connect to Server mounted, can be ejected from
 * Volumes as a disk can (ADR 0023, package 13). macOS calls a volume ejectable only when a drive
 * holds it, so the kernel's list of mounts says which volumes are on a server.
 */
import { describe, expect, it, vi } from 'vitest';
import { createAccessHandlers } from '../src/desktop/ipc/access-handlers';
import type { NativeSharingMount, NativeVolume } from '../src/desktop/native/macos-files';
import { unmountableVolumes } from '../src/domain/files/volumes';

const volume = (path: string, ejectable = false): NativeVolume => ({
  path,
  name: path.split('/').pop() || 'Macintosh HD',
  total: 0,
  available: 0,
  removable: false,
  ejectable,
  readOnly: false,
});
let volumes: NativeVolume[] = [];
let mounts: NativeSharingMount[] | undefined = [];
const eject = vi.fn(async (_root: string) => {});
vi.mock('../src/desktop/native/macos-files', () => ({
  macFiles: () => ({
    volumes: async () => volumes,
    sharingMounts: () => mounts,
    eject,
    dismissFilePanels: () => {},
  }),
}));

function handlers() {
  const quiesceRoot = vi.fn(async (_root: string) => {});
  const ports = {
    fileAccess: {
      scoped: false,
      list: async () => [],
      revoke: async () => {},
      withBlocked: async (_root: string, work: () => Promise<void>) => work(),
    },
    selections: { revoke: () => {} },
    resources: { affected: async () => [] },
    files: { reset: async () => {} },
    operations: { exclusive: vi.fn() },
    trash: {},
    requireWindow: vi.fn(),
    quiesceRoot,
    refreshIndex: async () => {},
    emit: () => {},
  } as unknown as Parameters<typeof createAccessHandlers>[0];
  return { access: createAccessHandlers(ports), quiesceRoot };
}

describe('volumes on a server', () => {
  it('are ejectable; disks keep what macOS says, and the startup disk never is', () => {
    const listed = unmountableVolumes(
      [
        volume('/'),
        volume('/Volumes/team'),
        volume('/Volumes/Backup'),
        volume('/Volumes/Card', true),
      ],
      [
        { path: '/', local: false },
        { path: '/Volumes/team', local: false },
        { path: '/Volumes/Backup', local: true },
        { path: '/Volumes/Card', local: true },
      ],
    );
    expect(listed.map(({ path, ejectable }) => [path, ejectable])).toEqual([
      ['/', false],
      ['/Volumes/team', true],
      ['/Volumes/Backup', false],
      ['/Volumes/Card', true],
    ]);
    expect(unmountableVolumes([volume('/Volumes/team')], undefined)[0]!.ejectable).toBe(false);
  });

  it.skipIf(process.platform !== 'darwin')(
    'are listed with Eject and ejected through the same quiescing path as a disk',
    async () => {
      volumes = [volume('/'), volume('/Volumes/team')];
      mounts = [
        { path: '/', local: true },
        { path: '/Volumes/team', local: false },
      ];
      const { access, quiesceRoot } = handlers();
      const listed = await access.volumesList([], 1);
      expect(listed.find(({ path }) => path === '/Volumes/team')?.ejectable).toBe(true);
      await access.volumeEject(['/Volumes/team'], 1);
      expect(quiesceRoot).toHaveBeenCalledWith('/Volumes/team');
      expect(eject).toHaveBeenCalledWith('/Volumes/team');
      await expect(access.volumeEject(['/'], 1)).rejects.toThrow('Choose an ejectable volume.');
      mounts = undefined;
      await expect(access.volumeEject(['/Volumes/team'], 1)).rejects.toThrow(
        'Choose an ejectable volume.',
      );
    },
  );
});
