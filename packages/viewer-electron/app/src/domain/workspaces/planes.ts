import type { FileEntry, Pane, Workspace } from '@/domain/contracts';
import { gitActionLabels } from '@/domain/comparison/git-actions';
import { previewsAsFile } from '@/domain/previews/documents/embedded';
import {
  hasRemoteLocationScheme,
  remoteBaseName,
  parseRemoteLocation,
  remoteParent,
} from '@/domain/remote/location';

/** The planes a file system item opens in. */
export type ItemPlaneType = Extract<Pane['type'], 'folder' | 'preview'>;
/** A folder opens a files plane. A file, or a document package such as a Pages document, opens a
 * preview plane showing what Quick Preview shows. */
export function itemPlaneType(entry: Pick<FileEntry, 'directory' | 'extension'>): ItemPlaneType {
  return previewsAsFile(entry) ? 'preview' : 'folder';
}

/** Shared identity for plane headers, related-plane navigation and saved views. */
export function paneTitle(pane: Pane, collectionName?: string): string {
  const name = baseName(pane.path);
  switch (pane.type) {
    case 'tools':
      return 'Tool library';
    case 'canvas':
      return pane.title || 'Canvas';
    case 'task':
      return pane.title;
    case 'receipt':
      return 'Command receipt';
    case 'check':
      return `Check ${pane.title}`;
    case 'media':
      return 'Edit media · ' + name;
    case 'layout':
      return (
        'Layout · ' +
        (pane.sources.length === 1 ? baseName(pane.sources[0]!) : `${pane.sources.length} files`)
      );
    case 'browser':
      return pane.title || new URL(pane.url).hostname;
    case 'scratch':
    case 'note':
      return pane.title || 'Untitled';
    case 'journal':
      return 'Journal';
    case 'overview':
      return 'File Overview';
    case 'help':
      return 'Help';
    case 'transcript':
      return 'Live Transcript';
    case 'chat':
      return 'Chat';
    case 'server':
      return 'Server · ' + name;
    case 'diff':
      return 'Compare · ' + name;
    case 'git-changes':
      return 'Git changes · ' + name;
    case 'collection':
      return collectionName || 'Collection';
    case 'search':
      return pane.name;
    case 'terminal':
      return (
        (pane.gitAction ? 'Git ' + gitActionLabels[pane.gitAction] : 'Terminal') + ' · ' + name
      );
    default:
      return name;
  }
}

/** The last path component, for display; a root or empty path is returned unchanged. */
export function baseName(path: string): string {
  if (hasRemoteLocationScheme(path)) return remoteBaseName(path);
  return (
    path
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() || path
  );
}
export function parentPath(path: string): string {
  if (hasRemoteLocationScheme(path)) return remoteParent(path);
  const separator = path.includes('\\') ? '\\' : '/';
  const normalized = path.replace(/[\\/]$/, '');
  const end = normalized.lastIndexOf(separator);
  if (/^[A-Za-z]:[\\/]/.test(path) && end <= 2) return path.slice(0, 3);
  return end <= 0 ? separator : normalized.slice(0, end);
}

/** Compare lexical paths, without resolving links or touching the filesystem. */
export function normalizedPanePath(path: string, platform: string): string {
  if (hasRemoteLocationScheme(path)) {
    parseRemoteLocation(path);
    return path;
  }
  const windows = platform === 'win32';
  const value = windows ? path.replace(/\\/g, '/') : path;
  const prefix = windows && value.startsWith('//') ? '//' : value.startsWith('/') ? '/' : '';
  const segments: string[] = [];
  for (const segment of value.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..' && segments.length) segments.pop();
    else segments.push(segment);
  }
  const normalized = prefix + segments.join('/');
  return windows ? normalized.toLocaleLowerCase() : normalized;
}

export function matchingPane(
  workspace: Workspace,
  path: string,
  type: Pane['type'],
  active: string,
  platform: string,
  scope: { rootID: string; owners: ReadonlyMap<string, string> },
): Pane | undefined {
  const target = normalizedPanePath(path, platform);
  const matches = workspace.panes.filter(
    (pane) =>
      scope.owners.get(pane.id) === scope.rootID &&
      pane.type === type &&
      normalizedPanePath(pane.path, platform) === target,
  );
  return matches.find((pane) => pane.id === active) ?? matches.at(-1);
}
/** Resolves a relative link in a document against the document's folder. Links with a
 * scheme, absolute and protocol-relative links, and in-page anchors stay inert. */
export function relativeLinkTarget(document: string, href?: string): string | undefined {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || /^[\\/#]/.test(href)) return;
  let relative: string;
  try {
    relative = decodeURIComponent(href.replace(/[?#].*$/, ''));
  } catch {
    return;
  }
  if (!relative || relative.includes('\0')) return;
  const windows = /^[A-Za-z]:[\\/]/.test(document);
  const separator = windows ? '\\' : '/';
  const base = parentPath(document);
  const parts = base === separator ? [''] : base.split(/[\\/]/);
  for (const part of relative.split(/[\\/]/)) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length > 1) parts.pop();
    } else parts.push(part);
  }
  return parts.length === 1 ? parts[0] + separator : parts.join(separator);
}
