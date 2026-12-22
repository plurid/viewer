import { tr } from '@/domain/language/text';
import type { UnsavedWork } from '@/domain/editing/unsaved-work';
import type { BrowserWindow } from 'electron';
import path from 'node:path';
import type { DesktopEvent } from '@/domain/contracts';
import { errorMessage } from '@/domain/errors';
import type { ApiHandlers } from './schemas';
import type { FileAccess } from '@/desktop/files/file-access';
import type { Resources } from '@/desktop/previews/resources';
import type { TextFiles } from '@/desktop/editing/text-files';
import type { TextBuffers } from '@/desktop/editing/text-buffers';
import { showViewerMessage } from '@/desktop/native/native-confirmation';
import { saveDialog } from '@/desktop/native/dialogs';

type EditingHandlers = Pick<
  ApiHandlers,
  | 'textEdit'
  | 'textOpen'
  | 'textSave'
  | 'textSaveAs'
  | 'textEditEnd'
  | 'textPrompt'
  | 'unsavedWork'
  | 'bufferList'
  | 'bufferRead'
  | 'bufferWrite'
  | 'bufferDiscard'
>;
interface EditingPorts {
  home: string;
  resources: Resources;
  fileAccess: FileAccess;
  texts: TextFiles;
  buffers: TextBuffers;
  rememberedBuffers?(): Promise<string[]>;
  window(sender: number): BrowserWindow | undefined;
  /** The PDFs a window has filled in and not saved, for closing it and for Quit to ask about. */
  unsaved: Map<number, readonly UnsavedWork[]>;
  emit(event: DesktopEvent): void;
}

/** Text dialogs, grants, saves and recovery buffers share this handler group. */
export function createEditingHandlers(ports: EditingPorts): EditingHandlers {
  return {
    textEdit: (args, senderID) => {
      const command = args[0];
      ports.window(senderID)!.webContents[command]();
      return;
    },
    textOpen: async (args, owner) => {
      let file: string;
      try {
        file = ports.resources.editableFile(args[0], owner);
      } catch (error) {
        return { editable: false, reason: errorMessage(error) };
      }
      return ports.texts.open(file);
    },
    textSave: (args) => ports.texts.save(args[0], args[1], args[2], args[3], args[4]),
    textSaveAs: async (args, senderID) => {
      const [text, name, session] = args;
      const window = ports.window(senderID);
      const options = {
        title: tr('Save As'),
        // `:w path` opens the dialog there; a name alone starts on the Desktop
        defaultPath: path.isAbsolute(name)
          ? path.normalize(name)
          : path.join(ports.home, 'Desktop', path.basename(name)),
        securityScopedBookmarks: ports.fileAccess.scoped,
      };
      const { canceled, filePath, bookmark } = await saveDialog(window, options, true);
      if (canceled || !filePath) return null;
      await ports.fileAccess.allowOnce(filePath, bookmark);
      await ports.fileAccess.require([filePath]);
      const version = await ports.texts.saveAs(filePath, text, session);
      ports.emit({ type: 'folder-changed', path: path.dirname(filePath) });
      return { file: filePath, version };
    },
    textEditEnd: (args) => ports.texts.end(args[0]),
    textPrompt: async (args, senderID) => {
      const [kind, name] = args;
      const window = ports.window(senderID);
      if (kind === 'revert')
        return (
          await showViewerMessage(
            window,
            {
              title: tr('Revert changes?'),
              message: tr('Revert “{name}” to the saved version?', { name }),
              detail: tr('Your unsaved edits are discarded. The saved file is not changed.'),
              buttons: [tr('Cancel'), tr('Revert')],
              defaultId: 0,
              cancelId: 0,
            },
            1,
          )
        ).response === 1
          ? 'discard'
          : 'cancel';
      const { question, detail, save } = {
        form: {
          question: tr('Save a filled copy of “{name}”?', { name }),
          detail: tr(
            'If you don’t save it, what you filled in is discarded. The PDF itself is not changed.',
          ),
          save: tr('Save Copy'),
        },
        subtitles: {
          question: tr('Save the subtitles of “{name}”?', { name }),
          detail: tr('If you don’t save them, they are discarded. The recording is not changed.'),
          save: tr('Save…'),
        },
        close: {
          question: tr('Save changes to “{name}”?', { name }),
          detail: tr('If you don’t save, your changes are discarded.'),
          save: tr('Save'),
        },
      }[kind];
      const { response: choice } = await showViewerMessage(
        window,
        {
          // the question once: a message that matches its title shows only as the title
          title: question,
          message: question,
          detail,
          buttons: [save, tr('Don’t Save'), tr('Cancel')],
          defaultId: 0,
          cancelId: 2,
        },
        1,
      );
      return (['save', 'discard', 'cancel'] as const)[choice] ?? 'cancel';
    },
    unsavedWork: ([work], senderID) => {
      if (work.length) ports.unsaved.set(senderID, work);
      else ports.unsaved.delete(senderID);
    },
    bufferList: async () => ({
      buffers: await ports.buffers.list(),
      problems: ports.buffers.problems(),
      remembered: await ports.rememberedBuffers?.(),
    }),
    bufferRead: (args) => ports.buffers.read(args[0]),
    bufferWrite: (args) => ports.buffers.write(args[0]),
    bufferDiscard: (args) => ports.buffers.discard(args[0]),
  };
}
