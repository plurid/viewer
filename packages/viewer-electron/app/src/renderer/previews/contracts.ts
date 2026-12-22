import type { FilePreview } from '@/domain/previews/formats';
import type { EvidenceNavigation } from '@/domain/files/inspection';
import type { DocumentData } from '@/domain/services';
import type { ComponentType } from 'react';
import type {
  ArchiveListing,
  FileEntry,
  FolderListing,
  Resource,
  ResourceRead,
  ViewerAPI,
  PreviewPane,
  Look,
} from '@/domain/contracts';
import type { HtmlPreview } from '@/domain/previews/web';
import type { WorksheetWindow } from '@/domain/previews/documents/office';
import type { DocumentRequest } from '@/domain/previews/documents/requests';
import type { ImageRenditionRequest } from '@/domain/previews/images/rendered';
import type { OfficeLayoutRequest } from '@/domain/previews/documents/layout';
import type { SQLiteReply, SQLiteRequest } from '@/domain/previews/data/sqlite';
import type { PageColors } from '@/domain/previews/documents/dark-pages';
import type {
  GhostscriptStatus,
  PostScriptInspection,
} from '@/domain/previews/documents/postscript';
import type { ModelScrollDevice } from '@/domain/previews/models/scroll-device';
import type { FoundCodes } from '@/domain/barcodes/found';
import type { IconName } from '@/renderer/ui/Icon';

/** Renderer-only capabilities: preview modules never import the workspace or explorer. */
export interface PreviewCommand {
  id: string;
  /** Its English name, translated where it is shown, or what puts a translated one together. */
  label: string | (() => string);
  aliases?: readonly string[];
  /** The key it answers to, as Settings → Shortcuts has it: shown beside it in ⌘K and menus. */
  shortcut?: string;
  primary?: boolean;
  humanOnly?: boolean;
  available?: boolean;
  icon?: IconName;
  /** Why it waits while `available` is false, for ⌘K to say. */
  unavailable?: string;
  run(): void | Promise<void>;
}

/** How page previews (PDF and Office layout) draw their pages: `dark` holds the dark page's
 * colours while pages are dark. `toggle` turns them the other way for every page preview, as the
 * Dark pages setting. Hosts without the setting pass none, and pages are as printed. */
export interface PagePresentation {
  dark?: PageColors;
  toggle(): void;
}

/** Where saved attachments go: beside their message, or to a folder the person chooses. */
export type AttachmentDestination = 'beside' | 'choose';
/** Attachments of the previewed message to save, by their place in its list and the names they are
 * listed by. `message` is the message's place in a mailbox. */
export interface AttachmentSave {
  message?: number;
  attachments: readonly { part: number; name: string }[];
  destination: AttachmentDestination;
}

/** Which of its controls a module shows: `essential`, its main ones, each other one a command, in
 * "…" and in ⌘K; `all`, every one. */
