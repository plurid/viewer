import { tr } from '@/domain/language/text';
import { resourceStatusMessage } from '@/domain/previews/resource-status';
import { previewProblem } from '@/renderer/previews/preview-problem';
import { useEffect, useMemo, useState } from 'react';
import type { PreviewContext } from '@/renderer/previews/contracts';
import type { ShortcutFacts } from '@/domain/previews/data/shortcuts';
import { isBinaryPlist } from '@/domain/previews/data/plist';
import { readShortcut, shortcutLimit } from '@/domain/previews/data/shortcuts';
import { Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { PreviewToolbar, usePreviewCommands } from '@/renderer/previews/controls';
import { usePreviewState } from '@/renderer/previews/state';
import { report } from '@/renderer/state/store';
import TextPreview from './TextPreview';
import './inspection.css';

type Reading =
  | { status: 'loading' }
  | { status: 'ready'; shortcut: ShortcutFacts; text: boolean }
  | { status: 'failed'; message: string };

/**
 * An Internet shortcut: the address it names and its host. Viewer never loads the address; Open
 * hands a web or email address to the person's browser or mail app, through the desktop service,
 * which checks it again.
 */
export default function ShortcutPreview(context: PreviewContext) {
  const { resource, signal } = context;
  const [reading, setReading] = useState<Reading>({ status: 'loading' });
  const [source, setSource] = usePreviewState(context, 'text.source', false);
  useEffect(() => {
    let live = true;
    const size = resource.entry.size;
    const read = async () => {
      if (size > shortcutLimit) throw new Error(tr('This file is too large to be a shortcut.'));
      if (!size) return new Uint8Array();
      const response = await fetch(resource.url, {
        headers: { Range: `bytes=0-${size - 1}` },
        signal,
      });
      if (!response.ok)
        throw new Error(
          resourceStatusMessage(response.status) ?? tr('The shortcut could not be read.'),
        );
      return new Uint8Array(await response.arrayBuffer()).slice(0, shortcutLimit);
    };
    read()
      .then((bytes) => {
        if (!live) return;
        setReading({
          status: 'ready',
          shortcut: readShortcut(bytes, resource.entry.extension.toLowerCase()),
          text: bytes.length > 0 && !isBinaryPlist(bytes),
        });
      })
      .catch((error: unknown) => {
        if (live && !signal.aborted)
          setReading({
            status: 'failed',
            message: previewProblem(
              error,
              tr("Viewer couldn't read the address in this shortcut."),
            ),
          });
      });
    return () => {
      live = false;
    };
  }, [resource.url, resource.entry.size, resource.entry.extension, signal]);
  const shortcut = reading.status === 'ready' ? reading.shortcut : undefined;
  const textual = reading.status === 'ready' && reading.text;
  const open = useMemo(
    () =>
      shortcut && !shortcut.refusal
        ? () => void window.viewer.openAddress(shortcut.url).catch(report)
        : undefined,
    [shortcut],
  );
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'open-address',
          label: () =>
            shortcut?.scheme === 'mailto' ? tr('Open in Mail App') : tr('Open in Browser'),
          available: !!open,
          primary: true,
          run: () => open?.(),
        },
        {
          id: 'view-source',
          label: () => (source ? tr('Show Shortcut') : tr('Show Source')),
          aliases: ['vs'],
          available: textual,
          run: () => setSource((value) => !value),
        },
      ],
      [shortcut, open, source, textual, setSource],
    ),
  );
  if (reading.status === 'loading') return <Loading label={tr('Reading shortcut…')} />;
  if (reading.status === 'failed')
    return (
      <div className="inspection-viewer">
        <PreviewFailure
          context={context}
          icon="link"
          title={tr("Can't read this shortcut")}
          detail={reading.message}
        />
      </div>
    );
  const facts = reading.shortcut;
  const mail = facts.scheme === 'mailto';
  return (
    <div className="inspection-viewer">
      <PreviewToolbar context={context}>
        {textual && (
          <>
            <button
              type="button"
              aria-pressed={!source}
              className={source ? '' : 'selected'}
              onClick={() => setSource(false)}
            >
              {tr('Shortcut')}
            </button>
            <button
              type="button"
              aria-pressed={source}
              className={source ? 'selected' : ''}
              onClick={() => setSource(true)}
            >
              {tr('Source')}
            </button>
          </>
        )}
      </PreviewToolbar>
      {textual && source ? (
        <TextPreview {...context} commands={undefined} />
      ) : (
        <div className="inspection-scroll">
          <article className="inspection-card" aria-label={tr('Shortcut')}>
            <header>
              <h3>{facts.host || facts.url}</h3>
              {facts.scheme && <span className="inspection-badge">{facts.scheme}</span>}
            </header>
            <p className="shortcut-address">{facts.url}</p>
            <dl className="inspection-facts">
              {facts.host && (
                <div>
                  <dt>{mail ? tr('To{recipient}', { recipient: '' }) : tr('Host')}</dt>
                  <dd>{facts.host}</dd>
                </div>
              )}
            </dl>
            {facts.refusal ? (
              <p className="inspection-warning">{facts.refusal}</p>
            ) : (
              <div className="shortcut-actions">
                <button type="button" className="primary" onClick={open}>
                  {mail ? tr('Open in Mail App') : tr('Open in Browser')}
                </button>
              </div>
            )}
            <p className="inspection-note">
              {tr('Viewer does not load the address to preview it.')}
            </p>
          </article>
        </div>
      )}
    </div>
  );
}
