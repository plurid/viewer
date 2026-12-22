import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { fileStat } from '@/desktop/files/stats';
import { sameItem } from '@/desktop/files/item-identity';
import { macFiles } from '@/desktop/native/macos-files';
import type { PDFFieldValue, PDFFill, PDFMark } from '@/domain/previews/documents/pdf-fill';
import { inspectPDF, limits, tolerant, writeBuffer } from './pdf';
import type { PDFSource } from './pdf';
import { runProcessor as nativeProcessor } from './process';

/**
 * A copy of a PDF with its form filled in and texts, drawings and highlights on its pages. qpdf
 * puts the changed objects into the document as it is: the form can still be filled in, and what
 * is not touched is carried over. macOS draws the letters (tools/pdf-letters.h), so any script
 * shows in any reader. Nothing says who made the marks.
 */

type Dictionary = Record<string, unknown>;
interface StoredObject {
  value?: unknown;
  stream?: { dict: Dictionary; data?: string };
}
type Objects = Record<string, StoredObject>;
/** A text to draw in a box, or, without a width, in as much room as it takes. */
export interface Lettering {
  text: string;
  /** 0: as large as the box takes. */
  size: number;
  color: [number, number, number];
  width: number;
  height: number;
  align: 0 | 1 | 2;
  wrap: boolean;
  /** Boxes of one character each, or 0. */
  comb: number;
}
export type DrawLetters = (items: readonly Lettering[]) => Promise<Buffer>;
export const drawLetters: DrawLetters = async (items) => {
  const native = macFiles();
  if (!native.pdfLetters) throw new Error('This build of Viewer can’t write text into a PDF.');
  return native.pdfLetters(Buffer.from(JSON.stringify(items)));
};
type Matrix = [number, number, number, number, number, number];
type Box = [number, number, number, number];

const runProcessor: typeof nativeProcessor = (...args) =>
  nativeProcessor(...args).catch((error: Error) => {
    throw new Error(error.message.replace(/\bMedia\b/g, 'PDF'));
  });
const isReference = (value: unknown): value is string =>
  typeof value === 'string' && /^\d+ \d+ R$/.test(value);
const isDictionary = (value: unknown): value is Dictionary =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const number = (value: number) => String(Math.round(value * 1000) / 1000);
const numbers = (values: readonly number[]) => values.map(number).join(' ');
const channels = (hex: string) =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
const flag = { readOnly: 1, multiline: 1 << 12, password: 1 << 13, combo: 1 << 17, comb: 1 << 24 };
/** Turns what is drawn upright so that it reads upright on a page or in a field turned clockwise. */
function turned(rotation: number): Matrix {
  if (rotation === 90) return [0, 1, -1, 0, 0, 0];
  if (rotation === 180) return [-1, 0, 0, -1, 0, 0];
  if (rotation === 270) return [0, -1, 1, 0, 0, 0];
  return [1, 0, 0, 1, 0, 0];
}
const quarter = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value / 90) ? ((value % 360) + 360) % 360 : 0;

/** The document's objects, with what is changed or added kept apart for qpdf. */
class Document {
  readonly updates: Objects = {};
  private next: number;
  constructor(
    private objects: Objects,
    highest: number,
  ) {
    this.next = highest + 1;
  }
  /** What a reference stands for, or the value itself. */
  read(value: unknown): unknown {
    for (let hops = 0; isReference(value) && hops < 32; hops++) {
      const key: string = 'obj:' + value;
      const object = this.updates[key] ?? this.objects[key];
      value = object?.stream ? object.stream.dict : object?.value;
    }
    return value;
  }
  dictionary(value: unknown): Dictionary {
    const found = this.read(value);
    return isDictionary(found) ? found : {};
  }
  list(value: unknown): unknown[] {
    const found = this.read(value);
    return Array.isArray(found) ? found : [];
  }
  set(reference: string, value: Dictionary): void {
    this.updates['obj:' + reference] = { value };
  }
  add(value: unknown): string {
    return this.put({ value });
  }
  stream(dict: Dictionary, data: Buffer | string): string {
    return this.put({
      stream: { dict, data: typeof data === 'string' ? data : data.toString('base64') },
    });
  }
  private put(object: StoredObject): string {
    const reference = `${this.next++} 0 R`;
    this.updates['obj:' + reference] = object;
    return reference;
  }
  /** A value a dictionary has itself or takes from the ones above it. */
  inherited(from: Dictionary, name: string): unknown {
    let at = from;
    for (let depth = 0; depth < 64; depth++) {
      const value = this.read(at[name]);
      if (value !== undefined && value !== null) return value;
      if (!at['/Parent']) return undefined;
      at = this.dictionary(at['/Parent']);
    }
    return undefined;
  }
}

