import { tr } from '@/domain/language/text';
import type { CSSProperties } from 'react';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { IconButton } from '@/renderer/ui/primitives';
import type { FillDraft } from './fill-drafts';
import type { FillStyle, FillTool } from './FillLayer';

/** Ink that reads on white paper, and highlights that words read through. */
const inks = [
  [tr('Black'), '#000000'],
  [tr('Blue'), '#1f4fbf'],
  [tr('Red'), '#c62828'],
] as const;
const highlights = [
  [tr('Yellow'), '#ffe066'],
  [tr('Green'), '#b7eb8f'],
  [tr('Pink'), '#ffb8d2'],
] as const;
const textSizes = [8, 9, 10, 11, 12, 14, 16, 18, 24, 36];
const lineWidths = [
  ['1', tr('Thin')],
  ['2', tr('Medium')],
  ['4', tr('Thick')],
] as const;
export const firstFillStyle: FillStyle = {
  ink: inks[0][1],
  highlight: highlights[0][1],
  textSize: 12,
  lineWidth: 2,
};
const tools: readonly (readonly [FillTool, string, string])[] = [
  ['select', tr('Select'), tr('Fill in fields, and move or resize what you added')],
  ['text', tr('Text'), tr('Click where the text goes')],
  ['draw', tr('Draw'), tr('Draw on the page')],
  ['highlight', tr('Highlight'), tr('Drag over words to highlight them')],
];

/** The tools of Fill and Sign, in a row of their own under the preview's. */
export function FillBar({
  draft,
  tool,
  style,
  saving,
  onTool,
  onStyle,
  onSign,
  onSave,
  onDone,
}: {
  draft: FillDraft;
  tool: FillTool;
  style: FillStyle;
  saving: boolean;
  onTool(tool: FillTool): void;
  onStyle(style: Partial<FillStyle>): void;
  onSign(): void;
  onSave(): void;
  onDone(): void;
}) {
  const marking = tool === 'highlight';
  const palette = marking ? highlights : inks;
  const color = marking ? style.highlight : style.ink;
  return (
    <div className="fill-bar" role="toolbar" aria-label={tr('Fill and Sign')}>
      <div className="fill-tools" role="group" aria-label={tr('Tool')}>
        {tools.map(([id, label, hint]) => (
          <button key={id} aria-pressed={tool === id} title={hint} onClick={() => onTool(id)}>
            {label}
          </button>
        ))}
        <button title={tr('Draw your signature and place it')} onClick={onSign}>
          {tr('Signature…')}
        </button>
      </div>
      {tool !== 'select' && (
        <div className="fill-tools" role="group" aria-label={tr('Color')}>
          {palette.map(([name, value]) => (
            <button
              key={value}
              className="color-swatch"
              aria-label={name}
              title={name}
              aria-pressed={color === value}
              style={{ '--swatch': value } as CSSProperties}
              onClick={() => onStyle(marking ? { highlight: value } : { ink: value })}
            />
          ))}
        </div>
      )}
      {tool === 'text' && (
        <ChoiceButton
          label={tr('Text size')}
          value={String(style.textSize)}
          choices={textSizes.map((size) => ({
            value: String(size),
            label: tr('{size} pt', { size }),
          }))}
          onChoose={(value) => onStyle({ textSize: Number(value) })}
        />
      )}
      {tool === 'draw' && (
        <ChoiceButton
          label={tr('Line width')}
          value={String(style.lineWidth)}
          choices={lineWidths.map(([value, label]) => ({ value, label }))}
          onChoose={(value) => onStyle({ lineWidth: Number(value) })}
        />
      )}
      <span className="fill-end">
        <IconButton
          icon="restore"
          label={tr('Undo')}
          disabled={!draft.undoable}
          onClick={() => draft.undo()}
        />
        <IconButton
          icon="redo"
          label={tr('Redo')}
          disabled={!draft.redoable}
          onClick={() => draft.redo()}
        />
        <button onClick={onDone}>{tr('Done')}</button>
        <button
          className="primary"
          disabled={draft.blank || saving}
          title={tr('Saves a filled copy beside the PDF, which stays as it is')}
          onClick={onSave}
        >
          {tr('Save Copy')}
        </button>
      </span>
    </div>
  );
}
