// @vitest-environment jsdom
/**
 * FILL AND SIGN: a form's fields stand over its page and take answers, marks go where they are put,
 * undo takes each back, and Save Copy sends exactly what is shown. What was filled in stays with
 * its plane until it is saved or let go.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PageViewport } from 'pdfjs-dist';
import { useSyncExternalStore } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FileEntry, ViewerAPI } from '@/domain/contracts';
import { pdfFillSchema } from '@/domain/previews/documents/pdf-fill';
import { firstFillStyle } from '@/renderer/previews/pdf/FillBar';
import { FillLayer, type FillTool } from '@/renderer/previews/pdf/FillLayer';
import {
  FillDraft,
  discardFillDraft,
  fillDraft,
  heldFillDraft,
} from '@/renderer/previews/pdf/fill-drafts';
import { isSigned, type FormField } from '@/renderer/previews/pdf/fill-fields';
import {
  curvePath,
  lineBoxes,
  placedSignature,
  signatureFrom,
} from '@/renderer/previews/pdf/fill-geometry';

/** A page of 400 by 500 points shown twice as large. */
const viewport = {
  width: 800,
  height: 1000,
  scale: 2,
  convertToPdfPoint: (x: number, y: number) => [x / 2, 500 - y / 2],
  convertToViewportPoint: (x: number, y: number) => [x * 2, (500 - y) * 2],
} as unknown as PageViewport;
const widget = { subtype: 'Widget', rect: [100, 450, 300, 470] };
const fields: FormField[] = [
  { ...widget, id: '8R', fieldType: 'Tx', fieldName: 'form.name[0]', fieldValue: 'Ana' },
  { ...widget, id: '9R', fieldType: 'Btn', fieldName: 'agree', checkBox: true, exportValue: 'Yes' },
  {
    ...widget,
    id: '12R',
    fieldType: 'Btn',
    fieldName: 'size',
    radioButton: true,
    buttonValue: 'S',
  },
  {
    ...widget,
    id: '13R',
    fieldType: 'Btn',
    fieldName: 'size',
    radioButton: true,
    buttonValue: 'M',
  },
  {
    ...widget,
    id: '14R',
    fieldType: 'Ch',
    fieldName: 'colour',
    combo: true,
    fieldValue: ['r'],
    options: [
      { exportValue: 'r', displayValue: 'Red' },
      { exportValue: 'g', displayValue: 'Green' },
    ],
  },
  { ...widget, id: '16R', fieldType: 'Tx', fieldName: 'office', readOnly: true, fieldValue: 'B' },
];
/** The menu's own keyboard and search are tested with it: here it only reports a choice. */
let choose = (_value: string): void => {};
vi.mock('@/renderer/ui/ChoiceMenu', () => ({
  ChoiceButton: ({ value, onChoose }: { value: string; onChoose(value: string): void }) => {
    choose = onChoose;
    return <button>{value}</button>;
  },
}));
const pdfFill = vi.fn<ViewerAPI['pdfFill']>(async () => 'job');
const unsavedWork = vi.fn(async () => {});
beforeEach(() => {
  vi.stubGlobal('viewer', { pdfFill, unsavedWork });
  Element.prototype.setPointerCapture = () => {};
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function Page({ draft, tool = 'select' }: { draft: FillDraft; tool?: FillTool }) {
  useSyncExternalStore(draft.subscribe, draft.snapshot);
  return (
    <FillLayer
      draft={draft}
      page={1}
      viewport={viewport}
      fields={fields}
      tool={tool}
      style={firstFillStyle}
      selected={draft.state.marks[0]?.id}
      onSelect={() => {}}
      onSign={() => {}}
      words={{ current: null }}
    />
  );
}
const entry = { path: '/Forms/Form.pdf', size: 1, modified: 1 } as FileEntry;
/** jsdom has no offsets on pointer events: each is given its own. */
function pointer(target: Element, type: string, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
  Object.defineProperties(event, { offsetX: { value: x }, offsetY: { value: y } });
  fireEvent(target, event);
}

it('takes a form’s answers, and saves them with the marks', async () => {
  const draft = new FillDraft(entry.path);
  render(<Page draft={draft} />);
  const name = screen.getByLabelText<HTMLInputElement>('name');
  expect(name.value).toBe('Ana');
  expect(name.style.left).toBe('200px');
  expect(name.style.width).toBe('400px');
  fireEvent.change(name, { target: { value: 'Ștefan' } });
  fireEvent.click(screen.getByLabelText('agree'));
  fireEvent.click(screen.getByLabelText('size: S'));
  fireEvent.click(screen.getByLabelText('size: M'));
  expect(screen.getByLabelText<HTMLInputElement>('size: S').checked).toBe(false);
  expect(screen.getByLabelText<HTMLInputElement>('size: M').checked).toBe(true);
  choose('g');
  expect(screen.getByLabelText<HTMLInputElement>('office').disabled).toBe(true);
  expect(draft.dirty).toBe(true);
  await draft.save(entry);
  const [request] = pdfFill.mock.calls[0]!;
  expect(pdfFillSchema.parse(request.fill)).toEqual({
    marks: [],
    fields: [
      { kind: 'text', widget: '8R', value: 'Ștefan' },
      { kind: 'button', widget: '9R', on: true },
      { kind: 'button', widget: '13R', on: true },
      { kind: 'choice', widget: '14R', values: ['g'] },
    ],
  });
  expect(draft.dirty).toBe(false);
});

it('undoes a field’s typing at once, and redoes it', () => {
  const draft = new FillDraft(entry.path);
  render(<Page draft={draft} />);
  const name = screen.getByLabelText<HTMLInputElement>('name');
  fireEvent.change(name, { target: { value: 'B' } });
  fireEvent.change(name, { target: { value: 'Bo' } });
  fireEvent.click(screen.getByLabelText('agree'));
  draft.undo();
  expect(draft.state.answers.agree).toBeUndefined();
  draft.undo();
  expect(draft.blank).toBe(true);
  expect(draft.undo()).toBe(false);
  draft.redo();
  expect(draft.state.answers['form.name[0]']).toMatchObject({ value: 'Bo' });
});

it('draws a line and writes a text where they are put', () => {
  const draft = new FillDraft(entry.path);
  const { container, rerender } = render(<Page draft={draft} tool="draw" />);
  const layer = container.querySelector('.fill-layer')!;
  pointer(layer, 'pointerdown', 100, 100);
  pointer(layer, 'pointermove', 140, 120);
  pointer(layer, 'pointerup', 140, 120);
  expect(draft.state.marks[0]!.mark).toMatchObject({ kind: 'ink', lines: [[50, 450, 70, 440]] });
  rerender(<Page draft={draft} tool="text" />);
  pointer(layer, 'pointerdown', 200, 300);
  const writer = screen.getByLabelText('Text on the page');
  fireEvent.change(writer, { target: { value: 'Sibiu, 3 mai\n' } });
  fireEvent.blur(writer);
  // the press is at the middle of the first line
  expect(draft.state.marks[1]!.mark).toMatchObject({
    kind: 'text',
    text: 'Sibiu, 3 mai',
    x: 100,
    y: 350 + (12 * 1.2) / 2,
  });
});

it('moves a mark by dragging or with the arrows, resizes it, and removes it', () => {
  const draft = new FillDraft(entry.path);
  draft.add({ kind: 'ink', page: 1, lines: [[50, 450, 100, 400]], width: 2, color: '#000000' });
  const { container } = render(<Page draft={draft} />);
  const layer = container.querySelector('.fill-layer')!;
  const mark = screen.getByLabelText('Drawing');
  pointer(mark, 'pointerdown', 5, 5);
  pointer(layer, 'pointermove', 110, 110);
  pointer(layer, 'pointermove', 130, 150);
  pointer(layer, 'pointerup', 130, 150);
  expect(draft.state.marks[0]!.mark).toMatchObject({ lines: [[60, 430, 110, 380]] });
  fireEvent.keyDown(mark, { key: 'ArrowRight' });
  expect(draft.state.marks[0]!.mark).toMatchObject({ lines: [[60.5, 430, 110.5, 380]] });
  fireEvent.keyDown(mark, { key: 'Backspace' });
  expect(draft.state.marks).toEqual([]);
  draft.undo();
  expect(draft.state.marks).toHaveLength(1);
});

it('keeps what is filled in with its plane, and tells the desktop what is not saved', () => {
  const draft = fillDraft('pane', '/Forms/Form.pdf');
  draft.answer('name', { kind: 'text', widget: '8R', value: 'x' });
  expect(fillDraft('pane', '/Forms/Form.pdf')).toBe(draft);
  expect(fillDraft('other', '/Forms/Form.pdf')).not.toBe(draft);
  expect(unsavedWork).toHaveBeenLastCalledWith([{ kind: 'form', name: 'Form.pdf' }]);
  discardFillDraft('pane', '/Forms/Form.pdf');
  expect(unsavedWork).toHaveBeenLastCalledWith([]);
  expect(heldFillDraft('pane', '/Forms/Form.pdf')).toBeUndefined();
});

it('fits a signature in the box it is for', () => {
  const signature = signatureFrom([[10, 20, 110, 70]])!;
  expect(signature).toEqual({ lines: [[0, 0, 1, 0.5]], height: 0.5 });
  const box = { left: 200, top: 100, width: 400, height: 100 };
  const mark = placedSignature(viewport, signature, box, '#000000', 1);
  expect(mark.lines).toEqual([[150, 450, 250, 400]]);
  expect(signatureFrom([[10, 10, 11, 11]])).toBeUndefined();
});

it('joins the boxes of one line of words, and keeps two lines apart', () => {
  expect(
    lineBoxes([
      { left: 0, top: 0, width: 40, height: 12 },
      { left: 44, top: 1, width: 30, height: 12 },
      { left: 0, top: 20, width: 50, height: 12 },
      { left: 60, top: 20, width: 0, height: 12 },
    ]),
  ).toEqual([
    { left: 0, top: 0, width: 74, height: 13 },
    { left: 0, top: 20, width: 50, height: 12 },
  ]);
  expect(curvePath([0, 0, 10, 10, 20, 0])).toBe('M0 0 Q10 10 20 0');
});

it('finds a signature that lies across two parts of the file', async () => {
  const parts = ['%PDF- /Byte', 'Range [0 1 2 3]'];
  const answer = (list: string[]) =>
    vi.fn(async () => ({
      body: new ReadableStream({
        start(controller) {
          for (const part of list) controller.enqueue(new TextEncoder().encode(part));
          controller.close();
        },
      }),
    }));
  vi.stubGlobal('fetch', answer(parts));
  expect(await isSigned('viewer://x', new AbortController().signal)).toBe(true);
  vi.stubGlobal('fetch', answer(['%PDF- /FT /Sig']));
  expect(await isSigned('viewer://x', new AbortController().signal)).toBe(false);
});
