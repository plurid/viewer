import { inSentence, tr } from '@/domain/language/text';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent, RefObject } from 'react';
import type { PageViewport } from 'pdfjs-dist';
import type { PDFFieldValue } from '@/domain/previews/documents/pdf-fill';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { Icon } from '@/renderer/ui/Icon';
import type { FillDraft, PlacedMark } from './fill-drafts';
import {
  choiceValues,
  fieldColor,
  fieldKey,
  fieldLabel,
  fieldTextSize,
  isOn,
  textValue,
  type FormField,
} from './fill-fields';
import {
  appendPoint,
  inkBox,
  inkPath,
  lineBoxes,
  movedMark,
  pageBox,
  scaledMark,
  screenBox,
  toPage,
  toScreen,
  wholeLine,
  type ScreenBox,
  type TextMark,
} from './fill-geometry';

export type FillTool = 'select' | 'text' | 'draw' | 'highlight';
export interface FillStyle {
  /** Text and drawings. */
  ink: string;
  highlight: string;
  /** In points. */
  textSize: number;
  lineWidth: number;
}
interface Writing {
  /** The mark being changed, or none for a new one. */
  id?: string;
  /** Its corner, in the page's own units. */
  x: number;
  y: number;
  text: string;
  size: number;
  color: string;
}
interface LayerProps {
  draft: FillDraft;
  page: number;
  viewport: PageViewport;
  fields: readonly FormField[];
  tool: FillTool;
  style: FillStyle;
  selected: string | undefined;
  onSelect(id: string | undefined): void;
  /** An unsigned signature field was chosen: where it is on the screen. */
  onSign(box: ScreenBox): void;
  /** The page's words, which Highlight marks. */
  words: RefObject<HTMLDivElement | null>;
}
const place = (box: ScreenBox): CSSProperties => ({ ...box });
const overlap = (a: ScreenBox, b: ScreenBox) =>
  a.left < b.left + b.width &&
  b.left < a.left + a.width &&
  a.top < b.top + b.height &&
  b.top < a.top + a.height;

