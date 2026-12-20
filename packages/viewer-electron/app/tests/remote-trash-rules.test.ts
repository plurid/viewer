/**
 * The rules of a server's Trash (ADR 0023): where it may be, when its folders are safe, what its
 * records say and how Undo knows an item is still what was moved.
 */
import { describe, expect, it } from 'vitest';
import {
  holdsServerTrash,
  parseTrashInfo,
  proofMatches,
  safeTrashFolder,
  serverItemKind,
  serverTrashOrphan,
  serverTrashPlaces,
  serverTrashRefusal,
  trashInfo,
  trashName,
} from '../src/domain/remote/trash';
import type { TrashProof } from '../src/domain/remote/trash';

const folder = 0o040000;

describe('where a server’s Trash may be', () => {
  it('is the freedesktop home Trash, then Viewer’s own folder in the home', () => {
    expect(serverTrashPlaces('/home/ana')).toEqual([
      {
        root: '/home/ana/.local/share/Trash',
        files: '/home/ana/.local/share/Trash/files',
        info: '/home/ana/.local/share/Trash/info',
        parent: '/home/ana/.local/share',
      },
      {
        root: '/home/ana/.viewer-trash',
        files: '/home/ana/.viewer-trash/files',
        info: '/home/ana/.viewer-trash/info',
        parent: '/home/ana',
      },
    ]);
    expect(serverTrashPlaces('/').map((place) => [place.root, place.parent])).toEqual([
      ['/.local/share/Trash', '/.local/share'],
      ['/.viewer-trash', '/'],
    ]);
  });
});

describe('a folder that holds the Trash', () => {
  it('is a Trash place or any folder above one, by whole names', () => {
    for (const held of [
      '/home/ana/.local/share/Trash',
      '/home/ana/.local/share',
      '/home/ana/.local',
      '/home/ana/.viewer-trash',
      '/home/ana',
      '/home',
      '/',
    ])
      expect(holdsServerTrash(held, '/home/ana'), held).toBe(true);
    for (const free of [
      '/home/ana/.local/share/Trash/files/a.txt',
      '/home/ana/.local/share/Trashed',
      '/home/ana/.loc',
      '/home/an',
      '/home/ana/.viewer-trash-old',
      '/srv/site',
    ])
      expect(holdsServerTrash(free, '/home/ana'), free).toBe(false);
  });

  it('is the root itself for an account whose home is the root', () => {
    expect(holdsServerTrash('/', '/')).toBe(true);
    expect(holdsServerTrash('/.local', '/')).toBe(true);
    expect(holdsServerTrash('/srv', '/')).toBe(false);
  });
});

describe('a safe Trash folder', () => {
  it('is a real folder of the account’s own that no one else can write to', () => {
    expect(safeTrashFolder({ permissions: folder | 0o700, uid: 501 }, 501, false)).toBe(true);
    expect(safeTrashFolder({ permissions: folder | 0o755, uid: 501 }, 501, false)).toBe(true);
    expect(safeTrashFolder({ permissions: folder | 0o775, uid: 501 }, 501, false)).toBe(false);
    expect(safeTrashFolder({ permissions: folder | 0o757, uid: 501 }, 501, false)).toBe(false);
    expect(safeTrashFolder({ permissions: folder | 0o700, uid: 502 }, 501, false)).toBe(false);
    // uid 0 is an account like another: unknown is what is refused
    expect(safeTrashFolder({ permissions: folder | 0o700, uid: 0 }, 0, false)).toBe(true);
    expect(safeTrashFolder({ permissions: folder | 0o700 }, 501, false)).toBe(false);
    expect(safeTrashFolder({ permissions: folder | 0o700, uid: 501 }, undefined, false)).toBe(
      false,
    );
    expect(safeTrashFolder({ uid: 501 }, 501, false)).toBe(false);
  });

  it('is not a link, a file or anything else', () => {
    expect(safeTrashFolder({ permissions: 0o120777, uid: 501 }, 501, false)).toBe(false);
    expect(safeTrashFolder({ permissions: 0o100700, uid: 501 }, 501, false)).toBe(false);
    expect(serverItemKind(0o120777)).toBe('link');
    expect(serverItemKind(0o100644)).toBe('file');
    expect(serverItemKind(0o040755)).toBe('directory');
    expect(serverItemKind(0o010600)).toBe('other');
    expect(serverItemKind(undefined)).toBeUndefined();
  });

  it('is closed to everyone else when it is the Trash’s root', () => {
    expect(safeTrashFolder({ permissions: folder | 0o700, uid: 501 }, 501, true)).toBe(true);
    expect(safeTrashFolder({ permissions: folder | 0o755, uid: 501 }, 501, true)).toBe(false);
    expect(safeTrashFolder({ permissions: folder | 0o750, uid: 501 }, 501, true)).toBe(false);
    expect(safeTrashFolder({ permissions: folder | 0o500, uid: 501 }, 501, true)).toBe(false);
  });
});

