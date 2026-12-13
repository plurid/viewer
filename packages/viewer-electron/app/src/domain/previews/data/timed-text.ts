import { elements, field, tag } from './elements';
import { parseXML, type XMLNode } from './xml';

interface Line {
  start: number;
  end: number;
  markup: string;
}

function timing(root: XMLNode) {
  const parameter = (name: string) =>
    Object.entries(root.attributes).find(([key]) => key.split(':').at(-1) === name)?.[1];
  const base = parameter('timeBase') ?? 'media';
  if (!['media', 'smpte'].includes(base) || (parameter('dropMode') ?? 'nonDrop') !== 'nonDrop')
    return;
  const fps = Number(parameter('frameRate') ?? 30);
  const [a, b] = (parameter('frameRateMultiplier') ?? '1 1').trim().split(/\s+/).map(Number);
  const sub = Number(parameter('subFrameRate') ?? 1);
  if (![fps, a, b, sub].every((v) => Number.isSafeInteger(v) && v! > 0)) return;
  const rate = (fps * a!) / b!;
  const tick = Number(parameter('tickRate') ?? (parameter('frameRate') ? rate * sub : 1));
  if (!Number.isFinite(tick) || tick <= 0) return;
  const units: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60000,
    h: 3600000,
    f: 1000 / rate,
    t: 1000 / tick,
  };
  return (value: string | undefined, fallback: number) => {
    if (value === undefined) return fallback;
    const time = value.trim();
    const offset = /^(\d+(?:\.\d+)?)(ms|[smhft])$/.exec(time);
    if (offset) return Number(offset[1]) * units[offset[2]!]!;
    const clock = /^(?:(\d+):)?(\d{1,2}):([0-5]\d)(?:\.(\d+)|:(\d{2,})(?:\.(\d+))?)?$/.exec(time);
    if (!clock || (clock[1] && Number(clock[2]) > 59)) return NaN;
    const frames = Number(clock[5] ?? 0);
    const fraction = Number(clock[6] ?? 0);
    if (frames >= fps || fraction >= sub) return NaN;
    const seconds = Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
    return 1000 * (seconds + Number('0.' + (clock[4] ?? '0')) + (frames + fraction / sub) / rate);
  };
}

function paragraph(node: XMLNode): string {
  const text: string[] = [];
  function visit(span: XMLNode) {
    for (const child of span.children) {
      if (typeof child === 'string') text.push(child.replace(/\s+/gu, ' '));
      else if (tag(child) === 'br') text.push('\n');
      else if (tag(child) === 'span' || tag(child) === 's') visit(child);
    }
  }
  visit(node);
  return text
    .join('')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** TTML paragraph timing is relative to the parent or to the previous child of a sequence. */
export function timedText(text: string, limit: number) {
  const cues: Line[] = [];
  const invalid = { cues, skipped: 1, truncated: false };
  let root: XMLNode;
  try {
    root = parseXML(new TextEncoder().encode(text));
  } catch {
    return invalid;
  }
  const time = timing(root);
  const body = elements(root, 'body')[0];
  if (!time || tag(root) !== 'tt' || !body) return invalid;
  const head = elements(root, 'head')[0];
  const title = field(elements(head, 'metadata')[0], 'title') || undefined;
  let truncated = false;
  let skipped = 0;
  function visit(node: XMLNode, base: number, boundary: number): number {
    const attrs = node.attributes;
    const start = base + time!(attrs.begin, 0);
    let end = Math.min(
      boundary,
      base + time!(attrs.end, Infinity),
      start + time!(attrs.dur, Infinity),
    );
    if (!Number.isFinite(start) || !(end > start)) {
      skipped++;
      return base;
    }
    if (tag(node) === 'p') {
      if (cues.length >= limit) {
        truncated = true;
        return end;
      }
      const markup = paragraph(node);
      if (markup && Number.isSafeInteger(Math.round(end)) && Math.round(end) > Math.round(start))
        cues.push({ start: Math.round(start), end: Math.round(end), markup });
      else skipped++;
    } else {
      const sequential = node.attributes.timeContainer === 'seq';
      let last = start;
      for (const child of elements(node)) {
        if (truncated) break;
        if (!['div', 'p'].includes(tag(child))) continue;
        last = Math.max(last, visit(child, sequential ? last : start, end));
      }
      if (!attrs.dur && !attrs.end) end = last;
    }
    return end;
  }
  visit(body, 0, Infinity);
  cues.sort((a, b) => a.start - b.start);
  return { title, cues, skipped, truncated };
}
