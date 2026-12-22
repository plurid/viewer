import { currentLanguage, tr } from '@/domain/language/text';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PDFPageOrder } from './PDFPageOrder';
import type { FileEntry } from '@/domain/contracts';
import { pdfOutput, pdfPageRange } from '@/domain/operations/pdf-pages';
import type { PDFDraftPage, PDFInput } from '@/domain/operations/pdf-pages';
import { Dialog, Failure, Loading } from '@/renderer/ui/primitives';
import { plural } from '@/domain/plural';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { DestinationField } from '@/renderer/ui/DestinationField';
import { FileNameField, fileNameError } from '@/renderer/ui/FileNameField';
import { FormField } from '@/renderer/ui/FormField';
import { useHome } from '@/renderer/ui/PathLabel';
import { report } from '@/renderer/state/store';
import { useExportJobs } from '@/renderer/operations/useExportJobs';
import { useWorkspace } from '@/renderer/workspace/context';
import { PDFPagePreview } from './PDFPagePreview';
import './pdf-tools.css';
import { statusLabel } from '@/renderer/ui/status-labels';
import { errorText } from '@/renderer/ui/error-text';
import { homeText } from '@/domain/files/path-label';

const initialPages = (values: PDFInput[], offset = 0): PDFDraftPage[] =>
  values.flatMap((input, index) =>
    Array.from({ length: input.pages }, (_, page) => ({
      id: `${index + offset}:${page + 1}`,
      source: index + offset,
      page: page + 1,
      rotate: 0,
      included: true,
    })),
  );