/** What is filled in and marked on one page, over it: the form's fields, and the marks. */
export function FillLayer(props: LayerProps) {
  const { draft, page, viewport, fields, tool, style, selected, onSelect, onSign, words } = props;
  const layer = useRef<HTMLDivElement>(null);
  const [line, setLine] = useState<number[]>();
  const [writing, setWriting] = useState<Writing>();
  /** A mark being moved or resized: it is changed once, when it is let go. */
  const [held, setHeld] = useState<PlacedMark>();
  const grip = useRef<{ from?: readonly [number, number]; mark: PlacedMark; size?: ScreenBox }>(
    undefined,
  );
  const marks = draft.state.marks.filter((item) => item.mark.page === page);
  const shown = marks.map((item) => (held?.id === item.id ? held : item));
  const at = (event: PointerEvent) =>
    [event.nativeEvent.offsetX, event.nativeEvent.offsetY] as const;

  const commit = () => {
    if (!writing) return;
    setWriting(undefined);
    const text = writing.text.replace(/\s+$/, '');
    if (!text) {
      if (writing.id) draft.remove(writing.id);
      return;
    }
    const { x, y, size, color } = writing;
    const mark: TextMark = { kind: 'text', page, x, y, text, size, color };
    if (writing.id) draft.replace(writing.id, mark);
    else draft.add(mark);
  };
  // the colour and size chosen in the bar apply to the text being written
  const [chosen, setChosen] = useState(style);
  if (chosen !== style) {
    setChosen(style);
    if (writing) setWriting({ ...writing, size: style.textSize, color: style.ink });
  }
  // another page or tool ends what was being written on this one, and keeps it
  const leave = useEffectEvent(commit);
  useEffect(() => () => leave(), [tool, page]);

  const highlight = useEffectEvent(() => {
    const selection = document.getSelection();
    const text = words.current;
    if (!selection || selection.isCollapsed || !selection.rangeCount || !text) return;
    const range = selection.getRangeAt(0);
    if (!text.contains(range.commonAncestorContainer)) return;
    const outer = text.getBoundingClientRect();
    const zoom = outer.width / text.offsetWidth || 1;
    const boxes = lineBoxes(
      [...range.getClientRects()].map((rect) => ({
        left: (rect.left - outer.left) / zoom,
        top: (rect.top - outer.top) / zoom,
        width: rect.width / zoom,
        height: rect.height / zoom,
      })),
    );
    if (!boxes.length) return;
    draft.add({
      kind: 'highlight',
      page,
      color: style.highlight,
      boxes: boxes.map((box) => pageBox(viewport, box)),
    });
    selection.removeAllRanges();
  });
  useEffect(() => {
    if (tool !== 'highlight') return;
    const up = () => highlight();
    document.addEventListener('pointerup', up);
    return () => document.removeEventListener('pointerup', up);
  }, [tool]);

  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.target !== layer.current) return;
    const [x, y] = at(event);
    if (tool === 'draw') {
      event.preventDefault();
      layer.current.setPointerCapture(event.pointerId);
      setLine([x, y]);
    } else if (tool === 'text') {
      event.preventDefault();
      // a press while writing ends it; the next one starts another
      if (writing) return commit();
      const [px, py] = toPage(viewport, x, y - (style.textSize * viewport.scale * 1.2) / 2);
      setWriting({ x: px, y: py, text: '', size: style.textSize, color: style.ink });
    }
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const [x, y] = at(event);
    if (line) return setLine(appendPoint(line, x, y));
    const holding = grip.current;
    if (!holding || event.target !== layer.current) return;
    holding.from ??= [x, y];
    const [fromX, fromY] = holding.from;
    const { id, mark } = holding.mark;
    if (holding.size) {
      const factor = Math.max(0.1, (holding.size.width + x - fromX) / holding.size.width);
      setHeld({ id, mark: scaledMark(viewport, mark, factor) });
    } else setHeld({ id, mark: movedMark(viewport, mark, x - fromX, y - fromY) });
  };
  const up = () => {
    if (line) {
      const points = wholeLine(line);
      const inPage: number[] = [];
      for (let index = 0; index < points.length; index += 2)
        inPage.push(...toPage(viewport, points[index]!, points[index + 1]!));
      draft.add({
        kind: 'ink',
        page,
        lines: [inPage],
        width: style.lineWidth,
        color: style.ink,
      });
      setLine(undefined);
    }
    if (grip.current) {
      grip.current = undefined;
      if (held) draft.replace(held.id, held.mark);
      setHeld(undefined);
    }
  };
  const hold = (event: PointerEvent, item: PlacedMark, size?: ScreenBox) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect(item.id);
    (event.currentTarget as HTMLElement).closest<HTMLElement>('.fill-mark')?.focus();
    grip.current = { mark: item, size };
    layer.current?.setPointerCapture(event.pointerId);
  };
  const edit = ({ id, mark }: PlacedMark) => {
    if (mark.kind !== 'text') return;
    onSelect(undefined);
    setWriting({ id, x: mark.x, y: mark.y, text: mark.text, size: mark.size, color: mark.color });
  };
  const chosenMark = shown.find((item) => item.id === selected);

  return (
    <div
      ref={layer}
      className="fill-layer"
      data-tool={tool}
      style={{ width: viewport.width, height: viewport.height }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        setLine(undefined);
        grip.current = undefined;
        setHeld(undefined);
      }}
    >
      {fields.map((field) => (
        <Field
          key={field.id}
          field={field}
          fields={fields}
          viewport={viewport}
          answer={draft.state.answers[fieldKey(field)]}
          onAnswer={(value) => draft.answer(fieldKey(field), value)}
          onSign={onSign}
          signed={shown.some(
            ({ mark }) =>
              field.fieldType === 'Sig' &&
              mark.kind === 'ink' &&
              overlap(inkBox(viewport, mark), screenBox(viewport, field.rect)),
          )}
        />
      ))}
      <svg
        className="fill-marks"
        width={viewport.width}
        height={viewport.height}
        aria-hidden="true"
      >
        {shown.map(({ id, mark }) =>
          mark.kind === 'highlight' ? (
            <g key={id} className="fill-highlight" fill={mark.color}>
              {mark.boxes.map((rect, index) => {
                const box = screenBox(viewport, rect);
                return (
                  <rect
                    key={index}
                    x={box.left}
                    y={box.top}
                    width={box.width}
                    height={box.height}
                  />
                );
              })}
            </g>
          ) : mark.kind === 'ink' ? (
            <g key={id} stroke={mark.color} strokeWidth={mark.width * viewport.scale}>
              {mark.lines.map((points, index) => (
                <path key={index} d={inkPath(viewport, points)} />
              ))}
            </g>
          ) : null,
        )}
        {line && (
          <g stroke={style.ink} strokeWidth={style.lineWidth * viewport.scale}>
            <path d={liveLine(line)} />
          </g>
        )}
      </svg>
      {shown.map((item) =>
        item.id === writing?.id ? null : (
          <Mark
            key={item.id}
            item={item}
            viewport={viewport}
            selected={item.id === selected}
            onHold={(event) => hold(event, item)}
            onSelect={() => onSelect(item.id)}
            onEdit={() => edit(item)}
            onMove={(dx, dy) => draft.replace(item.id, movedMark(viewport, item.mark, dx, dy))}
            onRemove={() => {
              draft.remove(item.id);
              onSelect(undefined);
            }}
          />
        ),
      )}
      {chosenMark && tool === 'select' && (
        <Handles
          item={chosenMark}
          viewport={viewport}
          onResize={(event, box) => hold(event, chosenMark, box)}
          onRemove={() => {
            draft.remove(chosenMark.id);
            onSelect(undefined);
          }}
        />
      )}
      {writing && (
        <Writer
          writing={writing}
          viewport={viewport}
          onText={(text) => setWriting({ ...writing, text })}
          onDone={commit}
        />
      )}
    </div>
  );
}
const liveLine = (points: readonly number[]) => {
  let path = `M${points[0]} ${points[1]}`;
  for (let index = 2; index < points.length; index += 2)
    path += ` L${points[index]} ${points[index + 1]}`;
  return points.length === 2 ? `${path} l0 0` : path;
};

