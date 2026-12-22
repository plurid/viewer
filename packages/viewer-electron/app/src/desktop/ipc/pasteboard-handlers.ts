import { app, nativeImage, type BrowserWindow, type NativeImage } from 'electron';
import type { ApiHandlers } from './schemas';
import type { FileAccess } from '@/desktop/files/file-access';
import type { Pasteboard } from '@/desktop/native/pasteboard';
import type { Operations } from '@/desktop/operations/operations';
import type { OperationRequest } from '@/domain/contracts';
import { requireAbsoluteLocalPath } from '@/desktop/files/local-path';
import { dragPictureLimits } from '@/domain/files/drag-picture';

type PasteboardHandlers = Pick<
  ApiHandlers,
  | 'clipboardWrite'
  | 'clipboardWriteText'
  | 'clipboardRead'
  | 'clipboardPaste'
  | 'fileDropPaths'
  | 'copyPaths'
  | 'fileDragStart'
>;
interface PasteboardPorts {
  pasteboard: Pick<
    Pasteboard,
    'write' | 'writeText' | 'read' | 'readForPaste' | 'dropped' | 'copyText'
  >;
  operations: Pick<Operations, 'start' | 'createImage'>;
  isAgent(owner: number): boolean;
  recorded?(request: OperationRequest, id: string): Promise<void>;
  fileAccess: Pick<FileAccess, 'require'>;
  window(owner: number): BrowserWindow | undefined;
}

/** The window's picture of what it drags; none when it is not a picture of a card's size. */
function drawnPicture(picture: string | undefined): NativeImage | undefined {
  if (!picture) return undefined;
  const { prefix, scale, pixels } = dragPictureLimits;
  const image = nativeImage.createFromBuffer(Buffer.from(picture.slice(prefix.length), 'base64'), {
    scaleFactor: scale,
  });
  const { width, height } = image.getSize();
  if (image.isEmpty() || Math.max(width, height) * scale > pixels) return undefined;
  return image;
}

/** File objects reach the clipboard or a drag only from granted folders; paths copy as text. */
export function createPasteboardHandlers(ports: PasteboardPorts): PasteboardHandlers {
  return {
    clipboardWrite: ([paths, cut]) => ports.pasteboard.write(paths, cut),
    clipboardWriteText: ([text]) => ports.pasteboard.writeText(text),
    clipboardRead: () => ports.pasteboard.read(),
    clipboardPaste: async ([destination], owner) => {
      requireAbsoluteLocalPath(destination);
      const content = await ports.pasteboard.readForPaste();
      if (!content) return null;
      // This window-wide attribution also covers the person's input while an agent awaits its reply.
      // Agent proposals already refuse Paste in agentCommandID, before renderer dispatch.
      const actor = ports.isAgent(owner) ? 'agent' : 'person';
      if ('png' in content)
        return { id: ports.operations.createImage(destination, content.png, actor), image: true };
      const request: OperationRequest = {
        kind: content.cut ? 'move' : 'copy',
        sources: content.paths,
        destination,
      };
      const id = ports.operations.start(request, actor);
      await ports.recorded?.(request, id);
      return { id, image: false };
    },
    fileDropPaths: ([paths]) => ports.pasteboard.dropped(paths),
    copyPaths: ([paths]) => ports.pasteboard.copyText(paths),
    fileDragStart: async ([paths, picture], owner) => {
      await ports.fileAccess.require(paths);
      const window = ports.window(owner);
      if (!window || window.isDestroyed()) throw new Error('The file view has closed.');
      const [first] = paths;
      if (!first) return;
      // Native file objects carry all selected paths to Finder and other apps.
      const icon = drawnPicture(picture) ?? (await app.getFileIcon(first, { size: 'normal' }));
      window.webContents.startDrag({ file: first, files: paths, icon });
    },
  };
}
