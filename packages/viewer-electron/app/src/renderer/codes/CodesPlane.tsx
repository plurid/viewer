import { useCallback, useMemo, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import type { CodesPane, FileEntry } from '@/domain/contracts';
import type { CodeRow } from '@/domain/barcodes/batch';
import {
  codeBatchLimits,
  codeEvidence,
  codeTableCSV,
  codeTableHeaders,
  codeTableRows,
  harmlessRows,
} from '@/domain/barcodes/batch';
import { countedText, tr, trMessage } from '@/domain/language/text';
import { plural } from '@/domain/plural';
import type { TableBounds } from '@/domain/previews/documents/table-selection';
import { tableTSV } from '@/domain/previews/documents/table-selection';
import { baseName } from '@/domain/workspaces/planes';
import { DataTable } from '@/renderer/previews/DataTable';
import { announce, report } from '@/renderer/state/store';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { Button, Empty } from '@/renderer/ui/primitives';
import { useWorkspace } from '@/renderer/workspace/context';
import { startCodeReading, stopCodeReading, useCodeReading } from './session';
import type { CodeReadingState } from './session';
import './codes-plane.css';

/** The name the table keeps its selection under. */
const tableName = () => tr('Codes');

/** The selected row, as the shared table remembers it: for this view, never with the workspace. */
function useSelectedRow() {
  const [row, setRow] = useState(1);
  const state = useMemo(() => {
    const values = new Map<string, unknown>();
    return {
      get: (key: string) => values.get(key),
      set(key: string, value: unknown) {
        values.set(key, value);
        if (key !== 'table.views') return;
        const views = value as Record<string, { row?: number } | undefined>;
        // the table saves its selection while it renders: this view follows after that
        queueMicrotask(() => setRow(views[tableName()]?.row ?? 1));
      },
    };
  }, []);
  return { row, state };
}

/** What a reading left out, in words, each with its count. */
function leftOut(reading: CodeReadingState): string {
  const counted = [
    [reading.without.length, '{count} file without a code', '{count} files without a code'],
    [
      reading.unreadable.length,
      '{count} file that could not be read',
      '{count} files that could not be read',
    ],
    [reading.partial.length, '{count} file read in part', '{count} files read in part'],
    [
      reading.notDownloaded.length,
      '{count} file not downloaded, left out',
      '{count} files not downloaded, left out',
    ],
    [
      reading.others,
      '{count} file of another kind, left out',
      '{count} files of other kinds, left out',
    ],
    [reading.folders, '{count} folder inside, not read', '{count} folders inside, not read'],
  ] as const;
  return counted
    .flatMap(([count, one, many]) => (count ? [countedText(count, one, many)] : []))
    .join(' · ');
}

/** The files with nothing in the table, by name, each with why. */
function filesLeftOut(reading: CodeReadingState): { file: FileEntry; why: string }[] {
  return [
    ...reading.unreadable.map(({ file, message }) => ({ file, why: trMessage(message) })),
    ...reading.partial.map(({ file, message }) => ({ file, why: trMessage(message) })),
    ...reading.notDownloaded.map((file) => ({
      file,
      why: tr('Not on this Mac. Download it, then read again.'),
    })),
    ...reading.without.map((file) => ({ file, why: tr('No code was found.') })),
  ];
}

function statusText(reading: CodeReadingState): string {
  const { finished, total } = reading;
  const codes = plural(reading.rows.length, 'code');
  switch (reading.phase) {
    case 'waiting':
    case 'failed':
      return '';
    case 'listing':
      return tr('Listing the files…');
    case 'reading':
      return tr('{finished} of {total} files read · {codes}', { finished, total, codes });
    case 'stopped':
      return tr('Stopped after {finished} of {total} files · {codes}', { finished, total, codes });
    case 'done':
      return tr('{files} read · {codes}', { files: plural(total, 'file'), codes });
  }
}

function emptyText(reading: CodeReadingState): { title: string; detail: string } {
  switch (reading.phase) {
    case 'waiting':
      return {
        title: tr('Nothing read yet'),
        detail: tr('Press Read Codes to read the QR codes and barcodes in these files.'),
      };
    case 'failed':
      return { title: tr('The files could not be read'), detail: reading.message };
    case 'listing':
    case 'reading':
      return {
        title: tr('Reading codes…'),
        detail: tr('Codes are listed here as they are found.'),
      };
    case 'stopped':
      return { title: tr('No codes yet'), detail: tr('The reading stopped before it found one.') };
    case 'done':
      return reading.total
        ? {
            title: tr('No codes found'),
            detail: tr('No QR code or barcode was found in these files.'),
          }
        : { title: tr('Nothing to read'), detail: tr('There is no image or PDF here.') };
  }
}

/**
 * READ CODES: every QR code and barcode of the chosen images and PDFs, or of one folder's own, in
 * one table. What a code holds is text here: nothing opens or is fetched until the person asks.
 */
export default function CodesPlane({ pane }: { pane: CodesPane }) {
  const workspace = useWorkspace();
  const reading = useCodeReading(pane.id);
  const { row, state } = useSelectedRow();
  const [saving, setSaving] = useState(false);
  const { rows, phase } = reading;
  const running = phase === 'listing' || phase === 'reading';
  const table = useMemo(() => codeTableRows(rows), [rows]);
  const headers = useMemo(() => codeTableHeaders(), []);
  const selected: CodeRow | undefined = rows[row - 1];
  const address = selected?.code.content.address;

  const openRow = (target: CodeRow | undefined) => {
    if (target) void workspace.openEvidence(codeEvidence(target), pane.id).catch(report);
  };
  const openFile = (file: FileEntry) =>
    void workspace.openPath(file.path, { paneID: pane.id }).catch(report);
  const copyRange = useCallback(
    async (range: TableBounds) => {
      const single = range.fromRow === range.toRow && range.fromColumn === range.toColumn;
      // one cell is copied as it is; rows are for a spreadsheet, which must not run them
      return single
        ? (table[range.fromRow - 1]?.cells[range.fromColumn - 1]?.value ?? '')
        : tableTSV(range, harmlessRows(table, range), [], false);
    },
    [table],
  );
  const save = async () => {
    setSaving(true);
    try {
      await window.viewer.saveCodeTable({
        destination: pane.path,
        name: tr('Codes') + '.csv',
        csv: codeTableCSV(rows),
      });
      announce(tr('Saving the table in {folder}', { folder: baseName(pane.path) }));
    } catch (error) {
      report(error);
    } finally {
      setSaving(false);
    }
  };
  const onDoubleClick = (event: MouseEvent) => {
    const line = (event.target as Element).closest('[role="gridcell"]')?.parentElement;
    // the header is the table's first row
    if (line) openRow(rows[Number(line.getAttribute('aria-rowindex')) - 2]);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || (event.target as Element).getAttribute('role') !== 'grid') return;
    event.preventDefault();
    event.stopPropagation();
    openRow(selected);
  };

  const summary = leftOut(reading);
  const named = filesLeftOut(reading);
  const empty = emptyText(reading);
  return (
    <section className="codes-plane" aria-label={tr('Codes')}>
      <header className="codes-toolbar">
        {running ? (
          <Button variant="primary" onClick={() => stopCodeReading(pane.id)}>
            {tr('Stop')}
          </Button>
        ) : (
          <Button
            variant={phase === 'waiting' ? 'primary' : 'secondary'}
            onClick={() =>
              void startCodeReading(pane.id, { folder: pane.path, files: pane.sources })
            }
          >
            {phase === 'waiting' ? tr('Read Codes') : tr('Read Again')}
          </Button>
        )}
        <span className="codes-status" role="status">
          {phase === 'reading' && (
            <progress
              max={reading.total || 1}
              value={reading.finished}
              aria-label={tr('Files read')}
            />
          )}
          {statusText(reading)}
        </span>
        {address && (
          <Button
            variant="secondary"
            title={address}
            onClick={() => void window.viewer.openAddress(address).catch(report)}
          >
            {selected.code.content.kind === 'email'
              ? tr('Open in Mail App')
              : tr('Open in Browser')}
          </Button>
        )}
        <Button
          variant="secondary"
          disabled={!selected}
          title={tr('Return, or a double-click on the row')}
          onClick={() => openRow(selected)}
        >
          {tr('Open File')}
        </Button>
        <Button
          variant="secondary"
          disabled={!rows.length || running || saving}
          onClick={() => void save()}
        >
          {tr('Save as CSV')}
        </Button>
      </header>
      {reading.message && phase !== 'failed' && (
        <p className="codes-note" role="status">
          {trMessage(reading.message)}
        </p>
      )}
      {reading.over > 0 && (
        <p className="codes-note" role="status">
          {countedText(
            reading.over,
            'Viewer reads {limit} files at a time. {count} more was not read: read it separately.',
            'Viewer reads {limit} files at a time. {count} more were not read: read them separately.',
            { limit: codeBatchLimits.files },
          )}
        </p>
      )}
      {rows.length > 0 ? (
        <div className="codes-table" onDoubleClick={onDoubleClick} onKeyDownCapture={onKeyDown}>
          <DataTable
            rows={table}
            headers={headers}
            label={tableName()}
            numbered
            state={state}
            copyRange={copyRange}
            renderControls={() => null}
          />
        </div>
      ) : (
        <Empty icon="qr" title={empty.title} detail={empty.detail} />
      )}
      {named.length > 0 ? (
        <Disclosure variant="compact" className="codes-left-out" summary={summary}>
          <ul>
            {named.map(({ file, why }) => (
              <li key={file.path}>
                <button type="button" title={file.path} onClick={() => openFile(file)}>
                  {file.name}
                </button>
                <span className="muted">{why}</span>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : (
        summary && <p className="codes-note">{summary}</p>
      )}
    </section>
  );
}
