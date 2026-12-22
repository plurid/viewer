import { tr } from '@/domain/language/text';
import { useState, useSyncExternalStore } from 'react';
import { describeAnchor, fileName } from '@/domain/tours/tour';
import { activeWorkspace, report, useViewer } from '@/renderer/state/store';
import { DictationButton } from '@/renderer/speech/DictationButton';
import { countText } from '@/domain/layout/nesting/format';
import { FileName } from '@/renderer/ui/FileName';
import { Panel } from '@/renderer/ui/Panel';
import { Button, IconButton, Row } from '@/renderer/ui/primitives';
import { useWorkspace } from '@/renderer/workspace/context';
import { playTour } from '@/renderer/workspace/tour';
import {
  changeDraft,
  closeDraft,
  draftFile,
  draftFolder,
  draftTour,
  moveStop,
  recordStop,
  removeStop,
  saveDraft,
  subscribeDraft,
  tourDraft,
  updateStop,
  type DraftStop,
} from './recorder';
import './tours.css';

function place(stop: DraftStop): string {
  const target = stop.target;
  if (target.kind === 'view') return tr('Saved view “{bookmark}”', { bookmark: target.bookmark });
  return target.anchor
    ? `${fileName(target.file)} · ${describeAnchor(target.anchor)}`
    : fileName(target.file);
}
/**
 * The stops of a tour being recorded or edited: each caption written or dictated, the order
 * changed, a stop removed; the active file plane added as the next stop; then played or saved.
 */
export function TourStops() {
  const draft = useSyncExternalStore(subscribeDraft, tourDraft);
  const workspace = useWorkspace();
  const [busy, setBusy] = useState(false);
  // the file plane "Add" would record, named on the button
  const activeFile = useViewer((state) => {
    const pane = activeWorkspace(state).panes.find((item) => item.id === state.activePane);
    return pane?.type === 'preview' ? pane.path : undefined;
  });
  if (!draft) return null;
  const folder = draftFolder(draft),
    file = draftFile(draft);
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    void work()
      .catch(report)
      .finally(() => setBusy(false));
  };
  const destination = draft.file
    ? tr('Saves to {fileName}', { fileName: fileName(draft.file) })
    : file && folder
      ? tr('Saves {fileName} in “{fileName2}”, beside its files', {
          fileName: fileName(file),
          fileName2: fileName(folder),
        })
      : tr('The tour saves in the folder shared by its files.');
  return (
    <Panel
      className="tour-stops"
      label={tr('Tour stops')}
      title={tr('Tour stops')}
      status={countText(draft.stops.length, 'stop')}
      onClose={closeDraft}
      closeLabel={tr('Close tour stops')}
      footer={
        <>
          <Button
            variant="secondary"
            disabled={busy || !activeFile || draft.stops.length >= 200}
            title={activeFile ? activeFile : tr('Click a file’s plane to add it as a stop.')}
            onClick={() => run(() => recordStop(workspace))}
          >
            {activeFile ? (
              <>
                {tr('Add “')}
                <FileName name={fileName(activeFile)} />”
              </>
            ) : (
              tr('Add a File Plane')
            )}
          </Button>
          <Button
            variant="secondary"
            disabled={busy || !draft.stops.length}
            onClick={() =>
              run(async () => {
                playTour(workspace, draftTour(draft));
              })
            }
          >
            {tr('Play')}
          </Button>
          <Button
            variant="primary"
            disabled={busy || !draft.stops.length || !file}
            onClick={() => run(saveDraft)}
          >
            {draft.file ? (
              <>
                {tr('Save')} <FileName name={fileName(draft.file)} />
              </>
            ) : (
              tr('Save Tour')
            )}
          </Button>
        </>
      }
    >
      <Row
        compact
        label={tr('Name')}
        control={
          <input
            aria-label={tr('Tour name')}
            placeholder={folder ? fileName(folder) : tr('Tour name')}
            value={draft.name}
            disabled={!!draft.file}
            title={draft.file ? tr('A saved tour keeps its file name.') : undefined}
            maxLength={100}
            onChange={(event) =>
              changeDraft((current) => ({ ...current, name: event.target.value }))
            }
          />
        }
      />
      <p className="tour-stops-destination muted">{destination}</p>
      {draft.stops.length ? (
        <ol className="tour-stop-list">
          {draft.stops.map((stop, index) => (
            <li key={stop.id} className="tour-stop">
              <span className="tour-stop-number tabular">{index + 1}</span>
              <div className="tour-stop-body">
                <input
                  aria-label={tr('Caption for stop {value}', { value: index + 1 })}
                  value={stop.caption}
                  maxLength={500}
                  onChange={(event) => updateStop(stop.id, { caption: event.target.value })}
                />
                <span className="muted" title={stop.target.kind === 'file' ? stop.target.file : ''}>
                  {place(stop)}
                </span>
              </div>
              <div className="tour-stop-actions">
                <DictationButton
                  target={JSON.stringify([file, stop.id])}
                  destination={tr('Caption for stop {value}: {place}', {
                    value: index + 1,
                    place: place(stop),
                  })}
                  maxLength={500}
                  onUse={(text) => updateStop(stop.id, { caption: text.trim() || stop.caption })}
                />
                <IconButton
                  icon="up"
                  label={tr('Move stop {value} earlier', { value: index + 1 })}
                  disabled={index === 0}
                  onClick={() => moveStop(stop.id, -1)}
                />
                <IconButton
                  icon="down"
                  label={tr('Move stop {value} later', { value: index + 1 })}
                  disabled={index === draft.stops.length - 1}
                  onClick={() => moveStop(stop.id, 1)}
                />
                <IconButton
                  icon="close"
                  label={tr('Remove stop {value}', { value: index + 1 })}
                  onClick={() => removeStop(stop.id)}
                />
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="tour-stops-empty muted">
          {tr(
            'Open a file and choose Add to save the current page, zoom or camera view as a stop.',
          )}
        </p>
      )}
    </Panel>
  );
}
