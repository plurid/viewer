import { currentLanguage, tr } from '@/domain/language/text';
import { resourceStatusMessage } from '@/domain/previews/resource-status';
import { fontLoadFailure as unloadable } from '@/domain/previews/reader-problem';
import { previewProblem, reportPreviewProblem } from '@/renderer/previews/preview-problem';
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { PreviewToolbar } from '@/renderer/previews/controls';
import { usePreviewState } from '@/renderer/previews/state';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import {
  FontError,
  fontByteLimit,
  fontFormatLabels,
  readFontInfo,
  specimenCharacters,
} from '@/domain/previews/fonts/sfnt';
import type { FontInfo } from '@/domain/previews/fonts/sfnt';

type FontFact = [label: string, value: string | undefined];
type FontLoad =
  | { status: 'loading' }
  | { status: 'failed'; url: string; detail: string }
  | { status: 'ready'; url: string; family: string; info?: FontInfo; unread?: string };

const sampleSizes = [16, 24, 36, 48, 72, 96];
const defaultSize = 48;
const pangram = tr('The quick brown fox jumps over the lazy dog');
const figures = '0123456789 .,:;!? &@#$%*+=/ ()[]{} \'"';
const oversized = tr('Viewer shows fonts up to 32 MB.');

// Each face gets its own family, so two previews of different files never share a name.
let families = 0;

export default function FontPreview(context: PreviewContext) {
  const { resource, signal } = context;
  const [storedSize, setSize] = usePreviewState(context, 'font.size', defaultSize);
  const [sample, setSample] = usePreviewState(context, 'font.sample', '');
  const [load, setLoad] = useState<FontLoad>({ status: 'loading' });
  const tooLarge = resource.entry.size > fontByteLimit;
  useEffect(() => {
    if (tooLarge) return;
    const abort = new AbortController();
    const cancel = () => abort.abort();
    if (signal.aborted) abort.abort();
    else signal.addEventListener('abort', cancel, { once: true });
    const url = resource.url;
    const family = `viewer-font-${++families}`;
    let face: FontFace | undefined;
    void (async () => {
      try {
        const bytes = await fontBytes(url, abort.signal);
        const details = readFontInfo(bytes).then(
          (info) => ({ info, unread: info.unread }),
          (error: unknown) => ({
            info: undefined,
            unread: previewProblem(error, tr('Its tables could not be read.')),
          }),
        );
        face = new FontFace(family, bytes);
        try {
          await face.load();
        } catch (error) {
          reportPreviewProblem(error);
          const { unread } = await details;
          throw new FontError(unread ? `${unloadable} ${unread}` : unloadable);
        }
        if (abort.signal.aborted) return;
        document.fonts.add(face);
        const { info, unread } = await details;
        if (!abort.signal.aborted) setLoad({ status: 'ready', url, family, info, unread });
      } catch (error) {
        if (abort.signal.aborted) return;
        const detail = previewProblem(error, unloadable);
        setLoad({ status: 'failed', url, detail });
      }
    })();
    return () => {
      abort.abort();
      signal.removeEventListener('abort', cancel);
      if (face) document.fonts.delete(face);
    };
  }, [tooLarge, resource.url, signal]);
  if (tooLarge)
    return (
      <PreviewFailure
        context={context}
        icon="text"
        title={tr('Font too large to show')}
        detail={oversized}
      />
    );
  // a result for an earlier resource is never shown as this one's
  const current = load.status !== 'loading' && load.url === resource.url ? load : undefined;
  if (current?.status === 'failed')
    return (
      <PreviewFailure
        context={context}
        icon="text"
        title={tr("Can't load this font")}
        detail={current.detail}
      />
    );
  if (current?.status !== 'ready') return <Loading label={tr('Loading font…')} />;
  const size = sampleSizes.includes(storedSize) ? storedSize : defaultSize;
  const fontStyle: CSSProperties = { fontFamily: `"${current.family}"` };
  const { info, unread } = current;
  const coverage = info?.coverage;
  const facts: FontFact[] = [
    [tr('Family'), info?.names.family],
    [tr('Style'), info?.names.style],
    [tr('Full name'), info?.names.fullName],
    [tr('Version'), info?.names.version],
    [tr('Designer'), info?.names.designer],
    [tr('Manufacturer'), info?.names.manufacturer],
    [tr('Copyright'), info?.names.copyright],
    [tr('Glyphs'), info?.glyphs?.toLocaleString(currentLanguage())],
    [tr('Format'), info ? formatText(info) : resource.entry.extension.toUpperCase()],
  ];
  return (
    <div className="font-viewer">
      <PreviewToolbar context={context}>
        <ChoiceButton
          label={tr('Sample size')}
          value={String(size)}
          choices={sampleSizes.map((value) => ({
            value: String(value),
            label: tr('{value} px', { value }),
          }))}
          onChoose={(value) => setSize(Number(value))}
        />
      </PreviewToolbar>
      <div className="font-scroll">
        <input
          className="font-sample-field"
          aria-label={tr('Sample text')}
          placeholder={pangram}
          maxLength={200}
          value={sample}
          onChange={(event) => setSample(event.target.value)}
        />
        <section
          className="font-specimen"
          aria-label={tr('Specimen')}
          style={{ ...fontStyle, fontSize: size }}
        >
          <p>{sample || pangram}</p>
          <p>{figures}</p>
        </section>
        <dl className="font-facts">
          {facts.map(
            ([label, value]) =>
              value && (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ),
          )}
        </dl>
        {unread && (
          <p className="muted">
            {tr("Viewer can't read this font's details. {unread}", { unread })}
          </p>
        )}
        <section className="font-characters" aria-label={tr('Characters')}>
          <h3>
            {tr('Basic Latin and Latin-1')}
            {coverage && (
              <span className="muted">
                {' '}
                {tr('· {size} of {count} in this font', {
                  size: coverage.size,
                  count: specimenCharacters.length,
                })}
              </span>
            )}
          </h3>
          <ul className="font-grid">
            {specimenCharacters.map((code) => {
              const hex = code.toString(16).toUpperCase().padStart(4, '0');
              const missing = !!coverage && !coverage.has(code);
              return (
                <li
                  key={code}
                  className={missing ? 'font-glyph is-missing' : 'font-glyph'}
                  title={missing ? tr('U+{hex} is not in this font', { hex }) : `U+${hex}`}
                >
                  <span style={missing ? undefined : fontStyle}>{String.fromCodePoint(code)}</span>
                  <small>{hex}</small>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}

function formatText({ format, faces }: FontInfo): string {
  const label = fontFormatLabels[format];
  return faces > 1 ? tr('{label}, first of {faces} faces', { label, faces }) : label;
}

/** The file's bytes, refused past the preview limit even when it grew after it was listed. */
async function fontBytes(url: string, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body)
    throw new Error(
      resourceStatusMessage(response.status) ?? tr("Viewer couldn't read the font file."),
    );
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > fontByteLimit) throw new FontError(oversized);
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