/** The drawn letters, brought over one page at a time with the fonts they use. */
class Letters {
  private known = new Map<string, string>();
  constructor(
    private objects: Objects,
    private pages: readonly string[],
    private document: Document,
  ) {}
  form(index: number): { reference: string; width: number; height: number } {
    const page = this.objects['obj:' + this.pages[index]!]!.value as Dictionary;
    const box = page['/MediaBox'] as Box;
    const content = this.objects['obj:' + String(page['/Contents'])]?.stream;
    if (!content) throw new Error('macOS could not draw the text.');
    const reference = this.document.stream(
      {
        '/Type': '/XObject',
        '/Subtype': '/Form',
        '/BBox': box,
        '/Resources': this.bring(page['/Resources']),
        ...(content.dict['/Filter'] ? { '/Filter': content.dict['/Filter'] } : {}),
      },
      content.data ?? '',
    );
    return { reference, width: box[2] - box[0], height: box[3] - box[1] };
  }
  private bring(value: unknown): unknown {
    if (isReference(value)) {
      const known = this.known.get(value);
      if (known) return known;
      const object = this.objects['obj:' + value];
      if (!object) return null;
      if (object.stream) {
        const { '/Length': _length, ...dict } = object.stream.dict;
        const reference = this.document.stream(
          this.bring(dict) as Dictionary,
          object.stream.data ?? '',
        );
        this.known.set(value, reference);
        return reference;
      }
      // fonts name no object that names them back, so the value is whole before it is added
      const reference = this.document.add(this.bring(object.value));
      this.known.set(value, reference);
      return reference;
    }
    if (Array.isArray(value)) return value.map((item) => this.bring(item));
    if (isDictionary(value))
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, this.bring(item)]),
      );
    return value;
  }
}

/** The size and colour a field writes in, from its default appearance ("/Helv 12 Tf 0 g"). */
export function defaultAppearance(value: string): Pick<Lettering, 'size' | 'color'> {
  const size = Number(/(-?[\d.]+)\s+Tf\b/.exec(value)?.[1] ?? 0);
  const drawn = /((?:[\d.]+\s+)+)(g|rg|k)\b/.exec(value);
  const values = (drawn?.[1] ?? '').trim().split(/\s+/).map(Number);
  const [a = 0, b = 0, c = 0, d = 0] = values;
  const color: Lettering['color'] =
    drawn?.[2] === 'rg'
      ? [a, b, c]
      : drawn?.[2] === 'k'
        ? [(1 - a) * (1 - d), (1 - b) * (1 - d), (1 - c) * (1 - d)]
        : [a, a, a];
  return {
    size: Number.isFinite(size) ? Math.min(300, Math.abs(size)) : 0,
    color: color.map((part) => Math.min(1, Math.max(0, part || 0))) as Lettering['color'],
  };
}
/** A string as qpdf's JSON writes it: text after "u:", bytes after "b:". */
const written = (value: unknown): string =>
  typeof value !== 'string'
    ? ''
    : value.startsWith('u:')
      ? value.slice(2)
      : value.startsWith('b:')
        ? Buffer.from(value.slice(2), 'hex').toString('latin1')
        : '';

/** Something still to draw: its letters are asked for all at once, then put in place. */
interface Waiting {
  lettering: Lettering;
  place(form: ReturnType<Letters['form']>): void;
}

class Filling {
  readonly waiting: Waiting[] = [];
  private added = new Map<string, string[]>();
  constructor(
    private document: Document,
    private catalog: Dictionary,
    private pages: readonly string[],
  ) {}

