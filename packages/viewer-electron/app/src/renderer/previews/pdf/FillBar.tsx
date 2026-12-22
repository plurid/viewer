import type { CSSProperties } from 'react';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { IconButton } from '@/renderer/ui/primitives';
import type { FillDraft } from './fill-drafts';
import type { FillStyle, FillTool } from './FillLayer';

/** Ink that reads on white paper, and highlights that words read through. */
const inks = [
  ['Black', '#000000'],
  ['Blue', '#1f4fbf'],
  ['Red', '#c62828'],
] as const;
const highlights = [
  ['Yellow', '#ffe066'],
  ['Green', '#b7eb8f'],
  ['Pink', '#ffb8d2'],
] as const;
const textSizes = [8, 9, 10, 11, 12, 14, 16, 18, 24, 36];
const lineWidths = [
  ['1', 'Thin'],
  ['2', 'Medium'],
  ['4', 'Thick'],
] as const;
export const firstFillStyle: FillStyle = {
  ink: inks[0][1],
  highlight: highlights[0][1],
  textSize: 12,
  lineWidth: 2,
};
const tools: readonly (readonly [FillTool, string, string])[] = [
  ['select', 'Select', 'Fill in fields, and move or resize what you added'],
  ['text', 'Text', 'Click where the text goes'],
  ['draw', 'Draw', 'Draw on the page'],
  ['highlight', 'Highlight', 'Drag over words to highlight them'],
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
    <div className="fill-bar" role="toolbar" aria-label="Fill and Sign">
      <div className="fill-tools" role="group" aria-label="Tool">
        {tools.map(([id, label, hint]) => (
          <button key={id} aria-pressed={tool === id} title={hint} onClick={() => onTool(id)}>
            {label}
          </button>
        ))}
        <button title="Draw your signature and place it" onClick={onSign}>
          Signature…
        </button>
      </div>
      {tool !== 'select' && (
        <div className="fill-tools" role="group" aria-label="Color">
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
          label="Text size"
          value={String(style.textSize)}
          choices={textSizes.map((size) => ({ value: String(size), label: `${size} pt` }))}
          onChoose={(value) => onStyle({ textSize: Number(value) })}
        />
      )}
      {tool === 'draw' && (
        <ChoiceButton
          label="Line"
          value={String(style.lineWidth)}
          choices={lineWidths.map(([value, label]) => ({ value, label }))}
          onChoose={(value) => onStyle({ lineWidth: Number(value) })}
        />
      )}
      <span className="fill-end">
        <IconButton
          icon="restore"
          label="Undo"
          disabled={!draft.undoable}
          onClick={() => draft.undo()}
        />
        <IconButton
          icon="redo"
          label="Redo"
          disabled={!draft.redoable}
          onClick={() => draft.redo()}
        />
        <button onClick={onDone}>Done</button>
        <button
          className="primary"
          disabled={draft.blank || saving}
          title="Saves a filled copy beside the PDF, which stays as it is"
          onClick={onSave}
        >
          Save Copy
        </button>
      </span>
    </div>
  );
}
