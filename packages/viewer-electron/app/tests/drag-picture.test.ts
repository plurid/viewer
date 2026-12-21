import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPasteboardHandlers } from '../src/desktop/ipc/pasteboard-handlers';
import { dragPicture, dragPictureLimits } from '../src/domain/files/drag-picture';

const electron = vi.hoisted(() => ({
  size: { width: 800, height: 60 },
  empty: false,
  getFileIcon: vi.fn(async () => 'the file’s icon'),
  createFromBuffer: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { getFileIcon: electron.getFileIcon },
  nativeImage: { createFromBuffer: electron.createFromBuffer },
}));

const png = dragPictureLimits.prefix + Buffer.from('a card').toString('base64');
const startDrag = vi.fn();

/** Starts the system's drag of two files with a picture, and gives what it was started with. */
async function drag(picture?: string) {
  const handlers = createPasteboardHandlers({
    fileAccess: { require: vi.fn(async () => {}) },
    window: () => ({ isDestroyed: () => false, webContents: { startDrag } }),
  } as unknown as Parameters<typeof createPasteboardHandlers>[0]);
  await handlers.fileDragStart([['/Users/al/a.txt', '/Users/al/b.txt'], picture], 1);
  return startDrag.mock.lastCall?.[0] as { files: string[]; icon: unknown };
}

beforeEach(() => {
  vi.clearAllMocks();
  electron.size = { width: 800, height: 60 };
  electron.empty = false;
  electron.createFromBuffer.mockImplementation((bytes: Buffer) => ({
    drawn: bytes.toString(),
    isEmpty: () => electron.empty,
    getSize: () => electron.size,
  }));
});

describe('the picture of a drag of this Mac’s files', () => {
  it('is the card the window drew', async () => {
    const started = await drag(png);
    expect(started.files).toEqual(['/Users/al/a.txt', '/Users/al/b.txt']);
    expect(started.icon).toMatchObject({ drawn: 'a card' });
    expect(electron.createFromBuffer).toHaveBeenCalledWith(expect.any(Buffer), { scaleFactor: 2 });
    expect(electron.getFileIcon).not.toHaveBeenCalled();
  });

  it('is the file’s icon without a card, or with one that is no picture of a card', async () => {
    expect((await drag()).icon).toBe('the file’s icon');
    electron.empty = true;
    expect((await drag(png)).icon).toBe('the file’s icon');
    electron.empty = false;
    electron.size = { width: 4000, height: 60 };
    expect((await drag(png)).icon).toBe('the file’s icon');
  });

  it('is taken only as a small PNG', () => {
    expect(dragPicture.safeParse(png).success).toBe(true);
    for (const refused of [
      '',
      'data:image/svg+xml;base64,PHN2Zz4=',
      'https://example.com/card.png',
      dragPictureLimits.prefix,
      `${png}\n`,
      dragPictureLimits.prefix + 'A'.repeat(dragPictureLimits.characters),
    ])
      expect(dragPicture.safeParse(refused).success, refused.slice(0, 40)).toBe(false);
  });
});