  field(edit: PDFFieldValue): void {
    const { document } = this;
    const [, id, generation] = /^(\d+)R(\d*)$/.exec(edit.widget)!;
    const reference = `${id} ${generation || 0} R`;
    const widget = document.dictionary(reference);
    const type = document.inherited(widget, '/FT');
    const flags = Number(document.inherited(widget, '/Ff') ?? 0);
    if (widget['/Subtype'] !== '/Widget' || flags & flag.readOnly)
      throw new Error('A field of this form can’t be filled in. Open the PDF again.');
    // a field shown in several places has a widget for each, under the field with its name
    const holder =
      '/T' in widget || !isReference(widget['/Parent']) ? reference : widget['/Parent'];
    const kids = document.list(document.dictionary(holder)['/Kids']).filter(isReference);
    const widgets = kids.length ? kids : [reference];
    if (edit.kind === 'button') {
      if (type !== '/Btn') throw new Error('This field is not a button.');
      return this.button(reference, holder, widgets, edit.on);
    }
    if (type !== (edit.kind === 'text' ? '/Tx' : '/Ch'))
      throw new Error('This field takes another kind of answer.');
    if (edit.kind === 'text') {
      this.value(holder, 'u:' + edit.value);
      const secret = flags & flag.password ? '*'.repeat([...edit.value].length) : edit.value;
      const many = !!(flags & flag.multiline);
      const comb = flags & flag.comb && !many ? Number(document.inherited(widget, '/MaxLen')) : 0;
      for (const each of widgets) this.letters(each, secret, many, comb || 0);
      return;
    }
    const [first] = edit.values;
    this.value(
      holder,
      edit.values.length > 1
        ? edit.values.map((value) => 'u:' + value)
        : first === undefined
          ? null
          : 'u:' + first,
    );
    // a choice may be stored under another name than it shows
    const labels = new Map(
      document.list(document.inherited(widget, '/Opt')).map((option) => {
        const parts = document.list(option);
        return parts.length
          ? [written(parts[0]), written(parts[1])]
          : [written(option), written(option)];
      }),
    );
    const shown = edit.values.map((value) => labels.get(value) ?? value).join('\n');
    for (const each of widgets) this.letters(each, shown, !(flags & flag.combo), 0);
  }

  private value(holder: string, value: unknown): void {
    // a rich text value and a list's own index would still say the old answer
    const { '/RV': _rich, '/I': _index, ...field } = this.document.dictionary(holder);
    this.document.set(holder, { ...field, '/V': value });
  }

  private button(chosen: string, holder: string, widgets: readonly string[], on: boolean): void {
    const { document } = this;
    const states = (widget: string) =>
      Object.keys(
        document.dictionary(document.dictionary(document.dictionary(widget)['/AP'])['/N']),
      ).filter((name) => name !== '/Off');
    if (on && !states(chosen).length) this.checkmark(chosen);
    const [state = '/Yes'] = states(chosen);
    const value = on ? state : '/Off';
    this.document.set(holder, { ...document.dictionary(holder), '/V': value });
    for (const widget of widgets)
      document.set(widget, {
        ...document.dictionary(widget),
        '/AS': on && states(widget).includes(state) ? state : '/Off',
      });
  }

  /** A tick for a checkbox that has no picture of its own. */
  private checkmark(widget: string): void {
    const dict = this.document.dictionary(widget);
    const [left, bottom, right, top] = this.rectangle(dict['/Rect']);
    const [width, height] = [right - left, top - bottom];
    const at = (x: number, y: number) => numbers([x * width, y * height]);
    const picture = this.document.stream(
      { '/Type': '/XObject', '/Subtype': '/Form', '/BBox': [0, 0, width, height] },
      Buffer.from(
        `${number(Math.min(width, height) * 0.12)} w 1 J 1 j ` +
          `${at(0.2, 0.5)} m ${at(0.42, 0.25)} l ${at(0.8, 0.78)} l S`,
      ),
    );
    this.document.set(widget, { ...dict, '/AP': { '/N': { '/Yes': picture } } });
  }

