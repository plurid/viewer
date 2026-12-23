import { tr } from '@/domain/language/text';
import type { ReactNode } from 'react';
import { NumberField } from '@/renderer/ui/NumberField';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import type { Choice } from '@/renderer/ui/ChoiceMenu';
import { Row } from '@/renderer/ui/primitives';
import { toMillimetres, millimetres } from '@/domain/layout/plan';
import { collageStyleAvailable, collageStyles } from '@/domain/layout/collage';
import { collageStyleLabel, itemLabel } from '@/domain/layout/candidates';
import { cropAnchors } from '@/domain/layout/geometry';
import { contactColumnChoices } from '@/domain/layout/contact-sheet';
import { nUpCounts } from '@/domain/layout/n-up';
import { isScreenSize, itemPresets, pageLabel, pagePresets } from '@/domain/layout/pages';
import type { ItemSizeID, PageOrientation, PageSizeID } from '@/domain/layout/pages';
import { sourcePieces } from '@/domain/layout/sources';
import type { LayoutSource } from '@/domain/layout/sources';
import { changeMode, changePage } from '@/domain/layout/settings';
import type { LayoutSettings, PageSetup, PlannedMode } from '@/domain/layout/settings';

interface Segment<Value extends string> {
  value: Value;
  label: string;
}
function Segmented<Value extends string>({
  label,
  value,
  choices,
  onChoose,
}: {
  label: string;
  value: Value;
  choices: readonly Segment<Value>[];
  onChoose(value: Value): void;
}) {
  return (
    <Row
      as="div"
      compact
      label={label}
      control={
        <div className="layout-segmented" role="group" aria-label={label}>
          {choices.map((choice) => (
            <button
              key={choice.value}
              type="button"
              aria-pressed={choice.value === value}
              onClick={() => onChoose(choice.value)}
            >
              {choice.label}
            </button>
          ))}
        </div>
      }
    />
  );
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <Row compact label={label} control={children} />;
}
function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange(checked: boolean): void;
}) {
  return (
    <Row
      compact
      label={label}
      control={
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
        />
      }
    />
  );
}
/** A length kept in points, shown in millimetres, or in pixels on a screen-sized page. */
function LengthField({
  label,
  value,
  pixels = false,
  max,
  step = 0.5,
  onChange,
}: {
  label: string;
  value: number;
  pixels?: boolean;
  max: number;
  step?: number;
  onChange(points: number): void;
}) {
  const shown = pixels ? Math.round(value) : Math.round(toMillimetres(value) * 100) / 100;
  return (
    <Field label={`${label} (${pixels ? 'px' : 'mm'})`}>
      <NumberField
        kind={pixels ? 'integer' : 'decimal'}
        min={0}
        max={max}
        step={pixels ? 1 : (step ?? 1)}
        value={shown}
        onCommit={(number) => onChange(pixels ? number : millimetres(number))}
      />
    </Field>
  );
}

const orientations: readonly Segment<PageOrientation>[] = [
  { value: 'auto', label: tr('Automatic') },
  { value: 'portrait', label: tr('Portrait') },
  { value: 'landscape', label: tr('Landscape') },
];
const anchorLabels = {
  center: tr('Center'),
  top: tr('Top'),
  bottom: tr('Bottom'),
  left: tr('Left'),
  right: tr('Right'),
} as const;
const backgrounds = [
  { color: '#ffffff', label: tr('White') },
  { color: '#f3efe6', label: tr('Cream') },
  { color: '#d9d9d9', label: tr('Gray') },
  { color: '#000000', label: tr('Black') },
];
const pageGroups = { paper: tr('Paper'), photo: tr('Photo print'), screen: tr('Screen') } as const;

/** The choices of the current mode, then of its page. */
export function LayoutOptions({
  settings,
  mode,
  sources,
  onChange,
}: {
  settings: LayoutSettings;
  mode: PlannedMode;
  sources: readonly LayoutSource[];
  onChange(settings: LayoutSettings): void;
}) {
  return (
    <>
      <section className="layout-section" aria-label={tr('Layout choices')}>
        <ModeOptions settings={settings} mode={mode} sources={sources} onChange={onChange} />
      </section>
      <section className="layout-section" aria-label={tr('Page')}>
        <PageOptions settings={settings} mode={mode} onChange={onChange} />
      </section>
    </>
  );
}