describe('a Trash record', () => {
  it('holds the absolute path, percent-encoded, and the time in UTC', () => {
    expect(trashInfo('/srv/site/Raport final ș 100%.txt', new Date('2026-12-20T09:08:07Z'))).toBe(
      '[Trash Info]\nPath=/srv/site/Raport%20final%20%C8%99%20100%25.txt\nDeletionDate=2026-12-20T09:08:07\n',
    );
    expect(trashInfo('/a/b-c_d.e~f', new Date('2027-01-02T03:04:05Z'))).toBe(
      '[Trash Info]\nPath=/a/b-c_d.e~f\nDeletionDate=2027-01-02T03:04:05\n',
    );
    // a line break in a name cannot start a line of the record
    expect(trashInfo('/a/x\nPath=/etc', new Date(0))).toContain('Path=/a/x%0APath%3D/etc\n');
  });

  it('reads back what it wrote, and another program’s record', () => {
    const original = '/srv/site/Raport final ș 100%.txt';
    expect(parseTrashInfo(trashInfo(original, new Date('2026-12-20T09:08:07Z')))).toEqual({
      path: original,
      deleted: '2026-12-20T09:08:07',
    });
    expect(
      parseTrashInfo(
        '\n[Trash Info]\r\nDeletionDate=2020-01-01T00:00:00\r\nPath=/home/ana/a%20b\r\n',
      ),
    ).toEqual({ path: '/home/ana/a b', deleted: '2020-01-01T00:00:00' });
    expect(parseTrashInfo('[Trash Info]\nPath=/home/ana/a\nDeletionDate=yesterday\n')).toEqual({
      path: '/home/ana/a',
    });
    // the first Path line is the record's
    expect(parseTrashInfo('[Trash Info]\nPath=/a/one\nPath=/a/two\n')?.path).toBe('/a/one');
  });

  it('is nothing without a group line or an absolute path Viewer can name', () => {
    for (const text of [
      '',
      'Path=/home/ana/a\n',
      '[Desktop Entry]\nPath=/home/ana/a\n',
      '[Trash Info]\n',
      '[Trash Info]\nPath=\n',
      '[Trash Info]\nPath=relative/a\n',
      '[Trash Info]\nPath=/home/ana/../../etc/passwd\n',
      '[Trash Info]\nPath=/home/ana/./a\n',
      '[Trash Info]\nPath=/home/ana/a/\n',
      '[Trash Info]\nPath=/home/ana/%00\n',
      '[Trash Info]\nPath=/home/ana/%E0%A4%A\n',
      '[Trash Info]\nPath=/' + 'a'.repeat(5000) + '\n',
    ])
      expect(parseTrashInfo(text), JSON.stringify(text)).toBeUndefined();
  });
});

