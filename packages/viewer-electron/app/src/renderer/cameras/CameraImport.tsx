import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CameraDevice,
  CameraImportResult,
  CameraItem,
  CameraState,
} from '@/domain/files/cameras';
import { cameraImportLimit } from '@/domain/files/cameras';
import { formatBytes } from '@/domain/files/entries';
import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { plural } from '@/domain/plural';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { DestinationField } from '@/renderer/ui/DestinationField';
import { errorText } from '@/renderer/ui/error-text';
import { Dialog, Empty } from '@/renderer/ui/primitives';
import { Thumbnail } from './Thumbnail';
import './camera-import.css';

const cell = { width: 116, height: 140 };

/** What to do before a device can be read, in its own words. */
function waiting(state: CameraState | undefined, name: string): { title: string; detail?: string } {
  if (state === 'locked')
    return {
      title: tr('{name} is locked', { name }),
      detail: tr('Unlock it, and choose Trust if it asks about this computer.'),
    };
  if (state === 'gone') return { title: tr('{name} was disconnected', { name }) };
  if (state === 'failed')
    return {
      title: tr('{name} could not be opened', { name }),
      detail: tr('Unplug it, plug it in again, and close other apps that are importing from it.'),
    };
  return { title: tr('Reading {name}…', { name }) };
}

function resultText(result: CameraImportResult): string {
  const parts: string[] = [];
  if (result.saved.length)
    parts.push(tr('Imported {items}', { items: plural(result.saved.length, 'item') }));
  if (result.skipped) parts.push(tr('{count} already there', { count: result.skipped }));
  if (result.cancelled) parts.push(tr('Import canceled'));
  return parts.join(' · ');
}

/**
 * IMPORT FROM PHONE OR CAMERA: the devices connected to this Mac, the photos and videos on one,
 * newest first, and a folder to put copies in. The device is only read.
 */
