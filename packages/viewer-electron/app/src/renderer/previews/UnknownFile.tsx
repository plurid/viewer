import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useMemo, useState } from 'react';
import type { ComponentType } from 'react';
import type { FileEntry, Resource } from '@/domain/contracts';
import type { FileGuess } from '@/domain/files/file-guess';
import type { FileIdentity } from '@/domain/files/signatures';
import type { HeaderDetail } from '@/domain/files/binary-headers';
import type { PreviewContext, PreviewModule } from './contracts';
import {
  confirmedFormats,
  directoryProbe,
  identifyBytes,
  identifyProbe,
} from '@/domain/files/signatures';
import { headerDetails } from '@/domain/files/binary-headers';
import {
  splitArchiveAdvice,
  splitArchivePart,
  splitArchivePartLabel,
} from '@/domain/files/archive-limits';
import type { SplitArchivePart } from '@/domain/files/archive-limits';
import { previewProblem } from './preview-problem';
import { menuCase } from '@/domain/title-case';
import { ErrorBoundary } from '@/renderer/ui/primitives';
import { ExtractHere } from './ExtractHere';
import { getState, report, useViewer } from '@/renderer/state/store';
import { choosePreview, previewModules } from './registry';
import { loadedPreviewModule, preloadPreviewModule } from './module-loading';
import { HexView } from './HexView';

/** The MIME type the media module reads to choose a player, for the formats Chromium plays. */
const playable: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  aac: 'audio/aac',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
};
/**
 * Formats whose preview reads a misnamed file from its bytes, each opened that way. The desktop
 * service goes by extension for Office layout and content, document extraction, camera RAW
 * renditions and media compatibility copies: for those, Show as first has it confirm the format
 * from the file's own bytes (`confirmedFormats`). Others, Ogg video among them, are named, not
 * shown.
 */
const showable = new Set([
  'sqlite',
  'pdf',
  'djvu',
  'zip',
  'jar',
  'apk',
  'tar',
  'tgz',
  'png',
  'jpg',
  'gif',
  'webp',
  'bmp',
  'ico',
  'avif',
  'heic',
  'heif',
  'tiff',
  'psd',
  'jxl',
  'h5',
  'mat',
  'jp2',
  'icns',
  'exr',
  'ttf',
  'otf',
  'woff',
  'woff2',
  'plist',
  ...Object.keys(playable),
]);
/** The image module bounds pixels by the dimensions a resource carries, which a misnamed image's
 * lacks; the rendered module's decoder bounds them itself. */
const rendered = () => previewModules.find((module) => module.id === 'rendered-image');

interface Shown {
  entry: FileEntry;
  module: PreviewModule;
  /** The desktop service reads this format by extension, once the file's bytes confirm it. */
  confirmed: boolean;
}
/** The preview of a file as `extension`, when its module reads the bytes of a misnamed file or the
 * desktop service confirms the format from them. */
function showAs(entry: FileEntry, extension?: string | null): Shown | undefined {
  if (!extension || extension === entry.extension) return undefined;
  const confirmed = confirmedFormats.has(extension);
  if (!confirmed && !showable.has(extension)) return undefined;
  const shown = { ...entry, extension, mime: playable[extension] ?? entry.mime };
  const module = choosePreview(shown);
  if (module.id === 'fallback') return undefined;
  return {
    entry: shown,
    module: module.id === 'image' ? (rendered() ?? module) : module,
    confirmed,
  };
}
/** "a SQLite database", "an EPUB book", "MP3 audio". */
const withArticle = (label: string) =>
  /(?:audio|video|data|media)$/.test(label)
    ? label
    : `${/^(?:[aeiou]|LZ4|xz)/i.test(label) ? 'an' : 'a'} ${label}`;

type GuessState =
  | { kind: 'idle' }
  | { kind: 'asking' }
  | { kind: 'answered'; guess: FileGuess }
  | { kind: 'refused'; message: string }
  | { kind: 'failed'; message: string };

/**
 * A file no preview reads: what its first bytes say it is, the preview that reads such bytes in
 * place, and, asked for, the prompt model's guess.
 */