describe('an item’s name in the Trash', () => {
  it('is its own, then its own with .2, .3 and so on', () => {
    expect(trashName('notes.txt', 0)).toBe('notes.txt');
    expect(trashName('notes.txt', 1)).toBe('notes.txt.2');
    expect(trashName('notes.txt', 2)).toBe('notes.txt.3');
    expect(trashName('notes.txt', 999)).toBe('notes.txt.1000');
  });

  it('is cut at a whole character when its record’s name would not fit', () => {
    const long = 'ș'.repeat(127) + '.txt';
    const name = trashName(long, 999);
    expect(new TextEncoder().encode(name + '.trashinfo').length).toBeLessThanOrEqual(255);
    expect(name.startsWith('ș'.repeat(100))).toBe(true);
    expect(name.endsWith('.1000')).toBe(true);
    expect(name).not.toContain('\uFFFD');
    const fits = 'a'.repeat(240);
    expect(trashName(fits, 0)).toBe(fits);
    expect(trashName('a'.repeat(241), 0)).toBe(fits);
  });
});

describe('what a person reads when an item stays', () => {
  it('names the item, the reason and that nothing was removed', () => {
    expect(serverTrashRefusal('notes.txt', 'The server’s disk is full.')).toBe(
      'Viewer can’t move “notes.txt” to the server’s Trash. The server’s disk is full. Nothing was removed.',
    );
    expect(
      serverTrashOrphan(
        'notes.txt',
        'The server would not move it: Failure.',
        '/home/ana/.viewer-trash/info/notes.txt.trashinfo',
      ),
    ).toBe(
      'Viewer can’t move “notes.txt” to the server’s Trash. The server would not move it: Failure. Nothing was removed. The Trash record written for it stays at /home/ana/.viewer-trash/info/notes.txt.trashinfo.',
    );
  });
});

describe('the proof Undo checks', () => {
  const proof = (): TrashProof => ({
    complete: true,
    entries: [
      { path: '', kind: 'directory', permissions: 0o040755, mtime: 100 },
      { path: 'a.txt', kind: 'file', permissions: 0o100644, mtime: 200, size: '12' },
      { path: 'link', kind: 'link', permissions: 0o120777, mtime: 300, target: '../a' },
      { path: 'sub', kind: 'directory', permissions: 0o040700, mtime: 400 },
    ],
  });
  const changed = (index: number, change: object): TrashProof => {
    const next = proof();
    next.entries[index] = { ...next.entries[index]!, ...change };
    return next;
  };

  it('matches the same items in any order', () => {
    expect(proofMatches(proof(), proof())).toBe(true);
    expect(proofMatches(proof(), { ...proof(), entries: proof().entries.reverse() })).toBe(true);
  });

  it('does not compare the moved folder’s own date, which a new parent may change', () => {
    expect(proofMatches(proof(), changed(0, { mtime: 999 }))).toBe(true);
    // a moved file's date does count
    const file: TrashProof = {
      complete: true,
      entries: [{ path: '', kind: 'file', permissions: 0o100644, mtime: 5, size: '1' }],
    };
    expect(
      proofMatches(file, { complete: true, entries: [{ ...file.entries[0]!, mtime: 6 }] }),
    ).toBe(false);
  });

  it.each([
    ['a file’s size', 1, { size: '13' }],
    ['a file’s date', 1, { mtime: 201 }],
    ['a file’s permissions', 1, { permissions: 0o100600 }],
    ['a file that became a folder', 1, { kind: 'directory' }],
    ['a link’s target', 2, { target: '../b' }],
    ['a folder’s date inside', 3, { mtime: 401 }],
    ['a folder’s permissions', 0, { permissions: 0o040700 }],
    ['a name', 1, { path: 'b.txt' }],
  ])('fails on %s', (_what, index, change) => {
    expect(proofMatches(proof(), changed(index, change))).toBe(false);
  });

  it('fails when an item was added or removed, or the proofs cover different amounts', () => {
    const more = proof();
    more.entries.push({ path: 'new', kind: 'file', permissions: 0o100644, mtime: 1, size: '0' });
    expect(proofMatches(proof(), more)).toBe(false);
    const fewer = proof();
    fewer.entries.pop();
    expect(proofMatches(proof(), fewer)).toBe(false);
    expect(proofMatches(proof(), { ...proof(), complete: false })).toBe(false);
  });

  it('does not let a link’s date or size decide', () => {
    expect(proofMatches(proof(), changed(2, { mtime: 301 }))).toBe(true);
  });
});