export function PDFToolsDialog({
  files,
  paneID,
  onClose,
}: {
  files: FileEntry[];
  paneID?: string;
  onClose(): void;
}) {
  const workspace = useWorkspace();
  const [inputs, setInputs] = useState<PDFInput[]>([]),
    [pages, setPages] = useState<PDFDraftPage[]>([]),
    [active, setActive] = useState('');
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0);
  const [source, setSource] = useState(0),
    [range, setRange] = useState(''),
    [separate, setSeparate] = useState(false);
  const [folder, setFolder] = useState(files[0]!.parent),
    [name, setName] = useState(
      files.length > 1 ? tr('Merged') : files[0]!.name.replace(/\.pdf$/i, '') + ' edited',
    );
  const [busy, setBusy] = useState(false),
    [ids, setIDs] = useState<string[]>([]);
  const run = useRef({ cancelled: false, ids: [] as string[] });
  const home = useHome();
  useEffect(() => {
    setIDs([]);
  }, [pages, inputs, name, folder, separate]);
  const load = async (entries: FileEntry[], previous: PDFInput[] = []): Promise<PDFInput[]> => {
    const result = [...previous];
    for (const file of entries) {
      if (result.some((input) => input.file.path === file.path)) continue;
      if (result.length >= 16) throw new Error(tr('PDF Tools takes up to 16 PDFs at once.'));
      const value = await window.viewer.pdfInspect(file.path);
      if (result.reduce((total, input) => total + input.pages, value.pages) > 1000)
        throw new Error(
          tr('PDF Tools takes up to 1,000 pages at once. Choose a smaller document.'),
        );
      result.push({ file, ...value });
    }
    return result;
  };
  const showFirst = useCallback((values: PDFInput[]) => {
    const pages = initialPages(values);
    setInputs(values);
    setPages(pages);
    setActive(pages[0]?.id || '');
    setSource(0);
    setRange(values.length ? `1-${values[0]!.pages}` : '');
  }, []);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    setInputs([]);
    setPages([]);
    void load(files)
      .then((values) => {
        if (!live) return;
        showFirst(values);
      })
      .catch((reason) => {
        if (live) setError(String(reason.message || reason));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [files, attempt, showFirst]);
  const selected = pages.find((page) => page.id === active),
    included = pages.filter((page) => page.included);
  const tracking = useExportJobs(ids);
  const exports = tracking.jobs,
    outputs = exports.flatMap((job) => job.completed).filter((item) => item.destination);
  const working = busy || tracking.working;
  const splitProblem =
    separate && included.length > 100
      ? tr('Split up to 100 pages at once. Choose a smaller range.')
      : '';
  const applyRange = () => {
    try {
      const order = pdfPageRange(range, inputs[source]!.pages),
        previous = pages.filter((page) => page.source === source),
        first = pages.findIndex((page) => page.source === source);
      const byNumber = new Map(previous.map((page) => [page.page, page]));
      const included = new Set(order);
      const changed = [
        ...order.map((number) => ({
          ...byNumber.get(number)!,
          included: true,
        })),
        ...previous
          .filter((page) => !included.has(page.page))
          .map((page) => ({ ...page, included: false })),
      ];
      const others = pages.filter((page) => page.source !== source);
      others.splice(first, 0, ...changed);
      setPages(others);
      setActive(changed[0]!.id);
      setError('');
    } catch (reason) {
      setError(String(errorText(reason) || reason));
    }
  };
  const add = async () => {
    setLoading(true);
    try {
      const paths = await window.viewer.choosePDFs();
      if (!paths.length) return;
      const entries = await Promise.all(paths.map((file) => window.viewer.stat(file)));
      const next = await load(entries, inputs);
      setError('');
      if (!inputs.length) showFirst(next);
      else {
        setInputs(next);
        setPages((pages) => [...pages, ...initialPages(next.slice(inputs.length), inputs.length)]);
      }
    } catch (reason) {
      setError(String(errorText(reason) || reason));
    } finally {
      setLoading(false);
    }
  };
  const start = async () => {
    if (working || splitProblem || loading || !included.length) return;
    const current = { cancelled: false, ids: [] as string[] };
    run.current = current;
    setIDs([]);
    setError('');
    setBusy(true);
    try {
      const groups = separate ? included.map((page) => [page]) : [included];
      for (const [index, group] of groups.entries()) {
        if (current.cancelled) break;
        const output = pdfOutput(group, inputs);
        const id = await window.viewer.operate({
          kind: 'convert',
          sources: output.sources.map((input) => input.file.path),
          destination: folder,
          name: separate ? name + ` ${String(index + 1).padStart(3, '0')}.pdf` : name + '.pdf',
          transform: output.plan,
          expectedSources: output.sources.map((input) => ({
            path: input.file.path,
            version: input.version,
          })),
        });
        current.ids.push(id);
        setIDs([...current.ids]);
        if (current.cancelled) await window.viewer.cancelJob(id);
      }
    } catch (reason) {
      setError(String(errorText(reason) || reason));
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    run.current.cancelled = true;
    await Promise.all(run.current.ids.map((id) => window.viewer.cancelJob(id)));
  };
  return (
    <Dialog wide title={tr('PDF Tools')} className="pdf-tools-dialog" onClose={onClose}>
      <div className="pdf-tools-toolbar">
        <button disabled={loading || working} onClick={() => void add()}>
          {tr('Add PDFs…')}
        </button>
        <span className="muted">
          {tr('{count} · {count2} of {count3} included', {
            count: plural(inputs.length, 'PDF'),
            count2: included.length.toLocaleString(currentLanguage()),
            count3: plural(pages.length, 'page'),
          })}
        </span>
        <span className="toolbar-spacer" />
        <button
          disabled={!pages.length || working}
          onClick={() => setPages((pages) => pages.map((page) => ({ ...page, included: true })))}
        >
          {tr('Include All')}
        </button>
        <button
          disabled={!included.length || working}
          onClick={() => setPages((pages) => pages.map((page) => ({ ...page, included: false })))}
        >
          {tr('Exclude All')}
        </button>
      </div>
      {inputs.length > 0 && (
        <div className="pdf-tools-range">
          <FormField label={tr('Source PDF')}>
            <ChoiceButton
              label={tr('Source PDF')}
              value={String(source)}
              choices={inputs.map((input, index) => ({
                value: String(index),
                label: input.file.name,
              }))}
              onChoose={(value) => {
                const index = Number(value);
                setSource(index);
                setRange(`1-${inputs[index]!.pages}`);
              }}
            />
          </FormField>
          <FormField label={tr('Pages to include')}>
            <input
              aria-label={tr('PDF page range')}
              value={range}
              placeholder="1-3, 8, 5"
              disabled={working}
              onChange={(event) => setRange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') applyRange();
              }}
            />
          </FormField>
          <button disabled={working || loading} onClick={applyRange}>
            {tr('Apply Range')}
          </button>
        </div>
      )}
      <div className="pdf-tools-body">
        <PDFPageOrder
          pages={pages}
          inputs={inputs}
          active={active}
          onSelect={setActive}
          onChange={setPages}
          working={working || loading}
        />
        <div className="pdf-tools-inspection">
          {selected && inputs[selected.source] ? (
            <>
              <div className="pdf-tools-page-label">
                {tr('{name} · Page {page}', {
                  name: inputs[selected.source]!.file.name,
                  page: selected.page,
                })}
                {selected.rotate ? ` · +${selected.rotate}°` : ''}
              </div>
              <PDFPagePreview
                file={inputs[selected.source]!.file.path}
                page={selected.page}
                rotate={selected.rotate}
              />
            </>
          ) : loading ? (
            <Loading label={tr('Reading PDFs…')} />
          ) : (
            <Failure
              icon="pdf"
              title={tr('No PDF pages loaded')}
              detail={tr('Try again, or add another PDF.')}
              onRetry={() => setAttempt((value) => value + 1)}
            />
          )}
        </div>
      </div>
      <div className="pdf-tools-export dialog-form">
        <FileNameField
          value={name}
          extension="pdf"
          onChange={setName}
          folder={folder}
          disabled={working}
          numberedSuffix={separate ? ' 001' : ''}
        />
        <DestinationField path={folder} onChange={setFolder} disabled={working} />
        <label className="pdf-tools-split dialog-field-toggle">
          <input
            type="checkbox"
            checked={separate}
            disabled={working}
            onChange={(event) => setSeparate(event.target.checked)}
          />
          {tr('Save each included page separately')}
        </label>
        <p className="muted">
          {tr('Originals are kept. Exported PDFs lose bookmarks, forms and accessibility tags.')}
        </p>
        {separate && (
          <p className="muted">{tr('File names start with {name} 001.pdf.', { name })}</p>
        )}
        {(error || tracking.problem || splitProblem) && (
          <p className="dialog-error" role="alert">
            {homeText(error || tracking.problem || splitProblem, home)}
          </p>
        )}
        {exports.length > 0 && (
          <div className="pdf-tools-results" aria-live="polite">
            {exports.map((job) => (
              <div key={job.id}>
                <span>
                  {homeText(
                    (job.status === 'running'
                      ? `${Math.round((job.progress || 0) * 100)}% · ${job.detail || tr('Exporting…')}`
                      : statusLabel(job.status)) +
                      (job.errors[0] ? ` · ${job.errors[0].message}` : ''),
                    home,
                  )}
                </span>
                {job.completed
                  .filter((item) => item.destination)
                  .map((item) => (
                    <button
                      key={item.destination}
                      onClick={() =>
                        void workspace
                          .openPath(item.destination!, { paneID, linked: !!paneID, activate: true })
                          .then(onClose)
                          .catch(report)
                      }
                    >
                      {tr('Open')} {item.destination!.split('/').pop()}
                    </button>
                  ))}
              </div>
            ))}
          </div>
        )}
      </div>
      <footer>
        <span className="muted">
          {outputs.length
            ? tr('{count} saved', { count: plural(outputs.length, 'PDF') })
            : !included.length
              ? tr('Include a page to save a PDF.')
              : separate
                ? `${plural(included.length, 'numbered PDF')}`
                : tr('{count} → one PDF', { count: plural(included.length, 'page') })}
        </span>
        <span className="toolbar-spacer" />
        <button onClick={onClose}>{tr('Close')}</button>
        {working ? (
          <button onClick={() => void cancel().catch(report)}>{tr('Cancel Export')}</button>
        ) : (
          <button
            className="primary"
            disabled={
              loading ||
              !!splitProblem ||
              !included.length ||
              !folder.trim() ||
              !!fileNameError(name, 'pdf', separate ? ' 001' : '')
            }
            onClick={() => void start()}
          >
            {separate ? tr('Split Pages') : tr('Save PDF')}
          </button>
        )}
      </footer>
    </Dialog>
  );
}
