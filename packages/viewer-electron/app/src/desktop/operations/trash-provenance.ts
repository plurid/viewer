import type { TrashOrigin } from '@/domain/files/trash';
import { errorMessage } from '@/domain/errors';
import { TrashOrigins } from './trash-origins';

/**
 * Where items in the Trash were before Viewer moved them there, kept past the history. It serves
 * Put Back only, so a record that cannot be saved is said and never fails the job that made it.
 */
export class TrashProvenance {
  private origins: TrashOrigins;

  constructor(
    dataPath: string | undefined,
    private notice: (message: string) => void,
  ) {
    this.origins = new TrashOrigins(dataPath, (message) => this.notice(message));
  }
  load(): Promise<void> {
    return this.origins.load();
  }
  list(): Promise<TrashOrigin[]> {
    return this.origins.list();
  }
  close(): Promise<void> {
    return this.origins.close();
  }
  /** An item just moved to the Trash. */
  trashed(origin: TrashOrigin): Promise<void> {
    return this.origins.record([origin]).catch((error: unknown) => {
      this.notice(`Trash original location couldn’t be saved: ${errorMessage(error)}`);
    });
  }
  /** The items of jobs that leave the history, whose steps held where they were. */
  keep(origins: readonly TrashOrigin[]): Promise<void> {
    return this.origins.record(origins).catch((error: unknown) => {
      this.notice(`Trash original locations couldn’t be saved: ${errorMessage(error)}`);
    });
  }
  /** An item no longer in the Trash. */
  left(file: string): Promise<void> {
    return this.origins.remove([file]).catch((error: unknown) => {
      this.notice(`Trash original locations couldn’t be updated: ${errorMessage(error)}`);
    });
  }
}