  private letters(widget: string, text: string, wrap: boolean, comb: number): void {
    const { document } = this;
    const dict = document.dictionary(widget);
    const [left, bottom, right, top] = this.rectangle(dict['/Rect']);
    const look = document.dictionary(dict['/MK']);
    const rotation = quarter(look['/R']);
    let [width, height] = [right - left, top - bottom];
    if (rotation % 180) [width, height] = [height, width];
    const form = document.dictionary(this.catalog['/AcroForm']);
    const appearance = defaultAppearance(written(document.inherited(dict, '/DA') ?? form['/DA']));
    const align = Number(document.inherited(dict, '/Q') ?? form['/Q'] ?? 0);
    const behind = this.frame(dict, look, width, height);
    const place = (letters?: string) => {
      const picture = document.stream(
        {
          '/Type': '/XObject',
          '/Subtype': '/Form',
          '/BBox': [0, 0, width, height],
          ...(rotation ? { '/Matrix': turned(rotation) } : {}),
          '/Resources': letters ? { '/XObject': { '/Letters': letters } } : {},
        },
        Buffer.from(`${behind}/Tx BMC ${letters ? 'q /Letters Do Q ' : ''}EMC`),
      );
      document.set(widget, { ...document.dictionary(widget), '/AP': { '/N': picture } });
    };
    if (!text.trim()) return place();
    this.waiting.push({
      lettering: {
        ...appearance,
        text: text.replace(/\r\n?/g, '\n'),
        width,
        height,
        align: align === 1 || align === 2 ? align : 0,
        wrap,
        comb,
      },
      place: ({ reference }) => place(reference),
    });
  }

  /** A field's own background and border, which its new appearance keeps. */
  private frame(dict: Dictionary, look: Dictionary, width: number, height: number): string {
    const operators = { 1: ['g', 'G'], 3: ['rg', 'RG'], 4: ['k', 'K'] } as const;
    const paint = (value: unknown, stroke: 0 | 1) => {
      const parts = this.document.list(value).filter((part) => typeof part === 'number');
      const operator = operators[parts.length as 1 | 3 | 4];
      return operator && `${numbers(parts)} ${operator[stroke]}`;
    };
    const background = paint(look['/BG'], 0);
    const border = paint(look['/BC'], 1);
    const line = Number(this.document.dictionary(dict['/BS'])['/W'] ?? 1);
    return (
      (background ? `q ${background} 0 0 ${numbers([width, height])} re f Q ` : '') +
      (border && line > 0
        ? `q ${border} ${number(line)} w ${numbers([line / 2, line / 2, width - line, height - line])} re S Q `
        : '')
    );
  }

  private rectangle(value: unknown): Box {
    const [a = 0, b = 0, c = 0, d = 0] = this.document.list(value).map(Number);
    return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  }

