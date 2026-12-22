import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { InspectionResult } from '@/domain/files/inspection';
import { factLabel } from '@/domain/files/fact-labels';
import { activeWorkspace, previewValues, report, savePreviewValue } from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { Dialog, Loading, PathField } from '@/renderer/ui/primitives';
import { useWindowEvent } from '@/renderer/app/window-events';
export function InspectionControls() {
  const workspace = useWorkspace();
  const [file, setFile] = useState<string>();
  const [result, setResult] = useState<InspectionResult>();
  const [content, setContent] = useState(false);
  const [ocr, setOCR] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState<{
    paneID: string;
    owner: string;
    text: string;
    error?: string;
  }>();
  useWindowEvent('viewer:inspect', (path) => {
    setResult(undefined);
    setError('');
    setContent(false);
    setOCR(false);
    setFile(path);
  });
  useWindowEvent('viewer:notes', (paneID) => {
    setNote({
      paneID,
      owner: activeWorkspace().id,
      text: String(previewValues(paneID)['notes.text'] || ''),
    });
  });
  useEffect(() => {
    if (!file) return;
    let live = true;
    setResult(undefined);
    setError('');
    void window.viewer
      .inspect(file, content, ocr)
      .then((value) => {
        if (live) setResult(value);
      })
      .catch((error: Error) => {
        if (live) setError(error.message);
      });
    return () => {
      live = false;
    };
  }, [file, content, ocr]);
  if (note)
    return (
      <Dialog title={tr('Plane Notes')} onClose={() => setNote(undefined)}>
        <div className="dialog-body">
          <textarea
            className="plane-notes"
            data-autofocus
            aria-label={tr('Notes')}
            value={note.text}
            maxLength={100000}
            onChange={(event) => setNote({ ...note, text: event.target.value, error: undefined })}
          />
          {note.error && <p role="alert">{trMessage(note.error)}</p>}
        </div>
        <footer>
          <button onClick={() => setNote(undefined)}>{tr('Cancel')}</button>
          <button
            className="primary"
            onClick={() => {
              if (savePreviewValue(note.paneID, 'notes.text', note.text, note.owner))
                setNote(undefined);
              else
                setNote({
                  ...note,
                  error: tr(
                    'These notes weren’t saved: they’re too long for this plane, or the plane closed. Shorten them, or copy them elsewhere.',
                  ),
                });
            }}
          >
            {tr('Save Notes')}
          </button>
        </footer>
      </Dialog>
    );
  if (!file) return null;
  return (
    <Dialog title={tr('Inspect File')} onClose={() => setFile(undefined)}>
      <div className="dialog-body inspection-details">
        <PathField className="muted inspection-path" path={file} />
        <label>
          <input
            type="checkbox"
            checked={content}
            onChange={(event) => setContent(event.target.checked)}
          />{' '}
          {tr('Read file contents')}
        </label>
        {content && /\.pdf$/i.test(file) && (
          <label>
            <input
              type="checkbox"
              checked={ocr}
              onChange={(event) => setOCR(event.target.checked)}
            />{' '}
            {tr('Recognize scanned text on this Mac')}
          </label>
        )}
        {error ? (
          <p role="alert" className="error">
            {trMessage(error)}
          </p>
        ) : !result ? (
          <Loading label={tr('Inspecting…')} />
        ) : (
          <>
            <dl className="inspection-facts">
              {Object.entries(result.facts).map(([key, fact]) => (
                <div key={key}>
                  <dt>{factLabel(key)}</dt>
                  <dd>
                    {String(fact.value)}
                    {fact.unit ? ' ' + tr(fact.unit) : ''}
                  </dd>
                </div>
              ))}
            </dl>
            {result.coverage.reason && <p className="muted">{trMessage(result.coverage.reason)}</p>}
            {result.evidence
              .filter((evidence) => evidence.anchor)
              .slice(0, 20)
              .map((evidence, index) => (
                <button
                  className="inspection-passage"
                  key={index}
                  onClick={() => {
                    void workspace
                      .openEvidence({
                        path: file,
                        version: result.version,
                        anchor: evidence.anchor!,
                        quote: evidence.text.slice(0, 1000),
                      })
                      .then(() => setFile(undefined))
                      .catch(report);
                  }}
                >
                  <strong>{trMessage(evidence.source)}</strong>
                  <span>{evidence.text.slice(0, 250)}</span>
                </button>
              ))}
          </>
        )}
      </div>
      <footer>
        <button onClick={() => setFile(undefined)}>{tr('Done')}</button>
      </footer>
    </Dialog>
  );
}
