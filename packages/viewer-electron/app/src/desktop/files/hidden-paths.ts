import path from 'node:path';
import { GitIgnores } from '@/desktop/search/git-ignores';
import type { FileVisibility, ItemFlags } from './visibility';
import { fileVisibility, noItemFlags } from './visibility';

type HiddenReadMode = 'folder' | 'item';
interface FlaggedNames {
  hidden: ReadonlySet<string>;
  notDownloaded: ReadonlySet<string>;
}
const noNames: FlaggedNames = { hidden: new Set(), notDownloaded: new Set() };
/** Crawls share bulk reads; an isolated index event only checks its path and ancestors. */
export class HiddenPaths {
  /** What Git ignores, read once for the same crawl or batch. */
  readonly ignores = new GitIgnores();
  private folders = new Map<string, Promise<FlaggedNames>>();
  private paths = new Map<string, Promise<ItemFlags>>();
  constructor(
    private readonly visibility: FileVisibility = fileVisibility,
    private readonly mode: HiddenReadMode = 'folder',
  ) {}
  private flags(folder: string): Promise<FlaggedNames> {
    let value = this.folders.get(folder);
    if (!value) {
      value = this.visibility
        .folderFlags(folder)
        .then((names) => ({
          hidden: new Set(names.hidden),
          notDownloaded: new Set(names.notDownloaded),
        }))
        .catch(() => noNames);
      this.folders.set(folder, value);
    }
    return value;
  }
  /** The names of a folder's hidden items. */
  async names(folder: string): Promise<ReadonlySet<string>> {
    return (await this.flags(folder)).hidden;
  }
  /** Whether reading the file would download it from iCloud or another provider. */
  async notDownloaded(file: string): Promise<boolean> {
    if (this.mode === 'item') return (await this.item(file)).notDownloaded;
    return (await this.flags(path.dirname(file))).notDownloaded.has(path.basename(file));
  }
  async hidden(file: string, root: string): Promise<boolean> {
    return (await this.hiddenRoot(file, root)) !== undefined;
  }
  private item(file: string): Promise<ItemFlags> {
    let read = this.paths.get(file);
    if (!read) {
      read = this.visibility.fileFlags(file).catch(() => noItemFlags);
      this.paths.set(file, read);
    }
    return read;
  }
  private async flagged(file: string, parent: string, name: string): Promise<boolean> {
    return this.mode === 'folder'
      ? (await this.names(parent)).has(name)
      : (await this.item(file)).hidden;
  }
  async hiddenRoot(file: string, root: string): Promise<string | undefined> {
    const relative = path.relative(root, file);
    if (
      !relative ||
      relative === '..' ||
      relative.startsWith('..' + path.sep) ||
      path.isAbsolute(relative)
    )
      return;
    let parent = root;
    let closest: string | undefined;
    for (const name of relative.split(path.sep)) {
      if (name.startsWith('.') || (await this.flagged(path.join(parent, name), parent, name)))
        closest = path.join(parent, name);
      parent = path.join(parent, name);
    }
    return closest;
  }
}
