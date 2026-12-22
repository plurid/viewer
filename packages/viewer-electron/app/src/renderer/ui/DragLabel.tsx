import { currentLanguage, tr } from '@/domain/language/text';
import type { DragEvent } from 'react';
import type { FileEntry } from '@/domain/contracts';
import type { DragPicture } from '@/domain/files/drag-picture';
import { dragPictureLimits } from '@/domain/files/drag-picture';
import { fileFamily, formatBytes } from '@/domain/files/entries';
import { middleName } from '@/domain/files/path-label';
import { plural } from '@/domain/plural';
import { loadOf } from '@/renderer/explorer/dragged';
import { iconPath } from './Icon';
import type { IconName } from './Icon';
import { measurerFor } from './text-fit';
import './drag-label.css';

/** What a dragged card says. */
interface DragCard {
  family: IconName;
  title: string;
  detail?: string;
  /** Several items show as a pile. */
  pile: boolean;
}

/** The card's own measures, before the zoom of the plane it was taken from. */
const card = {
  /** Clear of the pointer, and of the + macOS puts beside it. */
  fromPointer: 28,
  textWidth: 260,
  padding: 9,
  icon: 17,
  gap: 7,
  radius: 7,
  /** How far each sheet of a pile shows from under the one above. */
  sheet: 4,
};
const largestZoom = 1.25;

/** One item by its name, and a folder's size once measured; several by their count and size. */
export function dragCard(entries: readonly FileEntry[]): DragCard {
  const [first] = entries;
  if (!first) return { family: 'file', title: tr('Nothing'), pile: false };
  const { bytes, unmeasured } = loadOf(entries);
  const size = bytes > 0 ? (unmeasured ? 'at least ' : '') + formatBytes(bytes) : undefined;
  if (entries.length === 1)
    return {
      family: fileFamily(first) as IconName,
      title: first.name,
      detail: first.directory ? size : undefined,
      pile: false,
    };
  const families = new Set(entries.map((entry) => fileFamily(entry)));
  return {
    family: (families.size === 1 ? [...families][0]! : 'file') as IconName,
    title: plural(entries.length, 'item') + (size ? ` · ${size}` : ''),
    detail: tr('{name} and {value} more', {
      name: first.name,
      value: (entries.length - 1).toLocaleString(currentLanguage()),
    }),
    pile: true,
  };
}

/** Reads the theme's colors and sizes as a canvas takes them, through an element that has them. */
function readTheme(family: IconName) {
  const probe = document.createElement('span');
  probe.className = `file-icon family-${family}`;
  probe.hidden = true;
  document.body.append(probe);
  const icon = getComputedStyle(probe).color;
  probe.className = '';
  const color = (token: string) => {
    probe.style.color = `var(--${token})`;
    return getComputedStyle(probe).color;
  };
  const size = (token: string) => {
    probe.style.fontSize = `var(--${token})`;
    return Number.parseFloat(getComputedStyle(probe).fontSize) || 13;
  };
  const theme = {
    icon,
    ink: color('ink'),
    muted: color('muted'),
    surface: color('raised'),
    under: color('surface'),
    line: color('line'),
    title: size('text-compact'),
    detail: size('text-label'),
    family: getComputedStyle(probe).fontFamily,
  };
  probe.remove();
  return theme;
}

/**
 * Draws the card at `zoom`, twice as fine as its size. `centered` leaves as much empty room before
 * the pointer as the card takes after it: macOS puts the middle of a native drag's picture there.
 */
