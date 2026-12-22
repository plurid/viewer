import { Suspense, useEffect, useState } from 'react';
import { sameCapturedItem } from '@/domain/files/entries';
import { previewLevels } from '@/domain/previews/compatibility';
import type { FileEntry } from '@/domain/contracts';
import { embeddedPackage as embeddedFolder } from '@/domain/previews/documents/embedded';
import { plural } from '@/domain/plural';
import { errorMessage } from '@/domain/errors';
import { CopyButton, Dialog, Empty, Loading } from '@/renderer/ui/primitives';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { FileName } from '@/renderer/ui/FileName';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { useResource } from './useResource';
import { scanCompatibility } from './compatibility-scan';
import { lazyComponent } from '@/renderer/ui/lazy';

import './compatibility.css';

const Preview = lazyComponent(() => import('./PreviewHost').then((m) => m.PreviewHost));
type Report = Awaited<ReturnType<typeof scanCompatibility>>;
const pageSize = 40;
function ReportPreview({ file }: { file: FileEntry }) {
  const { resource, error } = useResource(file.path, undefined, true, 0);
  if (error) return <Empty icon="warning" title="Can’t show this file" detail={error} />;
  if (!resource) return <Loading label="Opening preview…" />;
  const { entry } = resource;
  if (
    !sameCapturedItem(entry, file) ||
    entry.modified !== file.modified ||
    (!file.directory && entry.size !== file.size)
  )
    return (
      <Empty
        icon="warning"
        title="The file changed after the scan."
        detail="Refresh the report or select the file again."
      />
    );
  return <Preview resource={resource} />;
}

export function PreviewCompatibility({
  directory,
  selection,
  onClose,
}: {
  directory: string;
  selection: readonly FileEntry[];
  onClose(): void;
}) {
  const [recursive, setRecursive] = useState(false),
    [filter, setFilter] = useState(''),
    [query, setQuery] = useState(''),
    [limit, setLimit] = useState(pageSize);
  const [report, setReport] = useState<Report>();
  const [file, setFile] = useState<FileEntry>();
  const [error, setError] = useState('');
  const [pass, setPass] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setReport(undefined);
    setError('');
    setLimit(pageSize);
    void scanCompatibility(directory, selection, recursive, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setReport(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorMessage(e));
      });
    return () => controller.abort();
  }, [directory, selection, recursive, pass]);
  const rows =
    report?.rows.filter(
      (r) =>
        (!filter || r.level === filter) &&
        r.file.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    ) ?? [];
  const note = report
    ? [
        report.limited ? 'Scan limit reached' : '',
        report.failed ? plural(report.failed, 'folder') + ' unreadable' : '',
        report.hidden ? report.hidden + ' hidden' : '',
        report.skipped ? report.skipped + ' skipped' : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  return (
    <Dialog
      wide
      title="Preview Compatibility"
      className="compatibility-dialog"
      onClose={file ? () => setFile(undefined) : onClose}
    >
      {file ? (
        <>
          <div className="compatibility-preview">
            <Suspense fallback={<Loading label="Opening preview…" />}>
              <ReportPreview key={file.path} file={file} />
            </Suspense>
          </div>
          <footer>
            <button data-autofocus onClick={() => setFile(undefined)}>
              Back to Report
            </button>
          </footer>
        </>
      ) : (
        <>
          <section className="compatibility-report">
            <div className="compatibility-controls">
              <strong>
                {selection.length ? (
                  plural(selection.length, 'selected item')
                ) : (
                  <PathLabel path={directory} />
                )}
              </strong>
              {(!selection.length ||
                selection.some((f) => f.kind === 'directory' && !embeddedFolder(f))) && (
                <label>
                  <input
                    type="checkbox"
                    checked={recursive}
                    onChange={(e) => setRecursive(e.target.checked)}
                  />
                  Include subfolders
                </label>
              )}
            </div>
            <p className="muted">
              Estimates use names, types and sizes. Open a file to check how it renders.
            </p>
            {error && <p role="alert">{error}</p>}
            {!report && !error && <Loading label="Checking file types…" />}
            {report && (
              <>
                <div className="compatibility-controls">
                  <input
                    aria-label="Find file"
                    data-autofocus
                    placeholder="Find file or extension"
                    type="search"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.currentTarget.value);
                      setLimit(pageSize);
                    }}
                  />
                  <ChoiceButton
                    label="Preview type"
                    value={filter}
                    choices={[
                      { value: '', label: 'All files (' + report.total + ')' },
                      ...Object.entries(report.counts).map(([level, count]) => ({
                        value: level,
                        label:
                          previewLevels[level as keyof typeof previewLevels] + ' (' + count + ')',
                      })),
                    ]}
                    onChoose={(value) => {
                      setFilter(value);
                      setLimit(pageSize);
                    }}
                  />
                </div>
                <p role="status">
                  {plural(rows.length, 'file')}
                  {note ? ' · ' + note : ''}
                </p>
                <div className="compatibility-rows">
                  {!rows.length && (
                    <Empty
                      title={report.total ? 'No matching files' : 'No files to check'}
                      detail={
                        report.total
                          ? 'Try another file name or preview type.'
                          : 'Select files or a folder with visible files.'
                      }
                    />
                  )}
                  {rows.slice(0, limit).map((r) => (
                    <div key={r.file.path} className="compatibility-row">
                      <div>
                        <FileName name={r.file.name} fit="wrap" />
                        {(recursive || r.file.parent !== directory) && (
                          <small>
                            <PathLabel path={r.file.parent} />
                          </small>
                        )}
                      </div>
                      <div>
                        <strong>{previewLevels[r.level]}</strong>
                        <small>{r.detail}</small>
                      </div>
                      <button
                        aria-label={'Preview ' + r.file.name}
                        disabled={!!r.file.error}
                        onClick={() => setFile(r.file)}
                      >
                        Preview
                      </button>
                    </div>
                  ))}
                  {rows.length > limit && (
                    <button onClick={() => setLimit((n) => n + pageSize)}>Show More</button>
                  )}
                </div>
              </>
            )}
          </section>
          <footer>
            {report && (
              <CopyButton
                appearance="text"
                label="Copy Summary"
                copy={{ text: [report.summary, note].filter(Boolean).join('\n') }}
              />
            )}
            <button disabled={!report && !error} onClick={() => setPass((n) => n + 1)}>
              Refresh
            </button>
            <button className="primary" onClick={onClose}>
              {report || error ? 'Done' : 'Cancel'}
            </button>
          </footer>
        </>
      )}
    </Dialog>
  );
}