export function CameraImport({
  folder,
  onShow,
  onClose,
}: {
  folder: string;
  onShow(paths: string[]): Promise<void>;
  onClose(): void;
}) {
  const [devices, setDevices] = useState<CameraDevice[]>();
  const [device, setDevice] = useState('');
  const [state, setState] = useState<CameraState>();
  const [items, setItems] = useState<CameraItem[]>([]);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [destination, setDestination] = useState(folder);
  const [skipExisting, setSkipExisting] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number; fraction: number }>();
  const [result, setResult] = useState<CameraImportResult>();
  const [error, setError] = useState('');
  const chosen = useRef('');
  const anchor = useRef(0);
  const scroll = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(5);

  const choose = (id: string) => {
    chosen.current = id;
    setDevice(id);
    setState('opening');
    setItems([]);
    setSelected(new Set());
    setResult(undefined);
    void window.viewer
      .camera({ kind: 'open', device: id })
      .catch((failure) => setError(errorText(failure)));
  };
  const chooseRef = useRef(choose);
  chooseRef.current = choose;
  useEffect(() => {
    const remove = window.viewer.onEvent((event) => {
      if (event.type !== 'camera') return;
      const heard = event.event;
      if (heard.kind === 'devices') {
        setDevices(heard.devices);
        // the only device there is, or the first to be plugged in, needs no choosing
        const first = heard.devices[0];
        const shown = heard.devices.some((item) => item.id === chosen.current);
        if (first && !shown) chooseRef.current(first.id);
      } else if (heard.kind === 'state') {
        if (heard.device !== chosen.current) return;
        setState(heard.state);
        if (heard.state !== 'gone') return;
        // plugged in again, it is opened again
        chosen.current = '';
        setItems([]);
        setSelected(new Set());
      } else if (heard.kind === 'items') {
        if (heard.device === chosen.current) setItems((before) => [...before, ...heard.items]);
      } else if (heard.kind === 'progress') setProgress(heard);
      else setError(tr('Viewer lost its connection to the device. Open this window again.'));
    });
    void window.viewer.camera({ kind: 'start' }).catch((failure) => setError(errorText(failure)));
    return () => {
      remove();
      void window.viewer.camera({ kind: 'stop' }).catch(() => {});
    };
  }, []);

  const shown = useMemo(
    () => items.toSorted((a, b) => (b.taken ?? 0) - (a.taken ?? 0) || b.id - a.id),
    [items],
  );
  const size = useMemo(
    () => shown.reduce((sum, item) => (selected.has(item.id) ? sum + item.size : sum), 0),
    [shown, selected],
  );
  const ready = shown.length > 0;
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const measure = () => setColumns(Math.max(1, Math.floor(element.clientWidth / cell.width)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ready]);
  const rows = useVirtualizer({
    count: Math.ceil(shown.length / columns),
    getScrollElement: () => scroll.current,
    estimateSize: () => cell.height,
    overscan: 2,
  });

  const pick = (index: number, range: boolean) => {
    const from = range ? Math.min(anchor.current, index) : index;
    const to = range ? Math.max(anchor.current, index) : index;
    setSelected((before) => {
      const next = new Set(before);
      const id = shown[index]!.id;
      if (!range && next.has(id)) next.delete(id);
      else for (const item of shown.slice(from, to + 1)) next.add(item.id);
      return next;
    });
    if (!range) anchor.current = index;
  };
  const start = async () => {
    setError('');
    setResult(undefined);
    setProgress({ done: 0, total: selected.size, fraction: 0 });
    try {
      const answer = await window.viewer.camera({
        kind: 'import',
        items: shown.filter((item) => selected.has(item.id)).map((item) => item.id),
        destination,
        skipExisting,
      });
      const finished = answer as CameraImportResult;
      setResult(finished);
      if (!finished.cancelled && !finished.failed.length) setSelected(new Set());
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setProgress(undefined);
    }
  };
  const name = devices?.find((item) => item.id === device)?.name || tr('The device');
  const all = shown.length > 0 && selected.size === shown.length;
  const importing = !!progress;
  const date = useMemo(
    () => new Intl.DateTimeFormat(currentLanguage(), { dateStyle: 'medium', timeStyle: 'short' }),
    [],
  );
  const message = waiting(state, name);
  return (
    <Dialog title={tr('Import from Phone or Camera')} onClose={onClose} className="camera-import">
      {!!devices?.length && (
        <div className="camera-import-bar">
          {devices.length > 1 ? (
            <ChoiceButton
              label={tr('Device')}
              value={device}
              choices={devices.map((item) => ({ value: item.id, label: item.name }))}
              disabled={importing}
              onChoose={choose}
            />
          ) : (
            <strong>{name}</strong>
          )}
          <span className="muted">
            {selected.size
              ? tr('{selected} of {total} selected · {size}', {
                  selected: selected.size.toLocaleString(currentLanguage()),
                  total: shown.length.toLocaleString(currentLanguage()),
                  size: formatBytes(size),
                })
              : ready && plural(shown.length, 'item')}
          </span>
          <button
            type="button"
            disabled={!ready || importing}
            onClick={() => setSelected(all ? new Set() : new Set(shown.map((item) => item.id)))}
          >
            {all ? tr('Select None') : tr('Select All')}
          </button>
        </div>
      )}
      {ready ? (
        <div
          ref={scroll}
          className="camera-import-items"
          role="listbox"
          aria-multiselectable
          aria-label={tr('Photos and videos on {name}', { name })}
        >
          <div style={{ height: rows.getTotalSize() }}>
            {rows.getVirtualItems().map((row) => (
              <div
                key={row.key}
                className="camera-import-row"
                role="presentation"
                style={{ transform: `translateY(${row.start}px)`, height: cell.height }}
              >
                {shown.slice(row.index * columns, (row.index + 1) * columns).map((item, column) => (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={selected.has(item.id)}
                    className="camera-import-item"
                    style={{ width: cell.width }}
                    disabled={importing}
                    title={[
                      item.name,
                      item.taken && date.format(item.taken),
                      formatBytes(item.size),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    onClick={(event) => pick(row.index * columns + column, event.shiftKey)}
                  >
                    <Thumbnail item={item} />
                    <span>{item.name}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="camera-import-empty">
          {!devices?.length ? (
            <Empty
              icon="image"
              title={devices ? tr('No phone or camera is connected') : tr('Looking for devices…')}
              detail={tr(
                'Connect an iPhone, an iPad or a camera with its cable, then unlock it. Android phones do not share their photos this way.',
              )}
            />
          ) : state === 'ready' ? (
            <Empty icon="image" title={tr('{name} has no photos or videos', { name })} />
          ) : (
            <Empty icon="image" title={message.title} detail={message.detail} />
          )}
        </div>
      )}
      <div className="camera-import-options">
        <DestinationField
          label={tr('Import into')}
          path={destination}
          onChange={setDestination}
          disabled={importing}
        />
        <label className="camera-import-check">
          <input
            type="checkbox"
            checked={skipExisting}
            disabled={importing}
            onChange={(event) => setSkipExisting(event.target.checked)}
          />
          <span>{tr('Skip items the folder already has')}</span>
        </label>
        {progress && (
          <progress
            max={1}
            value={(progress.done + progress.fraction) / Math.max(1, progress.total)}
            aria-label={tr('Importing')}
          />
        )}
        {result && !!resultText(result) && (
          <p role="status" className="camera-import-result">
            {resultText(result)}
            {!!result.saved.length && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  void onShow(result.saved.slice(0, 100));
                }}
              >
                {tr('Show in Folder')}
              </button>
            )}
          </p>
        )}
        {result?.failed.slice(0, 5).map((item) => (
          <p className="error" key={item.name}>
            {item.name}: {trMessage(item.reason)}
          </p>
        ))}
        {result?.kept && (
          <p className="error">
            {tr('An unfinished item could not go to the Trash. It is kept at {path}.', {
              path: result.kept,
            })}
          </p>
        )}
        {!!result && result.failed.length > 5 && (
          <p className="error">
            {tr('{count} more could not be imported.', { count: result.failed.length - 5 })}
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        )}
      </div>
      <footer>
        {importing ? (
          <button
            type="button"
            onClick={() => void window.viewer.camera({ kind: 'cancel' }).catch(() => {})}
          >
            {tr('Cancel Import')}
          </button>
        ) : (
          <button type="button" onClick={onClose}>
            {tr('Close')}
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={
            importing || !selected.size || selected.size > cameraImportLimit || !destination
          }
          onClick={() => void start()}
        >
          {selected.size
            ? tr('Import {items}', { items: plural(selected.size, 'item') })
            : tr('Import')}
        </button>
      </footer>
    </Dialog>
  );
}