function Field({
  field,
  fields,
  viewport,
  answer,
  onAnswer,
  onSign,
  signed,
}: {
  field: FormField;
  fields: readonly FormField[];
  viewport: PageViewport;
  answer: PDFFieldValue | undefined;
  onAnswer(value: PDFFieldValue): void;
  onSign(box: ScreenBox): void;
  /** A signature stands in it: its own word would show through. */
  signed: boolean;
}) {
  const box = screenBox(viewport, field.rect);
  const label = fieldLabel(field);
  const height = box.height / viewport.scale;
  const size = fieldTextSize(field, height) * viewport.scale;
  const common = {
    'aria-label': label,
    title: label,
    disabled: !!field.readOnly,
    'aria-required': field.required || undefined,
    className: 'fill-field',
    style: {
      ...place(box),
      fontSize: size,
      color: fieldColor(field),
      textAlign: (['left', 'center', 'right'] as const)[field.textAlignment ?? 0] ?? 'left',
      padding: 2 * viewport.scale,
    } satisfies CSSProperties,
  };
  if (field.fieldType === 'Sig')
    return (
      <button
        type="button"
        className="fill-field fill-sign"
        style={place(box)}
        disabled={!!field.readOnly}
        title={tr('Draw a signature here')}
        aria-label={tr('Sign')}
        onClick={() => onSign(box)}
      >
        {signed ? null : tr('Sign')}
      </button>
    );
  if (field.fieldType === 'Tx') {
    const value = textValue(field, answer);
    const change = (next: string) => onAnswer({ kind: 'text', widget: field.id, value: next });
    const maxLength = field.maxLen || undefined;
    if (field.multiLine)
      return (
        <textarea
          {...common}
          value={value}
          maxLength={maxLength}
          onChange={(event) => change(event.target.value)}
        />
      );
    const cell = field.comb && field.maxLen ? box.width / field.maxLen : 0;
    return (
      <input
        {...common}
        type={field.password ? 'password' : 'text'}
        autoComplete="off"
        data-comb={!!cell || undefined}
        style={
          cell
            ? {
                ...common.style,
                paddingInline: `calc((${cell}px - 1ch) / 2) 0`,
                letterSpacing: `calc(${cell}px - 1ch)`,
              }
            : common.style
        }
        value={value}
        maxLength={maxLength}
        onChange={(event) => change(event.target.value)}
      />
    );
  }
  if (field.fieldType === 'Btn')
    return (
      <input
        type={field.radioButton ? 'radio' : 'checkbox'}
        className="fill-field fill-button"
        aria-label={field.radioButton ? `${label}: ${field.buttonValue ?? ''}` : label}
        title={label}
        name={field.radioButton ? 'pdf-' + fieldKey(field) : undefined}
        disabled={!!field.readOnly}
        style={place(box)}
        checked={isOn(field, answer, fields)}
        onChange={(event) =>
          onAnswer({ kind: 'button', widget: field.id, on: event.target.checked })
        }
      />
    );
  if (field.fieldType !== 'Ch') return null;
  const values = choiceValues(field, answer);
  const choices = (field.options ?? []).map((option) => ({
    value: option.exportValue ?? option.displayValue ?? '',
    label: option.displayValue ?? option.exportValue ?? '',
  }));
  const choose = (next: string[]) =>
    onAnswer({ kind: 'choice', widget: field.id, values: next.filter(Boolean) });
  if (field.combo)
    return (
      <div className="fill-field fill-choice" style={common.style}>
        <ChoiceButton
          label={label}
          value={values[0] ?? ''}
          choices={[{ value: '', label: tr('No choice') }, ...choices]}
          placeholder={values[0]}
          disabled={!!field.readOnly}
          onChoose={(value) => choose([value])}
        />
      </div>
    );
  return (
    <div
      className="fill-field fill-list"
      style={{ ...common.style, padding: 0 }}
      role="group"
      aria-label={label}
    >
      {choices.map(({ value, label: name }, index) => {
        const on = values.includes(value);
        const others = field.multiSelect ? values.filter((item) => item !== value) : [];
        return (
          <button
            key={index}
            type="button"
            aria-pressed={on}
            disabled={!!field.readOnly}
            onClick={() => choose(on ? others : [...others, value])}
          >
            {name}
          </button>
        );
      })}
    </div>
  );
}