function ModeOptions({
  settings,
  mode,
  sources,
  onChange,
}: {
  settings: LayoutSettings;
  mode: PlannedMode;
  sources: readonly LayoutSource[];
  onChange(settings: LayoutSettings): void;
}) {
  const photos = sources.filter((source) => source.kind === 'image');
  const pieces = sourcePieces(sources);
  const pieceName = (index: number) => {
    const piece = pieces[index]!;
    const name = sources[piece.source]!.name;
    return piece.page ? tr('{name}, page {page}', { name, page: piece.page }) : name;
  };
  switch (mode) {
    case 'collage': {
      const options = settings.collage;
      const set = (change: Partial<LayoutSettings['collage']>) =>
        onChange(changeMode(settings, 'collage', change));
      const featured =
        options.style === 'featured' || (options.style === 'split' && photos.length === 3);
      return (
        <>
          <Field label={tr('Style')}>
            <ChoiceButton
              label={tr('Collage style')}
              value={options.style}
              choices={collageStyles
                .filter((style) => collageStyleAvailable(style, photos.length))
                .map((style) => ({ value: style, label: collageStyleLabel(style, photos.length) }))}
              onChoose={(style) => set({ style: style as typeof options.style })}
            />
          </Field>
          <Segmented
            label={tr('Photos')}
            value={options.fit}
            choices={[
              { value: 'fill', label: tr('Fill') },
              { value: 'fit', label: tr('Whole') },
            ]}
            onChoose={(fit) => set({ fit })}
          />
          {options.fit === 'fill' && (
            <Field label={tr('Keep')}>
              <ChoiceButton
                label={tr('Part of each photo to keep')}
                value={options.anchor}
                choices={cropAnchors.map((anchor) => ({
                  value: anchor,
                  label: anchorLabels[anchor],
                }))}
                onChoose={(anchor) => set({ anchor: anchor as typeof options.anchor })}
              />
            </Field>
          )}
          {(options.style === 'justified' || options.style === 'strip') && (
            <Segmented
              label={tr('Direction')}
              value={options.direction}
              choices={[
                { value: 'auto', label: tr('Automatic') },
                { value: 'horizontal', label: tr('Rows') },
                { value: 'vertical', label: tr('Columns') },
              ]}
              onChoose={(direction) => set({ direction })}
            />
          )}
          {featured && (
            <Field label={tr('Large photo')}>
              <ChoiceButton
                label={tr('Large photo')}
                value={String(options.feature)}
                choices={[
                  { value: 'auto', label: tr('Most pixels') },
                  ...photos.map((photo, index) => ({ value: String(index), label: photo.name })),
                ]}
                onChoose={(value) => set({ feature: value === 'auto' ? 'auto' : Number(value) })}
              />
            </Field>
          )}
        </>
      );
    }
    case 'contact-sheet': {
      const options = settings['contact-sheet'];
      const set = (change: Partial<LayoutSettings['contact-sheet']>) =>
        onChange(changeMode(settings, 'contact-sheet', change));
      return (
        <>
          <Field label={tr('Columns')}>
            <ChoiceButton
              label={tr('Columns')}
              value={String(options.columns)}
              choices={[
                { value: 'auto', label: tr('Automatic') },
                ...contactColumnChoices.map((columns) => ({
                  value: String(columns),
                  label: String(columns),
                })),
              ]}
              onChoose={(value) => set({ columns: value === 'auto' ? 'auto' : Number(value) })}
            />
          </Field>
          <Toggle
            label={tr('Folder name')}
            checked={options.title}
            onChange={(title) => set({ title })}
          />
          <Toggle label={tr('Date')} checked={options.date} onChange={(date) => set({ date })} />
          <Toggle
            label={tr('Size')}
            checked={options.dimensions}
            onChange={(dimensions) => set({ dimensions })}
          />
        </>
      );
    }
    case 'n-up': {
      const options = settings['n-up'];
      const set = (change: Partial<LayoutSettings['n-up']>) =>
        onChange(changeMode(settings, 'n-up', change));
      return (
        <>
          <Field label={tr('Pages per sheet')}>
            <ChoiceButton
              label={tr('Pages per sheet')}
              value={String(options.perSheet)}
              choices={nUpCounts.map((count) => ({ value: String(count), label: String(count) }))}
              onChoose={(value) => set({ perSheet: Number(value) as typeof options.perSheet })}
            />
          </Field>
          <Segmented
            label={tr('Order')}
            value={options.order}
            choices={[
              { value: 'rows', label: tr('Across') },
              { value: 'columns', label: tr('Down{order}', { order: '' }) },
            ]}
            onChoose={(order) => set({ order })}
          />
          <Toggle
            label={tr('Crop marks')}
            checked={options.cropMarks}
            onChange={(cropMarks) => set({ cropMarks })}
          />
          <Toggle
            label={tr('Frame lines')}
            checked={options.frames}
            onChange={(frames) => set({ frames })}
          />
          <LengthField
            label={tr('Bleed in the pages')}
            value={options.bleed}
            max={10}
            onChange={(bleed) => set({ bleed })}
          />
        </>
      );
    }
    case 'booklet':
      return (
        <LengthField
          label={tr('Creep per sheet')}
          value={settings.booklet.creep}
          max={2}
          step={0.05}
          onChange={(creep) => onChange(changeMode(settings, 'booklet', { creep }))}
        />
      );
    case 'step-repeat': {
      const options = settings['step-repeat'];
      const set = (change: Partial<LayoutSettings['step-repeat']>) =>
        onChange(changeMode(settings, 'step-repeat', change));
      const copies = options.copies[0] ?? 1;
      return (
        <>
          <Field label={tr('Item')}>
            <ChoiceButton
              label={tr('Item size')}
              value={options.item}
              choices={[
                ...itemPresets.map((preset) => ({ value: preset.id, label: preset.label })),
                { value: 'original', label: itemLabel('original') },
                { value: 'custom', label: itemLabel('custom') },
              ]}
              onChoose={(item) => set({ item: item as ItemSizeID })}
            />
          </Field>
          {options.item === 'custom' && (
            <div className="layout-pair">
              <LengthField
                label={tr('Width')}
                value={options.width}
                max={1000}
                onChange={(width) => set({ width })}
              />
              <LengthField
                label={tr('Height')}
                value={options.height}
                max={1000}
                onChange={(height) => set({ height })}
              />
            </div>
          )}
          <Toggle
            label={tr('Fill the sheet')}
            checked={options.fill}
            onChange={(fill) => set({ fill })}
          />
          {!options.fill && (
            <Field label={tr('Copies of each')}>
              <NumberField
                min={1}
                max={1000}
                value={copies}
                onCommit={(value) => set({ copies: pieces.map(() => value) })}
              />
            </Field>
          )}
          <Segmented
            label={tr('Pictures')}
            value={options.fit}
            choices={[
              { value: 'fill', label: tr('Fill') },
              { value: 'fit', label: tr('Whole') },
            ]}
            onChoose={(fit) => set({ fit })}
          />
          <Segmented
            label={tr('Marks')}
            value={options.marks}
            choices={[
              { value: 'none', label: tr('None') },
              { value: 'crop', label: tr('Crop marks') },
              { value: 'lines', label: tr('Cut lines') },
            ]}
            onChoose={(marks) => set({ marks })}
          />
          <Toggle
            label={tr('Turn items to fit more')}
            checked={options.rotate}
            onChange={(rotate) => set({ rotate })}
          />
        </>
      );
    }
    case 'poster': {
      const options = settings.poster;
      const set = (change: Partial<LayoutSettings['poster']>) =>
        onChange(changeMode(settings, 'poster', change));
      return (
        <>
          {pieces.length > 1 && (
            <Field label={tr('Picture')}>
              <ChoiceButton
                label={tr('Picture to enlarge')}
                value={String(Math.min(options.piece, pieces.length - 1))}
                choices={pieces.slice(0, 500).map((_, index) => ({
                  value: String(index),
                  label: pieceName(index),
                }))}
                onChoose={(value) => set({ piece: Number(value) })}
              />
            </Field>
          )}
          <Field label={tr('Poster size')}>
            <ChoiceButton
              label={tr('Poster size')}
              value={options.target === 'scale' ? 'scale' : options.size}
              choices={[
                { value: 'scale', label: tr('Scale') },
                ...(['a3', 'a2', 'a1', 'a0'] as const).map((size) => ({
                  value: size,
                  label: pageLabel(size),
                })),
              ]}
              onChoose={(value) =>
                set(
                  value === 'scale'
                    ? { target: 'scale' }
                    : { target: 'size', size: value as typeof options.size },
                )
              }
            />
          </Field>
          {options.target === 'scale' && (
            <Field label={tr('Scale (%)')}>
              <NumberField
                min={10}
                max={2000}
                step={10}
                value={options.scale}
                onCommit={(scale) => set({ scale })}
              />
            </Field>
          )}
          <LengthField
            label={tr('Overlap')}
            value={options.overlap}
            max={50}
            onChange={(overlap) => set({ overlap })}
          />
          <Toggle
            label={tr('Sheet labels')}
            checked={options.labels}
            onChange={(labels) => set({ labels })}
          />
          <Toggle
            label={tr('Trim and glue marks')}
            checked={options.marks}
            onChange={(marks) => set({ marks })}
          />
        </>
      );
    }
  }
}

