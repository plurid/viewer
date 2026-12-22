import { tr } from '@/domain/language/text';
import type { SettingsPatch, SettingsSnapshot } from '@/domain/services';
import type { SettingsChange } from '@/renderer/ui/settings/settings-edits';

interface SettingsWriter {
  current(): SettingsSnapshot | undefined;
  write(patches: SettingsPatch[], revision: number): Promise<SettingsSnapshot>;
  refresh(): Promise<SettingsSnapshot>;
  accept(snapshot: SettingsSnapshot): void;
  error(message: string): void;
}

const rejectedEditCodes = new Set(['SETTINGS_INVALID', 'SETTINGS_CONFLICT']);

function isRejectedEdit(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && rejectedEditCodes.has(code)) return true;
  return (error as { name?: unknown }).name === 'ZodError';
}

/** Failed I/O intents remain queued; rejected validation or conflict intents clear so later edits and close proceed. */
export class SettingsEditQueue {
  private readonly pending: SettingsChange[] = [];
  private writing?: Promise<void>;
  private draining = false;

  constructor(private readonly writer: SettingsWriter) {}

  enqueue(change: SettingsChange): void {
    this.pending.push(change);
    this.drainBackground();
  }

  private drainBackground(): void {
    if (this.draining) return;
    this.draining = true;
    // Background edits report through the writer. An explicit close/quit flush still rejects.
    void this.flush()
      .then(() => {
        this.draining = false;
        if (this.pending.length) this.drainBackground();
      })
      .catch((error) => {
        this.draining = false;
        if (isRejectedEdit(error) && this.pending.length) this.drainBackground();
      });
  }

  flush(): Promise<void> {
    if (this.writing) return this.writing;
    const work = Promise.resolve()
      .then(async () => {
        while (this.pending.length) {
          const snapshot = this.writer.current();
          if (!snapshot) throw new Error(tr('Settings have not finished loading.'));
          try {
            const patches = this.pending[0]!(snapshot);
            if (patches.length)
              this.writer.accept(await this.writer.write(patches, snapshot.revision));
            this.pending.shift();
          } catch (error) {
            if (isRejectedEdit(error)) this.pending.shift();
            throw error;
          }
        }
      })
      .catch(async (error) => {
        const message =
          error instanceof Error
            ? error.message
            : error &&
                typeof error === 'object' &&
                typeof (error as { message?: unknown }).message === 'string'
              ? (error as { message: string }).message
              : String(error);
        this.writer.error(message);
        try {
          this.writer.accept(await this.writer.refresh());
        } catch {
          // The original write failure remains the reason this flush cannot acknowledge.
        }
        throw error;
      })
      .finally(() => {
        if (this.writing === work) this.writing = undefined;
      });
    this.writing = work;
    return work;
  }
}