export function UnknownFile(context: PreviewContext) {
  const { resource, signal } = context;
  const [identity, setIdentity] = useState<FileIdentity>();
  const [details, setDetails] = useState<readonly HeaderDetail[]>([]);
  // a part of a split archive is named as that: no preview reads one, whatever its bytes look like
  const [part, setPart] = useState<SplitArchivePart | undefined>(() =>
    splitArchivePart(resource.entry.name),
  );
  const [shown, setShown] = useState<{
    resource: Resource;
    Preview: ComponentType<PreviewContext>;
  }>();
  const [refusal, setRefusal] = useState('');
  const [guess, setGuess] = useState<GuessState>({ kind: 'idle' });
  const settings = useViewer((state) => state.settings.settings);
  const provider = useMemo(
    () =>
      settings.providers.find((item) => item.id === settings.prompts.providerID) ??
      settings.providers[0],
    [settings.providers, settings.prompts.providerID],
  );
  useEffect(() => {
    let live = true;
    const read = async (at: number, length: number) => {
      const response = await fetch(resource.url, {
        headers: { Range: `bytes=${at}-${at + length - 1}` },
        signal,
      });
      if (!response.ok) throw new Error(tr('The file could not be read.'));
      return new Uint8Array(await response.arrayBuffer());
    };
    void read(0, identifyProbe)
      .then(async (head) => {
        // a compound file names its kind in a directory often past the head
        const probe = directoryProbe(head, resource.entry.size);
        const directory = probe && (await read(probe.at, probe.length).catch(() => undefined));
        if (!live) return;
        setPart(splitArchivePart(resource.entry.name, head));
        setIdentity(identifyBytes(head, resource.entry.name, directory));
        setDetails(headerDetails(head));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [resource.url, resource.entry.name, resource.entry.size, signal]);
  const show = (target: Shown) => {
    const ready = loadedPreviewModule(target.module);
    if (ready && !target.confirmed) {
      setShown({ resource: { ...resource, entry: target.entry }, Preview: ready });
      return;
    }
    setRefusal('');
    void Promise.all([
      target.confirmed
        ? window.viewer.resourceFormat(resource.id, target.entry.extension)
        : { ...resource, entry: target.entry },
      ready ?? preloadPreviewModule(target.module),
    ]).then(
      ([confirmed, Preview]) => {
        if (!signal.aborted) setShown({ resource: confirmed, Preview });
      },
      (error: unknown) => {
        if (!signal.aborted)
          setRefusal(
            previewProblem(
              error,
              tr("Viewer couldn't open this file in the chosen format."),
              target.entry.extension,
            ),
          );
      },
    );
  };
  const ask = () => {
    setGuess({ kind: 'asking' });
    void window.viewer.identifyFile(resource.entry.path).then(
      (answer) => {
        if (!signal.aborted) setGuess({ kind: 'answered', guess: answer });
      },
      (error: { code?: string }) => {
        if (signal.aborted) return;
        const refused = error?.code === 'MODEL_DATA_PERMISSION_REQUIRED';
        const message = previewProblem(
          error,
          refused
            ? tr(
                'Allow this provider to receive the selected data in Settings before asking it to identify this file.',
              )
            : tr("The model couldn't identify this file."),
        );
        setGuess({ kind: refused ? 'refused' : 'failed', message });
      },
    );
  };
  if (shown) {
    const { Preview } = shown;
    return (
      <ErrorBoundary>
        <Preview {...context} resource={shown.resource} />
      </ErrorBoundary>
    );
  }
  const own = part ? undefined : showAs(resource.entry, identity?.extension);
  const proposed =
    guess.kind === 'answered' && !part ? showAs(resource.entry, guess.guess.extension) : undefined;
  const named = part
    ? tr(splitArchiveAdvice)
    : identity?.extension && identity.extension !== resource.entry.extension && !own
      ? tr('Viewer previews it when its name ends in .{extension}.', {
          extension: identity.extension,
        })
      : undefined;
  return (
    <div className="unknown-file">
      <section className="unknown-file-summary" aria-label={tr('What the file holds')}>
        <strong>
          {part
            ? splitArchivePartLabel(part)
            : identity
              ? tr('Looks like {withArticle}', { withArticle: withArticle(identity.label) })
              : tr('No preview for this kind of file')}
        </strong>
        {named && <p>{named}</p>}
        {details.length > 0 && (
          <dl className="inspection-facts">
            {details.map((detail) => (
              <div key={detail.label}>
                <dt>{detail.label}</dt>
                <dd>{detail.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="empty-actions">
          {part && <ExtractHere context={context} />}
          {identity && own && (
            <button onClick={() => show(own)}>
              {menuCase(tr('Show as {label}', { label: identity.label }))}
            </button>
          )}
          {context.openInApp && getState().bootstrap.platform === 'darwin' && (
            <button
              onClick={() => {
                void window.viewer.nativeFilePanel('preview', [resource.entry.path]).catch(report);
              }}
            >
              {tr('Quick Look in macOS')}
            </button>
          )}
          {context.openInApp && (
            <button onClick={context.openInApp}>{tr('Open in Default App')}</button>
          )}
          {context.openInApp && provider && (guess.kind === 'idle' || guess.kind === 'asking') && (
            <button disabled={guess.kind === 'asking'} onClick={ask}>
              {guess.kind === 'asking'
                ? tr('Asking {name}…', { name: provider.name })
                : tr('Ask {name}', { name: provider.name })}
            </button>
          )}
        </div>
        {refusal && <p role="alert">{refusal}</p>}
        {guess.kind === 'answered' && (
          <>
            <p role="status">
              {tr('{provider} suggests: {kind}', {
                provider: guess.guess.provider,
                kind: guess.guess.kind,
              })}
              {guess.guess.extension && ` (.${guess.guess.extension})`}.
              {guess.guess.apps.length > 0 &&
                tr(' Opens in {apps}.', { apps: guess.guess.apps.join(', ') })}
              {guess.guess.note && ` ${guess.guess.note}`}
            </p>
            {proposed && (
              <div className="empty-actions">
                <button onClick={() => show(proposed)}>
                  {menuCase(tr('Show as {kind}', { kind: guess.guess.kind }))}
                </button>
              </div>
            )}
          </>
        )}
        {(guess.kind === 'refused' || guess.kind === 'failed') && (
          <>
            <p role="alert">{trMessage(guess.message)}</p>
            <div className="empty-actions">
              {guess.kind === 'refused' && (
                <button
                  onClick={() =>
                    void window.viewer.openSettings('settings.providers').catch(report)
                  }
                >
                  {tr('Review in Settings')}
                </button>
              )}
              <button onClick={ask}>{tr('Ask Again')}</button>
            </div>
          </>
        )}
      </section>
      <HexView context={context} />
    </div>
  );
}
