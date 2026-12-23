import type { CSSProperties } from 'react';
const paths = {
  network: 'M9 3h6v5H9V3Zm-6 13h6v5H3v-5Zm12 0h6v5h-6v-5ZM12 8v4M6 16v-4h12v4',
  'parent-plane': 'm9 4-5 5 5 5M4 9h10a6 6 0 0 1 6 6v5',
  tag: 'M3 3h7l11 11-7 7L3 10V3Zm4 4h.01',
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 0v14m6-12v14',
  lens: 'M12 3 3 8l9 5 9-5-9-5ZM3 12l9 5 9-5M3 16l9 5 9-5',
  // 2026-10-23: a group of its own each (Text, Project, Navigation)
  text: 'M5 6V4h14v2M12 4v16m-3 0h6',
  briefcase: 'M3 8h18v12H3V8Zm6 0V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3M3 13h18',
  compass: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm3.5 5.5-2 5-5 2 2-5 5-2Z',
  sliders: 'M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1M15 4v4M9 10v4M17 16v4',
  share: 'M12 16V3m-4 4 4-4 4 4M7 11H3v10h18V11h-4',
  drive: 'M5 4h14l3 11v5H2v-5L5 4Zm-3 11h20M6 18h.01M10 18h.01',
  eject: 'm12 3 8 11H4L12 3ZM4 18h16v3H4v-3Z',
  drawing: 'M3 3h18v18H3V3Zm3 14 4-10 8 10H6Zm1-4h10M6 5h.01',
  terminal: 'M3 4h18v16H3V4Zm4 5 3 3-3 3m6 0h4',
  folder: 'M3 7V5a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7Z',
  file: 'M14 3H5v18h14V8l-5-5Zm0 0v5h5',
  image: 'M3 3h18v18H3V3Zm0 14 6-6 4 4 3-3 5 5M16 7h.01',
  model: 'm12 3 9 5v8l-9 5-9-5V8l9-5Zm0 9 9-4M12 12 3 8m9 4v9',
  archive: 'M4 3h16v18H4V3Zm7 0v3h2v3h-2v3h2v3h-2v3h2',
  pdf: 'M14 3H5v18h14V8l-5-5Zm0 0v5h5M8 13h8m-8 4h5',
  code: 'm8 7-5 5 5 5m8-10 5 5-5 5m-3-12-2 14',
  data: 'M3 4h18v16H3V4Zm0 5h18M9 4v16m6-16v16m-12-6h18',
  audio:
    'M9 18V5l11-2v13M9 5l11-2M6 16a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm11-2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  microphone: 'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0V6Zm-4 5a7 7 0 0 0 14 0m-7 7v3m-4 0h8',
  video: 'M3 5h18v14H3V5Zm7 4 5 3-5 3V9Z',
  mail: 'M3 5h18v14H3V5Zm0 0 9 8 9-8',
  sizes: 'M3 4h18v4H3V4Zm0 6h11v4H3v-4Zm0 6h6v4H3v-4Z',
  list: 'M8 5h13M8 12h13M8 19h13M3 5h.01M3 12h.01M3 19h.01',
  grid: 'M3 3h7v7H3V3Zm11 0h7v7h-7V3ZM3 14h7v7H3v-7Zm11 0h7v7h-7v-7Z',
  // a QR code: its three corner squares, and modules where the fourth would be
  qr: 'M3 3h7v7H3V3Zm11 0h7v7h-7V3ZM3 14h7v7H3v-7Zm11 0h3v3h-3v-3Zm4 4h3v3h-3v-3ZM6.5 6.5h.01m10.99 0h.01M6.5 17.5h.01M20.5 14.5h.01M14.5 20.5h.01',
  columns: 'M3 4h18v16H3V4Zm6 0v16m6-16v16',
  'side-by-side': 'M3 4h18v16H3V4Zm9 0v16',
  stacked: 'M3 4h18v16H3V4Zm0 8h18',
  resize: 'M8 3H3v5m13 13h5v-5M3 3l7 7m11 11-7-7M15 3h6v6M3 15v6h6',
  gallery: 'M3 3h18v13H3V3Zm0 18h4m3 0h4m3 0h4m-17-9 4-4 4 4 3-3 5 5',
  left: 'm15 5-7 7 7 7',
  right: 'm9 5 7 7-7 7',
  up: 'm5 15 7-7 7 7',
  down: 'm5 9 7 7 7-7',
  plus: 'M12 5v14M5 12h14',
  close: 'm6 6 12 12M6 18 18 6',
  search: 'M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15ZM16 16l5 5',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  star: 'm12 3 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1 3-6Z',
  home: 'm3 10 9-7 9 7M5 9v12h14V9M9 21v-8h6v8',
  disk: 'M4 3h16v18H4V3Zm0 12h16M8 18h.01m4 0h.01',
  lock: 'M5 11h14v10H5V11Zm3 0V7a4 4 0 0 1 8 0v4M12 15v2',
  cloud: 'M7 19a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 8.5a5.3 5.3 0 0 1-1 10.5H7Z',
  unlock: 'M5 11h14v10H5V11Zm3 0V7a4 4 0 0 1 7.7-1.5M12 15v2',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 3v6l4 2',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  link: 'm9 15 6-6M9 6l3-3a4 4 0 0 1 6 6l-3 3M15 18l-3 3a4 4 0 0 1-6-6l3-3',
  // the camera's Frame plane only; fitting content to its view is `fit`
  frame: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  fit: 'M3 5h18v14H3V5Zm5 4h8v6H8V9Z',
  // one pixel of a picture for one of the screen: 1:1 in fit's frame
  'actual-size': 'M3 5h18v14H3V5Zm4 5 1.5-1v6m6-5 1.5-1v6M12 10.5h.01M12 13.5h.01',
  // a plane's Layout menu: move, size and align
  arrange: 'M3 3h7v9H3V3Zm11 0h7v5h-7V3Zm0 9h7v9h-7v-9ZM3 16h7v5H3v-5Z',
  'zoom-in': 'M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15ZM16 16l5 5M10.5 7.5v6m-3-3h6',
  'zoom-out': 'M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15ZM16 16l5 5m-13.5-10.5h6',
  'folder-plus':
    'M3 7V5a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7Zm9 3v6m-3-3h6',
  pencil: 'M16 3l5 5L8 21H3v-5L16 3Zm-3 3 5 5',
  stop: 'M6 6h12v12H6V6Z',
  tasks: 'm3 7 2 2 4-4m-6 12 2 2 4-4M13 6h8m-8 6h8m-8 6h8',
  // file operations under way: things moving between places, apart from Copy's two sheets
  operations: 'M4 8h13m-4-4 4 4-4 4M20 16H7m4-4-4 4 4 4',
  pin: 'M9 3h6m-5 0v6l-4 5h12l-4-5V3m-2 11v7',
  // What can I do here?, apart from a file's Get info
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.4m0 3h.01',
  chat: 'M4 4h16v12H9l-5 4V4Z',
  // a plane of its own, apart from New Files Plane's plus
  planes: 'M8 8h13v12H8V8ZM3 4h13v4M3 4v12h5',
  // a document's page thumbnails, apart from the plane's navigation
  pages: 'M8 3h12v14H8V3ZM4 7v14h12',
  details: 'M3 4h18v16H3V4Zm12 0v16m2-12h2m-2 4h2',
  'grid-lines': 'M3 3h18v18H3V3Zm0 6h18M3 15h18M9 3v18m6-18v18',
  titlebar: 'M3 4h18v16H3V4Zm0 4h18M6 6h.01M9 6h.01',
  dock: 'M3 4h18v16H3V4Zm0 4h18',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  copy: 'M9 9h12v12H9V9ZM5 15H3V3h12v2',
  move: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3',
  rename: 'M16 3h6m-3 0v18m-3 0h6M3 7h11v10H3V7Z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-6v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  moon: 'M20 14A9 9 0 0 1 10 4a9 9 0 1 0 10 10Z',
  check: 'm4 12 5 5L20 6',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 8v6m0-10h.01',
  refresh: 'M20 8a8 8 0 1 0 1 7M20 3v5h-5',
  rotate: 'M20 8a8 8 0 1 0 1 7M20 3v5h-5M9 10h6v6H9z',
  // a picture's view turned a quarter, apart from a PDF page's Rotate
  'rotate-left': 'M9 12h11v9H9v-9ZM16 8A8 8 0 0 0 4 13m-2.5-2.5L4 13l2.5-2.5',
  'rotate-right': 'M4 12h11v9H4v-9ZM8 8a8 8 0 0 1 12 5m2.5-2.5L20 13l-2.5-2.5',
  restore: 'm9 4-5 5 5 5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'm15 4 5 5-5 5m5-5H10a6 6 0 0 0 0 12h3',
  external: 'M14 3h7v7m0-7L10 14M10 3H3v18h18v-7',
  alias: 'M4 20v-4a5 5 0 0 1 5-5h11m-5-5 5 5-5 5',
  play: 'm7 3 14 9-14 9V3Z',
  pause: 'M6 4h4v16H6V4Zm8 0h4v16h-4V4Z',
  wireframe: 'M3 3h18v18H3V3Zm0 0 18 18M3 21 21 3M12 3v18M3 12h18',
  warning: 'm12 3 10 18H2L12 3Zm0 6v5m0 3h.01',
  sidebar: 'M3 4h18v16H3V4Zm6 0v16M5 8h2m-2 4h2',
  print: 'M6 9V3h12v6M6 18H3v-9h18v9h-3M6 14h12v7H6v-7Z',
  command:
    'M8 8h8v8H8V8ZM8 8H5a2 2 0 1 1 2-2v2m9 0V5a2 2 0 1 1 2 2h-2m0 9h3a2 2 0 1 1-2 2v-2m-9 0v3a2 2 0 1 1-2-2h2',
  settings:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3Z',
};
export type IconName = keyof typeof paths;
/** Icons that point along the line of reading: they turn round in a right-to-left language. */
const mirrored: ReadonlySet<IconName> = new Set(['left', 'right']);
/** An icon's strokes in its 24-unit square, for a canvas. */
export const iconPath = (name: IconName): string => paths[name];
export function Icon({
  name,
  size = 18,
  className,
  style,
}: {
  name: IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      aria-hidden="true"
      pointerEvents="none"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={
        mirrored.has(name) ? ['icon-mirrored', className].filter(Boolean).join(' ') : className
      }
      style={style}
    >
      {name === 'more' ? (
        [5, 12, 19].map((cx) => (
          <circle key={cx} cx={cx} cy={12} r={1.6} fill="currentColor" stroke="none" />
        ))
      ) : (
        <path d={paths[name]} />
      )}
    </svg>
  );
}
