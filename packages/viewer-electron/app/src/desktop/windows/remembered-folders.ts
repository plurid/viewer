import type { FileChange } from '@/domain/files/changes';
import type { CheckedFolder } from '@/domain/files/folder-checks';
import type { FolderVisits } from '@/domain/files/folder-visits';
import { BackgroundFolderHistory } from '@/desktop/files/folder-history';
import type { FolderHistoryChecks } from './folder-history-checks';
import type { WorkspaceSessions } from './workspace-sessions';

interface FolderPorts {
  checks: Pick<FolderHistoryChecks, 'check' | 'paths' | 'clear' | 'remap' | 'close'>;
  sessions: Pick<WorkspaceSessions, 'normalizeFolderHistory'>;
  /** The history's folders have been checked and their spellings settled. */
  prepared(aliases: Record<string, string>, checked: string[]): void;
}

/** The folders of the history: which still exist, and by which path the disk knows them. */
export class RememberedFolders {
  private readonly preparation = new BackgroundFolderHistory();

  constructor(private readonly ports: FolderPorts) {}

  /** Checks the saved history once a session, after the first window has started. */
  prepare(visits: FolderVisits): void {
    this.preparation.start(
      visits,
      (path) => this.check(path),
      (prepared) => {
        this.ports.sessions.normalizeFolderHistory(prepared.aliases, prepared.files);
        this.ports.prepared(prepared.aliases, prepared.checked);
      },
    );
  }
  async check(path: string): Promise<CheckedFolder> {
    const value = await this.ports.checks.check(path);
    if (value.directory && value.path)
      this.ports.sessions.normalizeFolderHistory({ [path]: value.path }, []);
    return value;
  }
  /** The folders of `visits` already known to exist. */
  checkedAmong(visits: FolderVisits): string[] {
    return this.ports.checks.paths.filter((path) => Object.hasOwn(visits, path));
  }
  /** Follows files Viewer moved or renamed. */
  remap(changes: FileChange[]): void {
    this.ports.checks.remap(changes);
  }
  /** Drops what is known of folders the person removed from the history. */
  forget(paths: readonly string[]): void {
    this.preparation.clear();
    this.ports.checks.clear(paths);
  }
  /** Ends the preparation; a check of its own that has started still answers. */
  cancel(): void {
    this.preparation.clear();
  }
  close(): Promise<void> {
    return this.ports.checks.close();
  }
}