const textStyle = (
  mark: Pick<TextMark, 'x' | 'y' | 'size' | 'color'>,
  viewport: PageViewport,
): CSSProperties => {
  const [left, top] = toScreen(viewport, mark.x, mark.y);
  return { left, top, fontSize: mark.size * viewport.scale, color: mark.color };
};
const markNames = { text: tr('Text'), ink: tr('Drawing'), highlight: tr('Highlight') } as const;

/** A mark's own area: pressed to choose and move it, and reached with Tab. */
function Mark({
  item: { mark },
  viewport,
  selected,
  onHold,
  onSelect,
  onEdit,
  onMove,
  onRemove,
}: {
  item: PlacedMark;
  viewport: PageViewport;
  selected: boolean;
  onHold(event: PointerEvent): void;
  onSelect(): void;
  onEdit(): void;
  onMove(dx: number, dy: number): void;
  onRemove(): void;
}) {
  const areas =
    mark.kind === 'highlight'
      ? mark.boxes.slice(0, 1).map((rect) => place(screenBox(viewport, rect)))
      : [mark.kind === 'ink' ? place(inkBox(viewport, mark)) : textStyle(mark, viewport)];
  return areas.map((style, index) => (
    <div
      key={index}
      className={'fill-mark fill-mark-' + mark.kind}
      role="button"
      tabIndex={0}
      aria-label={
        mark.kind === 'text' ? tr('Text: {text}', { text: mark.text }) : markNames[mark.kind]
      }
      aria-pressed={selected}
      style={style}
      onPointerDown={onHold}
      onFocus={onSelect}
      onDoubleClick={onEdit}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 10 : 1;
        const arrows: Record<string, readonly [number, number]> = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step],
        };
        const arrow = arrows[event.key];
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (arrow) onMove(...arrow);
        else if (event.key === 'Backspace' || event.key === 'Delete') onRemove();
        else if (event.key === 'Enter') onEdit();
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {mark.kind === 'text' && mark.text}
    </div>
  ));
}

/** The chosen mark's outline, with its corner to resize it by and a button that removes it. */
function Handles({
  item: { mark },
  viewport,
  onResize,
  onRemove,
}: {
  item: PlacedMark;
  viewport: PageViewport;
  onResize(event: PointerEvent, box: ScreenBox): void;
  onRemove(): void;
}) {
  const outline = useRef<HTMLDivElement>(null);
  const style =
    mark.kind === 'text'
      ? textStyle(mark, viewport)
      : place(
          mark.kind === 'ink'
            ? inkBox(viewport, mark)
            : screenBox(viewport, mark.boxes[0] ?? [0, 0, 0, 0]),
        );
  return (
    <div ref={outline} className={'fill-outline fill-mark-' + mark.kind} style={style}>
      {mark.kind === 'text' && <span>{mark.text}</span>}
      <button
        type="button"
        className="fill-remove"
        aria-label={tr('Remove {toLowerCase}', { toLowerCase: inSentence(markNames[mark.kind]) })}
        title={tr('Remove (Delete)')}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onRemove}
      >
        <Icon name="close" />
      </button>
      {mark.kind !== 'highlight' && (
        <span
          className="fill-resize"
          onPointerDown={(event) => {
            const box = outline.current!;
            onResize(event, {
              left: box.offsetLeft,
              top: box.offsetTop,
              width: Math.max(8, box.offsetWidth),
              height: box.offsetHeight,
            });
          }}
        />
      )}
    </div>
  );
}

function Writer({
  writing,
  viewport,
  onText,
  onDone,
}: {
  writing: Writing;
  viewport: PageViewport;
  onText(text: string): void;
  onDone(): void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  return (
    <textarea
      ref={input}
      className="fill-writer"
      aria-label={tr('Text on the page')}
      placeholder={tr('Type here')}
      rows={writing.text.split('\n').length}
      style={textStyle(writing, viewport)}
      value={writing.text}
      onChange={(event) => onText(event.target.value)}
      onBlur={onDone}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' && !(event.key === 'Enter' && event.metaKey)) return;
        event.preventDefault();
        event.stopPropagation();
        onDone();
      }}
    />
  );
}
