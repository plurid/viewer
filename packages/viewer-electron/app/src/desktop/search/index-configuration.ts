import type { DesktopEvent } from '@/domain/contracts';
import type { DiagnosticErrorFields } from '@/domain/diagnostics/failure';
import { diagnosticFailure } from '@/domain/diagnostics/failure';
import { errorMessage } from '@/domain/errors';
import type { ApplicationSettings } from '@/domain/services';
import type { FileServices } from '@/desktop/files/file-services';
import type { SettingsService } from '@/desktop/preferences/settings';
import type { Search } from './search';

interface IndexPorts {
  settings: Pick<SettingsService, 'snapshot'>;
  search: Pick<Search, 'quiesce'>;
  files: Pick<FileServices, 'configure'>;
  diagnose(detail: string, fields: DiagnosticErrorFields): void;
  emit(event: DesktopEvent): void;
}

/** Keeps the file index on the locations and exclusions the settings name. */
export class IndexConfiguration {
  /** The configuration in effect, so that unrelated settings changes leave the index alone. */
  private applied = '';

  constructor(private readonly ports: IndexPorts) {}

  /**
   * Reconfigures the index from the current settings. A failure shows the locations offline
   * and goes to the diagnostic log, rather than failing whatever changed them.
   */
  async reconfigure(): Promise<void> {
    const search = this.ports.settings.snapshot().settings.search;
    try {
      await this.apply(search);
    } catch (error) {
      this.ports.diagnose(
        `Index configuration failed: ${errorMessage(error)}`,
        diagnosticFailure(error),
      );
      this.ports.emit({
        type: 'index',
        status: {
          roots: search.roots.map((path) => ({ path, status: 'offline', count: 0, errors: 1 })),
          count: 0,
          running: false,
        },
      });
    }
  }
  /** Reconfigures the index although its settings are unchanged: access to a root changed. */
  refresh(): Promise<void> {
    this.applied = '';
    return this.reconfigure();
  }
  /** A requested rebuild: unlike a reconfiguration, its failure reaches the person who asked. */
  rebuild(): Promise<void> {
    this.applied = '';
    return this.apply(this.ports.settings.snapshot().settings.search, true);
  }
  private async apply(config: ApplicationSettings['search'], rebuild = false): Promise<void> {
    // the defaults' one location, Home, would purge every other location's rows and text
    if (this.ports.settings.snapshot().config?.fallback === 'defaults') return;
    const key = JSON.stringify(config);
    if (key === this.applied) return;
    this.applied = key;
    try {
      await this.ports.search.quiesce();
      await this.ports.files.configure(config, rebuild);
    } catch (error) {
      this.applied = '';
      throw error;
    }
  }
}
