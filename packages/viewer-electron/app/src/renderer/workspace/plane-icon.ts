import type { Pane } from '@/domain/contracts';
import { fileFamily } from '@/domain/files/entries';
import { filePreviewModules } from '@/domain/previews/formats';
import { baseName } from '@/domain/workspaces/planes';
import type { IconName } from '@/renderer/ui/Icon';

/** The icon of each kind of plane that has one of its own; the rest show a file's. */
const planeIcons: Partial<Record<Pane['type'], IconName>> = {
  browser: 'network',
  chat: 'chat',
  folder: 'folder',
  help: 'help',
  search: 'search',
  server: 'code',
  terminal: 'terminal',
  transcript: 'microphone',
  codes: 'qr',
};

const formatsOf = (...kinds: string[]): ReadonlySet<string> =>
  new Set(
    filePreviewModules.filter(({ id }) => kinds.includes(id)).flatMap((kind) => kind.formats),
  );
const pictures = formatsOf('image', 'rendered-image');
const recordings = formatsOf('media');
const sounds = new Set(['mp3', 'wav', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus']);

/** A file's icon by its name alone, as its row in a list shows it: a plane knows no MIME type. */
function fileIcon(name: string): IconName {
  const extension = /[^.]\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  const family = fileFamily({ extension, directory: false, mime: '' });
  if (family !== 'file') return family as IconName;
  if (pictures.has(extension)) return 'image';
  if (sounds.has(extension)) return 'audio';
  return recordings.has(extension) ? 'video' : 'file';
}

/** What a plane's header shows before its title. */
export const planeIcon = (pane: Pane | undefined): IconName =>
  pane?.type === 'preview'
    ? fileIcon(baseName(pane.path))
    : ((pane && planeIcons[pane.type]) ?? 'file');