function drawCard(entries: readonly FileEntry[], zoom: number, centered: boolean) {
  const content = dragCard(entries);
  const theme = readTheme(content.family);
  const titleFont = `500 ${theme.title}px ${theme.family}`;
  const detailFont = `400 ${theme.detail}px ${theme.family}`;
  const fitted = (text: string, font: string) => {
    const measure = measurerFor(font);
    if (!measure) return { text, width: 0 };
    const shown = middleName(text, (candidate) => measure(candidate) <= card.textWidth);
    return { text: shown, width: measure(shown) };
  };
  const title = fitted(content.title, titleFont);
  const detail = content.detail ? fitted(content.detail, detailFont) : undefined;
  const lines = theme.title * 1.35 + (detail ? theme.detail * 1.35 : 0);
  const height = Math.ceil(Math.max(card.icon, lines) + card.padding * 1.4);
  const width = Math.ceil(
    card.padding * 2 + card.icon + card.gap + Math.max(title.width, detail?.width ?? 0),
  );
  const pile = content.pile ? card.sheet * 2 : 0;
  const after = card.fromPointer + width + pile + 1;
  const left = (centered ? after : 0) + card.fromPointer;
  const canvas = document.createElement('canvas');
  const box = { width: (centered ? after * 2 : after) * zoom, height: (height + pile + 2) * zoom };
  canvas.width = Math.ceil(box.width * dragPictureLimits.scale);
  canvas.height = Math.ceil(box.height * dragPictureLimits.scale);
  // what a screen reader and a test read of it
  canvas.textContent = [content.title, content.detail].filter(Boolean).join(', ');
  const context = canvas.getContext('2d');
  if (!context) return { canvas, box };
  context.scale(zoom * dragPictureLimits.scale, zoom * dragPictureLimits.scale);
  context.lineWidth = 1;
  context.strokeStyle = theme.line;
  for (const under of content.pile ? [2, 1, 0] : [0]) {
    const inset = under * card.sheet;
    context.beginPath();
    context.roundRect(left + inset + 0.5, inset + 0.5, width - 1, height, card.radius);
    context.fillStyle = under ? theme.under : theme.surface;
    context.fill();
    context.stroke();
  }
  context.save();
  context.translate(left + card.padding, (height - card.icon) / 2 + 0.5);
  context.scale(card.icon / 24, card.icon / 24);
  context.strokeStyle = theme.icon;
  context.lineWidth = 1.6;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.stroke(new Path2D(iconPath(content.family)));
  context.restore();
  const x = left + card.padding + card.icon + card.gap;
  const top = (height - lines) / 2 + 0.5;
  context.textBaseline = 'middle';
  context.font = titleFont;
  context.fillStyle = theme.ink;
  context.fillText(title.text, x, top + theme.title * 0.7);
  if (detail) {
    context.font = detailFont;
    context.fillStyle = theme.muted;
    context.fillText(detail.text, x, top + theme.title * 1.35 + theme.detail * 0.65);
  }
  return { canvas, box };
}

/** How near the item's plane is seen: a card is never smaller than the name it was taken from. */
function zoomOf(item: Element): number {
  const laidOut = item instanceof HTMLElement ? item.offsetHeight : 0;
  const zoom = laidOut ? item.getBoundingClientRect().height / laidOut : 1;
  return Math.min(Math.max(zoom, 1), largestZoom);
}

/**
 * Shows dragged items under the pointer as a card: a name, or how many and how large. Without it
 * Chromium takes a picture of the whole row or tile as the space draws it, so a plane seen from
 * afar gives a name too small to read. For `dragstart`, the only event that may set a picture.
 */
export function showDragLabel(event: DragEvent, entries: readonly FileEntry[]): void {
  const { canvas, box } = drawCard(entries, zoomOf(event.currentTarget), false);
  canvas.className = 'drag-label';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.width = `${box.width}px`;
  canvas.style.height = `${box.height}px`;
  document.body.append(canvas);
  event.dataTransfer.setDragImage(canvas, 0, box.height / 2);
  // Chromium takes the picture when dragstart returns
  setTimeout(() => canvas.remove());
}

/**
 * The same card for a drag of this Mac's files, which the system draws: a PNG, or nothing where it
 * could not be drawn, and the drag then shows the file's icon.
 */
export function dragPicture(item: Element, entries: readonly FileEntry[]): DragPicture | undefined {
  if (!entries.length) return undefined;
  const { canvas } = drawCard(entries, zoomOf(item), true);
  const png = canvas.toDataURL?.('image/png') ?? '';
  if (!png.startsWith(dragPictureLimits.prefix)) return undefined;
  return png.length <= dragPictureLimits.characters ? png : undefined;
}
