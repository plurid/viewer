import { homedir } from 'node:os';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import ignore, { type Ignore } from 'ignore';
import { lstat } from '@/desktop/files/stats';
import { containsPath } from '@/desktop/files/containment';

/** A rules file larger than this is not one a person or a tool keeps. */
const rulesLimit = 1024 * 1024;

interface Rules {
  /** The folder its patterns are relative to. */
  folder: string;
  patterns: Ignore;
}
interface FolderRules {
  /** The folder Git ignores that this one is, or is in. */
  ignoredRoot?: string;
  /** From the repository down to this folder; none outside a repository. */
  rules: readonly Rules[];
}
const outside: FolderRules = { rules: [] };

/**
 * What the `.gitignore` files of a repository leave out, for one walk, crawl or batch of events:
 * each folder's rules are read once. The repository's own `.git/info/exclude` counts too, as it
 * does for Git; a person's global ignore file does not.
 *
 * A repository inside another is read by its own rules. One at the home folder, or above it, holds
 * settings files and commonly ignores everything else, so its rules are not used.
 */
export class GitIgnores {
  private folders = new Map<string, Promise<FolderRules>>();
  constructor(private readonly home = homedir()) {}

  /**
   * The ignored item `file` is, or is in: itself, or the folder above it that Git ignores.
   * Undefined when Git would track it.
   */
  async ignoredRoot(file: string, directory: boolean): Promise<string | undefined> {
    const parent = path.dirname(file);
    if (parent === file) return undefined;
    // a folder's own reading says whether it is a repository, which no rule above it reaches
    if (directory) return (await this.folder(file)).ignoredRoot;
    const above = await this.folder(parent);
    if (above.ignoredRoot) return above.ignoredRoot;
    return matches(above.rules, file, false) ? file : undefined;
  }

  private folder(folder: string): Promise<FolderRules> {
    let value = this.folders.get(folder);
    if (!value) {
      value = this.read(folder);
      this.folders.set(folder, value);
    }
    return value;
  }

  private async read(folder: string): Promise<FolderRules> {
    const parent = path.dirname(folder);
    if (parent === folder || containsPath(folder, this.home)) return outside;
    if (await lstat(path.join(folder, '.git')).catch(() => undefined)) {
      const rules = await Promise.all([
        read(folder, path.join(folder, '.git', 'info', 'exclude')),
        read(folder, path.join(folder, '.gitignore')),
      ]);
      return { rules: rules.filter((item) => item !== undefined) };
    }
    const above = await this.folder(parent);
    if (above.ignoredRoot || above === outside) return above;
    if (matches(above.rules, folder, true)) return { ignoredRoot: folder, rules: [] };
    const own = await read(folder, path.join(folder, '.gitignore'));
    return own ? { rules: [...above.rules, own] } : above;
  }
}

/** The deepest file that says something about the item decides, as Git reads them. */
function matches(rules: readonly Rules[], file: string, directory: boolean): boolean {
  for (let index = rules.length - 1; index >= 0; index--) {
    const { folder, patterns } = rules[index]!;
    const relative = path.relative(folder, file).split(path.sep).join('/');
    const found = patterns.test(directory ? relative + '/' : relative);
    if (found.ignored) return true;
    if (found.unignored) return false;
  }
  return false;
}

async function read(folder: string, file: string): Promise<Rules | undefined> {
  try {
    const info = await lstat(file);
    if (!info.isFile() || !info.size || info.size > rulesLimit) return undefined;
    return { folder, patterns: ignore().add(await readFile(file, 'utf8')) };
  } catch {
    // none here, or not readable: Git's rules only narrow a search
    return undefined;
  }
}