  mark(mark: PDFMark, date: string): void {
    const { document } = this;
    const page = this.pages[mark.page - 1];
    if (!page) throw new Error('A mark is on a page this PDF no longer has. Open the PDF again.');
    const color = channels(mark.color);
    // listed at once, so that marks lie over one another in the order they were made
    const reference = document.add(null);
    this.added.set(page, [...(this.added.get(page) ?? []), reference]);
    const annotation = (subtype: string, box: Box, picture: string, more: Dictionary) =>
      document.set(reference, {
        '/Type': '/Annot',
        '/Subtype': subtype,
        '/Rect': box,
        '/P': page,
        // printed with the page
        '/F': 4,
        '/M': 'u:' + date,
        '/C': color,
        '/AP': { '/N': picture },
        ...more,
      });
    if (mark.kind === 'text') {
      const rotation = quarter(document.inherited(document.dictionary(page), '/Rotate'));
      this.waiting.push({
        lettering: {
          text: mark.text,
          size: mark.size,
          color,
          width: 0,
          height: 0,
          align: 0,
          wrap: false,
          comb: 0,
        },
        place: ({ reference: letters, width, height }) => {
          const matrix = turned(rotation);
          const picture = document.stream(
            {
              '/Type': '/XObject',
              '/Subtype': '/Form',
              '/BBox': [0, 0, width, height],
              ...(rotation ? { '/Matrix': matrix } : {}),
              '/Resources': { '/XObject': { '/Letters': letters } },
            },
            Buffer.from('q /Letters Do Q'),
          );
          // the box runs right and down from the text's corner, as the page is read
          const across = [matrix[0] * width, matrix[1] * width] as const;
          const down = [-matrix[2] * height, -matrix[3] * height] as const;
          const x = [mark.x, mark.x + across[0] + down[0]];
          const y = [mark.y, mark.y + across[1] + down[1]];
          annotation(
            '/FreeText',
            [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)],
            picture,
            {
              '/Contents': 'u:' + mark.text,
              '/DA': `u:/Helv ${number(mark.size)} Tf ${numbers(color)} rg`,
              '/C': [],
              '/BS': { '/W': 0 },
              ...(rotation ? { '/Rotate': rotation } : {}),
            },
          );
        },
      });
      return;
    }
    if (mark.kind === 'ink') {
      const points = mark.lines.flat();
      const x = points.filter((_, index) => index % 2 === 0);
      const y = points.filter((_, index) => index % 2 === 1);
      const least = (values: number[]) => values.reduce((a, b) => Math.min(a, b)) - mark.width;
      const most = (values: number[]) => values.reduce((a, b) => Math.max(a, b)) + mark.width;
      const box: Box = [least(x), least(y), most(x), most(y)];
      const picture = document.stream(
        { '/Type': '/XObject', '/Subtype': '/Form', '/BBox': box },
        Buffer.from(
          `${numbers(color)} RG ${number(mark.width)} w 1 J 1 j ` + mark.lines.map(curve).join(' '),
        ),
      );
      annotation('/Ink', box, picture, {
        '/InkList': mark.lines,
        '/BS': { '/W': mark.width, '/S': '/S' },
      });
      return;
    }
    const sides = [0, 1, 2, 3].map((side) => mark.boxes.map((box) => box[side]!));
    const box: Box = [
      Math.min(...sides[0]!),
      Math.min(...sides[1]!),
      Math.max(...sides[2]!),
      Math.max(...sides[3]!),
    ];
    const picture = document.stream(
      {
        '/Type': '/XObject',
        '/Subtype': '/Form',
        '/BBox': box,
        '/Group': { '/S': '/Transparency' },
        // the words under it stay as dark as they are
        '/Resources': { '/ExtGState': { '/Over': { '/BM': '/Multiply' } } },
      },
      Buffer.from(
        `/Over gs ${numbers(color)} rg ` +
          mark.boxes
            .map(
              ([left, bottom, right, top]) =>
                `${numbers([left, bottom, right - left, top - bottom])} re`,
            )
            .join(' ') +
          ' f',
      ),
    );
    annotation('/Highlight', box, picture, {
      '/QuadPoints': mark.boxes.flatMap(([left, bottom, right, top]) => [
        ...[left, top, right, top],
        ...[left, bottom, right, bottom],
      ]),
    });
  }

  /** Lists the new marks on their pages, after the ones that were there. */
  finish(fields: boolean): void {
    const { document } = this;
    for (const [page, marks] of this.added) {
      const dict = document.dictionary(page);
      document.set(page, { ...dict, '/Annots': [...document.list(dict['/Annots']), ...marks] });
    }
    // An XFA form keeps a second set of answers, which would still be the old ones.
    const form = this.catalog['/AcroForm'];
    if (!fields || !('/XFA' in document.dictionary(form))) return;
    const { '/XFA': _answers, ...rest } = document.dictionary(form);
    if (isReference(form)) document.set(form, rest);
    else this.catalog['/AcroForm'] = rest;
  }
}

/** A drawn line through its points, curved between them as it was on the screen. */
function curve(points: readonly number[]): string {
  const at = (index: number) => [points[index * 2]!, points[index * 2 + 1]!] as const;
  const count = points.length / 2;
  const parts = [`${numbers(at(0))} m`];
  if (count === 2) return `${parts[0]} ${numbers(at(1))} l S`;
  let from = at(0);
  for (let index = 1; index < count - 1; index++) {
    const control = at(index);
    const next = at(index + 1);
    const to =
      index === count - 2
        ? next
        : ([(control[0] + next[0]) / 2, (control[1] + next[1]) / 2] as const);
    // a quadratic curve as the cubic one PDF has
    const near = (end: readonly [number, number]) =>
      [end[0] + ((control[0] - end[0]) * 2) / 3, end[1] + ((control[1] - end[1]) * 2) / 3] as const;
    parts.push(`${numbers([...near(from), ...near(to), ...to])} c`);
    from = to;
  }
  return parts.join(' ') + ' S';
}

