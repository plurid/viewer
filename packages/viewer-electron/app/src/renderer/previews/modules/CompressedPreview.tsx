import { tr } from '@/domain/language/text';
import { previewProblem } from '@/renderer/previews/preview-problem';
import { useContext, useEffect, useId, useMemo, useState } from 'react';
import type { ComponentType } from 'react';
import type { ArchiveEntry, FileEntry, Resource } from '@/domain/contracts';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { PreviewFrameContext } from '@/renderer/previews/controls';
import { ExtractHere } from '@/renderer/previews/ExtractHere';
import { choosePreview } from '@/renderer/previews/registry';
import { preloadPreviewModule } from '@/renderer/previews/module-loading';
import { Empty, Failure, Loading } from '@/renderer/ui/primitives';
import { NativeOpenActions } from '@/renderer/ui/navigation/NativeOpenActions';
import { formatBytes } from '@/domain/files/entries';
import { gzipLimits, compressedMember, streamCompression } from '@/domain/files/containers';

/** Compressed files expand for text, code, data, logs and documents written as
 * text. Other kinds are described by name and size. */
const textModules = [
  'circuit',
  'math',
  'text',
  'records',
  'map',
  'subtitles',
  'cards',
  'notebook',
  'bibliography',
];

type Expansion =
  | { state: 'reading' }
  | { state: 'shown'; shown: Resource; Viewer: ComponentType<PreviewContext> }
  | { state: 'described'; member: ArchiveEntry }
  | { state: 'failed'; error: string };

/** The file a gzip stream holds, as the registry chooses its preview. A numbered rotation,
 * `access.log.2`, reads as the file it rotated. */
function memberEntry(file: FileEntry, member: string): FileEntry {
  const name = /\.[^.]+\.\d+$/.test(member) ? member.replace(/\.\d+$/, '') : member;
  const extension = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  return { ...file, name, extension, mime: '' };
}

/**
 * A single compressed file, `notes.txt.gz`, shown read-only with the preview of the file it
 * holds. The desktop expands at most 8 MB and stops a stream that grows past that.
 */
export default function CompressedPreview(context: PreviewContext) {
  const { resource, services } = context;
  const member = compressedMember(resource.entry.name) ?? resource.entry.name;
  const codec = { gz: 'gzip', xz: 'XZ', bz2: 'BZip2', zst: tr('Zstandard') }[
    streamCompression(resource.entry.name) ?? 'gz'
  ];
  const label = codec === 'gzip' ? tr('Gzip') : codec;
  const inner = useMemo(() => memberEntry(resource.entry, member), [resource.entry, member]);
  const module = choosePreview(inner);
  const readable = textModules.includes(module.id);
  const [expansion, setExpansion] = useState<Expansion>({ state: 'reading' });
  const { details } = useContext(PreviewFrameContext);
  const detailID = useId();
  const expandedDetail =
    expansion.state === 'shown'
      ? tr('Expanded from {codec} · {formatBytes}', {
          codec,
          formatBytes: formatBytes(expansion.shown.entry.size),
        })
      : '';
  useEffect(
    () => details(detailID, expandedDetail ? [expandedDetail] : []),
    [details, detailID, expandedDetail],
  );
  useEffect(() => {
    let live = true,
      owned: Resource | undefined;
    void (async () => {
      const listed = (await services.archive(resource.id)).entries[0];
      if (!listed) throw new Error(tr('This gzip file holds no file.'));
      if (!readable || !listed.previewable) {
        if (live) setExpansion({ state: 'described', member: listed });
        return;
      }
      const loading = preloadPreviewModule(module);
      loading.catch(() => {});
      const child = await services.archiveEntry(resource.id, listed.name);
      if (!live) {
        void services.release(child.id).catch(() => {});
        return;
      }
      owned = child;
      const Viewer = await loading;
      // previewed as the file it holds, under the name the registry chose it by
      const shown = {
        ...child,
        entry: { ...child.entry, name: inner.name, extension: inner.extension },
      };
      if (live) setExpansion({ state: 'shown', shown, Viewer });
    })().catch((error) => {
      if (live)
        setExpansion({
          state: 'failed',
          error: previewProblem(
            error,
            tr("Viewer couldn't read the compressed data in this file."),
          ),
        });
    });
    return () => {
      live = false;
      if (owned) void services.release(owned.id).catch(() => {});
    };
  }, [resource.id, services, readable, module, inner]);
  if (expansion.state === 'reading') return <Loading label={tr('Expanding compressed file…')} />;
  if (expansion.state === 'failed')
    return (
      <Failure icon="archive" title={member} detail={expansion.error} onRetry={context.retry}>
        <ExtractHere context={context} />
        <NativeOpenActions path={resource.entry.path} />
      </Failure>
    );
  if (expansion.state === 'described') {
    const size = formatBytes(expansion.member.size);
    const limit = formatBytes(gzipLimits.expanded);
    const detail = readable
      ? tr('{label}-compressed, {size} expanded. Viewer expands up to {limit} for a preview.', {
          label,
          size,
          limit,
        })
      : tr(
          '{label}-compressed, {size} expanded. Viewer shows the text, code and data {codec} holds.',
          { label, size, codec },
        );
    return (
      <Empty icon="archive" title={expansion.member.name} detail={detail}>
        <ExtractHere context={context} />
        <NativeOpenActions path={resource.entry.path} />
      </Empty>
    );
  }
  const { shown, Viewer } = expansion;
  return (
    <div className="compressed-viewer">
      <Viewer {...context} resource={shown} editing={undefined} />
    </div>
  );
}
