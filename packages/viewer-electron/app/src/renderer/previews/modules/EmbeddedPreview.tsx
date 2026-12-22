import { tr, trMessage } from '@/domain/language/text';
import { previewProblem } from '@/renderer/previews/preview-problem';
import { lazy, Suspense, useEffect, useState } from 'react';
import type { ComponentType } from 'react';
import type { Resource } from '@/domain/contracts';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { choosePreview, previewModules } from '@/renderer/previews/registry';
import { preloadPreviewModule } from '@/renderer/previews/module-loading';
import { Empty, Failure, Loading } from '@/renderer/ui/primitives';
import { NativeOpenActions } from '@/renderer/ui/navigation/NativeOpenActions';
import {
  embeddedFacts,
  embeddedFormat,
  embeddedPictures,
  embeddedSummary,
  embeddedPDFLimit,
  iWorkPDF,
} from '@/domain/previews/documents/embedded';
import type { EmbeddedFacts, EmbeddedFormat } from '@/domain/previews/documents/embedded';
import ImagePreview from './ImagePreview';
import { memberText } from './package-parts';
import FixedPages from './FixedPages';

const PDFPreview = lazy(() => import('./PDFPreview'));

type Reading =
  | { state: 'reading' }
  | { state: 'fixed'; facts: EmbeddedFacts; parts: (string | undefined)[]; names: Set<string> }
  | { state: 'shown' | 'pdf'; preview: Resource; facts: EmbeddedFacts }
  | { state: 'missing'; facts: EmbeddedFacts }
  | { state: 'other'; Viewer: ComponentType<PreviewContext> }
  | { state: 'failed'; error: string };

export default function EmbeddedPreview(context: PreviewContext) {
  const { resource, services, allowHex } = context;
  const format = embeddedFormat(resource.entry.extension) as EmbeddedFormat;
  const [reading, setReading] = useState<Reading>({ state: 'reading' });
  useEffect(() => {
    let live = true,
      owned: Resource | undefined;
    setReading({ state: 'reading' });
    void (async () => {
      const listing = await services.archive(resource.id).catch(async (error: unknown) => {
        // a `.key` file is as often a PEM or DER private key: hand it on without reading its bytes
        if (format === 'key' && !resource.entry.directory) return undefined;
        if (resource.entry.directory || (await services.read(resource.id, 4096)).binary)
          throw error;
        return undefined;
      });
      if (!listing) {
        const others = previewModules.filter((module) => module.id !== 'embedded');
        const Viewer = await preloadPreviewModule(choosePreview(resource.entry, others));
        if (live) setReading({ state: 'other', Viewer });
        return;
      }
      if (live && format === 'key' && !resource.entry.directory) allowHex?.();
      const names = listing.entries.map((entry) => entry.name);
      const facts = await embeddedFacts(format, names, (name) =>
        memberText(services, resource.id, name),
      ).catch((): EmbeddedFacts => ({}));
      if (!live) return;
      if (facts.fixed) {
        setReading({ state: 'fixed', facts, parts: facts.fixed, names: new Set(names) });
        return;
      }
      const candidates = embeddedPictures(format, listing.entries);
      if (
        listing.entries.some(
          (entry) => entry.name === iWorkPDF && entry.previewable && entry.size <= embeddedPDFLimit,
        )
      )
        candidates.unshift(iWorkPDF);
      for (const name of candidates) {
        if (!live) return;
        const preview = await services.archiveEntry(resource.id, name).catch(() => undefined);
        if (!preview) continue;
        if (!live) {
          void services.release(preview.id).catch(() => {});
          return;
        }
        owned = preview;
        setReading({ state: name === iWorkPDF ? 'pdf' : 'shown', preview, facts });
        return;
      }
      if (live) setReading({ state: 'missing', facts });
    })().catch((error: unknown) => {
      if (live)
        setReading({
          state: 'failed',
          error: previewProblem(error, tr("Viewer couldn't read the preview stored in this file.")),
        });
    });
    return () => {
      live = false;
      if (owned) void services.release(owned.id).catch(() => {});
    };
  }, [resource.id, resource.entry, services, format, allowHex]);
  if (reading.state === 'reading') return <Loading label={tr('Reading the saved preview…')} />;
  if (reading.state === 'other') return <reading.Viewer {...context} />;
  if (reading.state === 'failed')
    return (
      <Failure
        icon="file"
        title={tr("Can't read this document")}
        detail={reading.error}
        onRetry={context.retry}
      >
        <NativeOpenActions path={resource.entry.path} />
      </Failure>
    );
  const summary = embeddedSummary(format, reading.facts).split(' · ').map(trMessage).join(' · ');
  if (reading.state === 'fixed')
    return (
      <FixedPages context={context} parts={reading.parts} names={reading.names} summary={summary} />
    );
  if (reading.state === 'pdf')
    return (
      <div className="embedded-viewer">
        <p className="embedded-caption">
          <span>{summary}</span>
          <span className="muted">{tr('Saved PDF preview')}</span>
        </p>
        <Suspense fallback={<Loading label={tr('Opening saved pages…')} />}>
          <PDFPreview
            {...context}
            resource={reading.preview}
            printable={false}
            editing={undefined}
            editPDF={undefined}
            optimize={undefined}
            relationships={undefined}
          />
        </Suspense>
      </div>
    );
  if (reading.state === 'missing')
    return (
      <Empty icon="image" title={tr('No preview image in this document')} detail={summary}>
        <NativeOpenActions path={resource.entry.path} />
      </Empty>
    );
  return (
    <div className="embedded-viewer">
      {/* a caption, so the plane's header keeps one row: the picture's own zoom controls */}
      <p className="embedded-caption">
        <span>{summary}</span>
        <span className="muted">{tr('The image this document saved, not a live rendering')}</span>
      </p>
      <ImagePreview
        {...context}
        resource={reading.preview}
        editing={undefined}
        optimize={undefined}
        editImage={undefined}
        rotatedCopy={undefined}
      />
    </div>
  );
}