/** Runs qpdf on what is in the private staging file, through a reader of its own: it seeks. */
async function throughStage<T>(
  target: FileHandle,
  output: string,
  bytes: Buffer,
  work: (descriptor: number) => Promise<T>,
): Promise<T> {
  await writeBuffer(target, bytes);
  const reader = await open(
    output,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const [one, other] = await Promise.all([fileStat(target), fileStat(reader)]);
    if (!other.isFile() || !sameItem(one, other) || one.size !== other.size)
      throw new Error('The private PDF staging file changed. Save the copy again.');
    return await work(reader.fd);
  } finally {
    await reader.close();
  }
}

export async function fillPDF(
  executable: string,
  source: PDFSource,
  fill: PDFFill,
  output: string,
  draw: DrawLetters,
  signal: AbortSignal,
  progress: (fraction: number, detail: string) => void,
): Promise<void> {
  signal = AbortSignal.any([signal, AbortSignal.timeout(180_000)]);
  progress(0, 'Reading the PDF');
  const inspected = await inspectPDF(executable, source, signal, true);
  const [header, objects] = inspected.qpdf as [{ maxobjectid?: number }, Objects];
  const highest = Math.max(
    header.maxobjectid ?? 0,
    ...Object.keys(objects).map((key) => Number(/^obj:(\d+) /.exec(key)?.[1] ?? 0)),
  );
  const document = new Document(objects, highest);
  const root = (objects.trailer?.value as Dictionary | undefined)?.['/Root'];
  if (!isReference(root)) throw new Error('This PDF has no catalog that Viewer can read.');
  const catalog = { ...document.dictionary(root) };
  const filling = new Filling(
    document,
    catalog,
    inspected.pages.map((page) => page.object),
  );
  for (const edit of fill.fields) filling.field(edit);
  const date = 'D:' + new Date().toISOString().replace(/\D/g, '').slice(0, 14) + 'Z';
  for (const mark of fill.marks) filling.mark(mark, date);
  const target = await open(output, 'wx+', 0o644);
  try {
    if (filling.waiting.length) {
      progress(0.3, 'Drawing the text');
      const drawn = await draw(filling.waiting.map((item) => item.lettering));
      const json = await throughStage(target, output, drawn, (descriptor) =>
        runProcessor(
          executable,
          [
            ...limits,
            '--json=2',
            '--json-key=pages',
            '--json-key=qpdf',
            '--json-stream-data=inline',
            '--decode-level=none',
            '/dev/fd/3',
          ],
          [descriptor],
          signal,
          { timeout: 30_000, outputLimit: 64 * 1024 * 1024 },
        ),
      );
      const value = JSON.parse(json.toString('utf8')) as {
        pages: { object: string }[];
        qpdf: [unknown, Objects];
      };
      const letters = new Letters(
        value.qpdf[1],
        value.pages.map((page) => page.object),
        document,
      );
      for (const [index, item] of filling.waiting.entries()) item.place(letters.form(index));
    }
    const before = catalog['/AcroForm'];
    filling.finish(fill.fields.length > 0);
    if (catalog['/AcroForm'] !== before) document.set(root, catalog);
    signal.throwIfAborted();
    progress(0.6, 'Writing the copy');
    const patch = Buffer.from(JSON.stringify({ qpdf: [inspected.qpdf[0], document.updates] }));
    const bytes = await throughStage(target, output, patch, (descriptor) =>
      runProcessor(
        executable,
        [
          ...limits,
          ...tolerant,
          '--compress-streams=y',
          '--object-streams=preserve',
          '/dev/fd/3',
          '--update-from-json=/dev/fd/4',
          '-',
        ],
        [source.handle.fd, descriptor],
        signal,
        { timeout: 120_000, outputLimit: 512 * 1024 * 1024 },
      ),
    );
    signal.throwIfAborted();
    await writeBuffer(target, bytes);
    await target.sync();
    progress(1, 'PDF ready');
  } finally {
    await target.close();
  }
}