export type PreviewToolbarSet = 'essential' | 'all';
/** A picture's view turned clockwise, in degrees. */
export type QuarterTurn = 90 | 180 | 270;
export interface PreviewContext {
  evidence?: EvidenceNavigation;
  /** Undefined shows every control, as tests do. */
  toolbar?: PreviewToolbarSet;
  /** ← and → turn its pages, as in a plane of its own. Elsewhere they step through files. */
  turnsPages?: boolean;
  resource: Resource;
  state?: {
    get(key: string): unknown;
    set(key: string, value: unknown): void;
    subscribe?(key: string, receive: (value: unknown) => void): () => void;
  };
  limits?: { maxImagePixels: number; maxModelMB: number; modelScrollDevice?: ModelScrollDevice };
  reading?: { fontSize: number };
  active: boolean;
  interactive: boolean;
  signal: AbortSignal;
  look: Look;
  pages?: PagePresentation;
  commands?: { header?: HTMLElement; register(commands: readonly PreviewCommand[]): () => void };
  /** A workspace preview plane's own: its text may be edited where it is. Quick
   * Preview and folder galleries pass none. */
  editing?: { paneID: string };
  /** A format's own keys in effect, for its keys and their hints, as a picture's Rotate Left and
   * Rotate Right ('' for none); the shipped ones where a host passes none. */
  shortcuts?: Readonly<Record<string, string>>;
  /** Opens a local file the preview refers to (a relative link) beside its plane. */
  openRelated?(
    path: string,
    referenceKey?: string,
    match?: { paper: FileEntry; library: FileEntry },
  ): void;
  /** Open a checked location alongside this plane, after confirming the file version. */
  openEvidence?(target: EvidenceNavigation): void;
  reference?: PreviewPane['reference'];
  relationships?: ViewerAPI['relationships'];
  retry?(): void;
  editMedia?(): void;
  editImage?(): void;
  /** Saves a copy of the picture turned as its view is, beside it; the picture stays as it was.
   * Absent where the picture is not a file of its own, as in the Trash or an archive. */
  rotatedCopy?(turn: QuarterTurn): void;
  optimize?(): void;
  editPDF?(): void;
  /** Shows the file's bytes in place of its preview, where the host offers it. */
  showHex?(): void;
  /** Enables the host's Show as Hex control once an ambiguous file (such as `.key`) is confirmed
   * not to be a private key. */
  allowHex?(): void;
  /** Opens the file in its default app. Absent where the file is not one of its own, as an
   * archive's entry or a message's attachment. */
  openInApp?(): void;
  /** Saves attachments of the previewed message as files. Absent where the message is not a file
   * of its own, as inside an archive. */
  saveAttachments?(request: AttachmentSave): Promise<void>;
  services: {
    /** `message`, one message of a mailbox, whose HTML body is the page. */
    htmlPreview(resourceID: string, message?: number): Promise<HtmlPreview>;
    htmlPreviewClose(id: string): Promise<void>;
    thumbnail(file: string, size: number): Promise<string>;
    document(id: string, request?: DocumentRequest): Promise<DocumentData>;
    /** Available only after this view acquired an authorized, versioned resource. */
    cachedDocument?(request?: WorksheetWindow): DocumentData | undefined;
    cancelDocument(id: string, requestID: string): Promise<void>;
    read(id: string, limit?: number): Promise<ResourceRead>;
    archive(id: string): Promise<ArchiveListing>;
    archiveEntry(id: string, name: string): Promise<Resource>;
    /** Present where the desktop SQLite reader is: test hosts and galleries may omit it. */
    sqlite?(id: string, request: SQLiteRequest): Promise<SQLiteReply>;
    rendition(id: string, request?: ImageRenditionRequest): Promise<Resource>;
    videoRendition(id: string, requestID: string): Promise<Resource>;
    officeLayout?(id: string, request: OfficeLayoutRequest): Promise<Resource>;
    inspectPostscript?(id: string, requestID: string): Promise<PostScriptInspection>;
    postscriptStatus?(): Promise<GhostscriptStatus>;
    renderPostscript?(id: string, requestID: string): Promise<Resource>;
    officeImage(id: string, part: string, requestID: string): Promise<Resource>;
    /** The QR codes and barcodes in a picture. Present where the desktop can read them; canceled
     * as a document read is, by its request. */
    imageCodes?(id: string, requestID: string): Promise<FoundCodes>;
    /** Files beside the previewed one, such as a video's subtitles: each is listed and read
     * through its own authorized resource. Test hosts and galleries may omit them. */
    list?(folder: string): Promise<FolderListing>;
    zotero?: ViewerAPI['zotero'];
    lookupMetadata?(
      identifier: string,
      signal: AbortSignal,
    ): ReturnType<ViewerAPI['lookupMetadata']>;
    chooseFolder?: ViewerAPI['chooseFolder'];
    stat?: ViewerAPI['stat'];
    observeFolders?(folders: ReadonlySet<string>, changed: () => void): () => void;
    resource?(path: string): Promise<Resource>;
    release(id: string): Promise<void>;
  };
}
export interface PreviewModule extends FilePreview {
  load(): Promise<{ default: ComponentType<PreviewContext> }>;
  metadata?(context: PreviewContext): Promise<Record<string, string>>;
  thumbnail?(context: PreviewContext): Promise<string | null>;
}