function PageOptions({
  settings,
  mode,
  onChange,
}: {
  settings: LayoutSettings;
  mode: PlannedMode;
  onChange(settings: LayoutSettings): void;
}) {
  const page = settings[mode].page;
  const set = (change: Partial<PageSetup>) => onChange(changePage(settings, mode, change));
  const label = mode === 'collage' || mode === 'contact-sheet' ? tr('Page') : tr('Sheet');
  const sheet =
    mode === 'step-repeat'
      ? itemPresets.find((preset) => preset.id === settings['step-repeat'].item)
      : undefined;
  if (sheet && 'sheet' in sheet)
    return (
      <p className="muted">
        {tr('Printed on {pageLabel}, where the label sheet has its labels.', {
          pageLabel: pageLabel(sheet.sheet.page),
        })}
      </p>
    );
  const choices: Choice[] = [
    ...(mode === 'collage'
      ? [{ value: 'fit', label: pageLabel('fit'), detail: tr('Shaped to the photos') }]
      : []),
    ...pagePresets
      .filter(
        (preset) => mode === 'collage' || mode === 'contact-sheet' || preset.group === 'paper',
      )
      .map((preset) => ({
        value: preset.id,
        label: preset.label,
        detail: pageGroups[preset.group],
      })),
  ];
  const pixels = page.size !== 'fit' && isScreenSize(page.size);
  return (
    <>
      <Field label={label}>
        <ChoiceButton
          label={tr('{label} size', { label })}
          value={page.size}
          choices={choices}
          onChoose={(size) => set({ size: size as PageSizeID })}
        />
      </Field>
      {page.size !== 'fit' && (
        <Segmented
          label={tr('Orientation')}
          value={page.orientation}
          choices={orientations}
          onChoose={(orientation) => set({ orientation })}
        />
      )}
      <div className="layout-pair">
        <LengthField
          label={tr('Margin')}
          value={page.margin}
          pixels={pixels}
          max={pixels ? 400 : 60}
          onChange={(margin) => set({ margin })}
        />
        {mode !== 'booklet' && mode !== 'poster' && (
          <LengthField
            label={tr('Gap')}
            value={page.gap}
            pixels={pixels}
            max={pixels ? 400 : 60}
            onChange={(gap) => set({ gap })}
          />
        )}
      </div>
      {(mode === 'collage' || mode === 'contact-sheet') && (
        <Row
          as="div"
          compact
          label={tr('Background')}
          control={
            <div className="layout-swatches" role="group" aria-label={tr('Background')}>
              {backgrounds.map((item) => (
                <button
                  key={item.color}
                  type="button"
                  className="layout-swatch"
                  aria-label={item.label}
                  aria-pressed={page.background.toLowerCase() === item.color}
                  style={{ background: item.color }}
                  onClick={() => set({ background: item.color })}
                />
              ))}
              <button
                type="button"
                className="layout-swatch is-transparent"
                aria-label={tr('Transparent')}
                title={tr('Transparent in a PNG; white on paper')}
                aria-pressed={!page.background}
                onClick={() => set({ background: '' })}
              />
              <input
                type="color"
                aria-label={tr('Background color')}
                value={page.background || '#ffffff'}
                onChange={(event) => set({ background: event.target.value.toLowerCase() })}
              />
            </div>
          }
        />
      )}
    </>
  );
}
