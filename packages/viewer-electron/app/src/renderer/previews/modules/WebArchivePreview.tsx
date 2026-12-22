import { tr } from '@/domain/language/text';
import { useCallback, useMemo, useState } from 'react';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { PreviewToolbar, usePreviewCommands } from '@/renderer/previews/controls';
import { useOfficeDocument } from '@/renderer/previews/useOfficeDocument';
import { useHtmlPreview } from '@/renderer/previews/web/useHtmlPreview';
import { Failure, Loading } from '@/renderer/ui/primitives';
import { Icon } from '@/renderer/ui/Icon';
import './mail.css';

/** A saved web page and its embedded assets served without scripts or network access. */
export default function WebArchivePreview(context: PreviewContext) {
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  const { document } = useOfficeDocument(context);
  const capability = useHtmlPreview(context, revision);
  const saved = document?.webArchive;
  usePreviewCommands(
    context,
    useMemo(
      () => [{ id: 'reload-web-archive', label: tr('Reload Saved Page'), run: reload }],
      [reload],
    ),
  );
  return (
    <div className="html-preview">
      <PreviewToolbar context={context}>
        <span className="saved-page-address" title={saved?.url}>
          {saved?.title || saved?.url || context.resource.entry.name}
          {saved?.title && saved.url && <span className="muted"> · {saved.url}</span>}
        </span>
        <button
          className="html-preview-reload"
          type="button"
          title={tr('Reload the page from the archive')}
          disabled={capability.status === 'loading' || capability.status === 'closed'}
          onClick={reload}
        >
          <Icon name="refresh" />
          {tr('Reload')}
        </button>
      </PreviewToolbar>
      {capability.status === 'ready' && !!capability.preview.blocked && (
        <p className="inline-warning" role="status">
          {tr('Content not saved in the archive is not loaded.')}
        </p>
      )}
      <div className="html-preview-panel">
        {capability.status === 'ready' ? (
          <iframe
            key={`${capability.preview.id}:${revision}`}
            className="html-preview-frame"
            title={tr('Saved page {name}', { name: context.resource.entry.name })}
            src={capability.preview.url}
            sandbox=""
            referrerPolicy="no-referrer"
            allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
            tabIndex={context.interactive ? 0 : -1}
            style={{ pointerEvents: context.interactive ? 'auto' : 'none' }}
          />
        ) : capability.status === 'loading' ? (
          <Loading label={tr('Opening saved page…')} />
        ) : (
          <Failure
            icon="code"
            title={tr("Can't show this saved page")}
            detail={
              capability.status === 'error' ? capability.message : tr('This preview is closed.')
            }
            onRetry={capability.status === 'error' ? reload : undefined}
          />
        )}
      </div>
    </div>
  );
}
