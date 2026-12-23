/**
 * READING CODES FROM MANY FILES: one reading for each Codes plane, held by this window. The rows
 * can hold private content, so nothing of a reading is saved with the workspace, and a plane that
 * comes back with it reads nothing until the person asks.
 */
import { useSyncExternalStore } from 'react';
import type { FileEntry } from '@/domain/contracts';
import type { CodeRow } from '@/domain/barcodes/batch';
import { codeBatchLimits, planCodeBatch } from '@/domain/barcodes/batch';
import type { FoundCode } from '@/domain/barcodes/found';
import { tr } from '@/domain/language/text';
import { getState } from '@/renderer/state/store';
import { readCollectionFiles } from '@/renderer/explorer/collection-files';
import { errorText } from '@/renderer/ui/error-text';
import { readFileCodes } from './reader';
import type { PageBudget } from './reader';

export type ReadingPhase = 'waiting' | 'listing' | 'reading' | 'stopped' | 'done' | 'failed';
/** A file and why it, or a part of it, was not read. */
export interface FileNote {
  file: FileEntry;
  message: string;
}
export interface CodeReadingState {
  phase: ReadingPhase;
  /** In the order of the files, their pages and the numbers on each page. */
  rows: readonly CodeRow[];
  /** Files to read, and those read to their end or found unreadable. */
  total: number;
  finished: number;
  without: readonly FileEntry[];
  unreadable: readonly FileNote[];
  /** Files read in part. */
  partial: readonly FileNote[];
  notDownloaded: readonly FileEntry[];
  /** Images and PDFs past the file limit. */
  over: number;
  others: number;
  folders: number;
  /** Why the reading ended before its files did, or could not start. */
  message: string;
}
/** What a plane reads: a folder's own files, or files chosen one by one. */
export interface CodeSources {
  folder: string;
  files?: readonly string[];
}

const waiting: CodeReadingState = {
  phase: 'waiting',
  rows: [],
  total: 0,
  finished: 0,
  without: [],
  unreadable: [],
  partial: [],
  notDownloaded: [],
  over: 0,
  others: 0,
  folders: 0,
  message: '',
};

interface Session {
  state: CodeReadingState;
  controller?: AbortController;
}
const sessions = new Map<string, Session>();
const subscribers = new Set<() => void>();
const tell = () => {
  for (const subscriber of subscribers) subscriber();
};
const subscribe = (subscriber: () => void) => {
  subscribers.add(subscriber);
  return () => {
    subscribers.delete(subscriber);
  };
};

export const codeReading = (paneID: string): CodeReadingState =>
  sessions.get(paneID)?.state ?? waiting;
export const useCodeReading = (paneID: string): CodeReadingState =>
  useSyncExternalStore(subscribe, () => codeReading(paneID));

const paneIsOpen = (paneID: string) =>
  getState().saved.workspaces.some((space) => space.panes.some((pane) => pane.id === paneID));
/** Lets go of the readings whose planes were closed. */
function forgetClosed(): void {
  for (const [paneID, session] of sessions)
    if (!paneIsOpen(paneID)) {
      session.controller?.abort();
      sessions.delete(paneID);
    }
}

/** One file's codes, held until every file before it is read, so rows are only ever added below. */
interface FileProgress {
  file: FileEntry;
  rows: CodeRow[];
  codes: number;
  outcome?: { problem?: string; partial?: string };
}

class Reading {
  private readonly files: FileProgress[];
  private readonly budget: PageBudget = { left: codeBatchLimits.pages };
  private readonly rows: CodeRow[] = [];
  private characters = 0;
  /** The first file whose rows are not all listed yet. */
  private head = 0;
  private next = 0;
  private limit = '';

  constructor(
    files: readonly FileEntry[],
    private readonly controller: AbortController,
    private readonly publish: (change: Partial<CodeReadingState>) => void,
    private readonly wanted: () => boolean,
  ) {
    this.files = files.map((file) => ({ file, rows: [], codes: 0 }));
  }

  /** Reads the files, a few at a time, and says why it ended early, if it did. */
  async run(): Promise<string> {
    await Promise.all(Array.from({ length: codeBatchLimits.parallel }, () => this.worker()));
    this.list(true);
    return this.limit;
  }

  private async worker(): Promise<void> {
    const { signal } = this.controller;
    while (!signal.aborted && this.next < this.files.length) {
      // its plane was closed: nobody is waiting for the rest
      if (!this.wanted()) return this.controller.abort();
      if (this.budget.left <= 0)
        return this.end(
          tr('Viewer reads at most {count} PDF pages at a time. Read the rest separately.', {
            count: codeBatchLimits.pages,
          }),
        );
      const progress = this.files[this.next++]!;
      try {
        const partial = await readFileCodes(progress.file, signal, this.budget, (codes, page) =>
          this.found(progress, codes, page),
        );
        progress.outcome = { partial };
      } catch (error) {
        if (signal.aborted) return;
        progress.outcome = { problem: errorText(error) };
      }
      this.list();
    }
  }

  private found(progress: FileProgress, codes: readonly FoundCode[], page?: number): void {
    progress.codes += codes.length;
    for (const code of codes)
      progress.rows.push({ file: progress.file, code, ...(page === undefined ? {} : { page }) });
    this.list();
  }

  /** Lists what is ready, in the files' order; at the end also what later files already gave. */
  private list(all = false): void {
    for (let index = this.head; index < this.files.length; index++) {
      const progress = this.files[index]!;
      for (const row of progress.rows.splice(0)) this.add(row);
      if (all) continue;
      if (!progress.outcome) break;
      this.head = index + 1;
    }
    const read = this.files.filter((item) => item.outcome);
    this.publish({
      rows: [...this.rows],
      finished: read.length,
      without: read
        .filter(({ codes, outcome }) => !codes && !outcome!.problem && !outcome!.partial)
        .map((item) => item.file),
      unreadable: notes(read, 'problem'),
      partial: notes(read, 'partial'),
    });
  }

  private add(row: CodeRow): void {
    if (this.limit) return;
    const size = row.code.text?.length ?? 0;
    if (
      this.rows.length >= codeBatchLimits.codes ||
      this.characters + size > codeBatchLimits.characters
    )
      return this.end(
        tr('The table is full at {count} codes. Read the remaining files separately.', {
          count: this.rows.length,
        }),
      );
    this.characters += size;
    this.rows.push(row);
  }

  private end(limit: string): void {
    this.limit ||= limit;
    this.controller.abort();
  }
}
const notes = (read: readonly FileProgress[], kind: 'problem' | 'partial'): FileNote[] =>
  read.flatMap(({ file, outcome }) => {
    const message = outcome![kind];
    return message ? [{ file, message }] : [];
  });

async function listed(sources: CodeSources) {
  if (!sources.files)
    return (await window.viewer.list(sources.folder)).entries.filter((entry) => !entry.hidden);
  const { entries } = await readCollectionFiles(sources.files);
  if (!entries.length) throw new Error(tr('The files could not be found. They may have moved.'));
  return entries;
}

/** Reads a plane's files from the start. `chosen` is what was selected, when it was just now. */
export async function startCodeReading(
  paneID: string,
  sources: CodeSources,
  chosen?: readonly FileEntry[],
): Promise<void> {
  forgetClosed();
  sessions.get(paneID)?.controller?.abort();
  const controller = new AbortController();
  const { signal } = controller;
  // the plane keeps only the files that were read, so what was past the limit is remembered here
  const over = sessions.get(paneID)?.state.over ?? 0;
  const session: Session = { state: { ...waiting, phase: 'listing' }, controller };
  sessions.set(paneID, session);
  const publish = (change: Partial<CodeReadingState>) => {
    if (sessions.get(paneID) !== session) return;
    session.state = { ...session.state, ...change };
    tell();
  };
  tell();
  try {
    const plan = planCodeBatch(chosen ?? (await listed(sources)));
    if (signal.aborted) return publish({ phase: 'stopped' });
    publish({
      phase: 'reading',
      total: plan.files.length,
      notDownloaded: plan.notDownloaded,
      over: sources.files && !chosen ? over : plan.over,
      others: plan.others,
      folders: plan.folders,
    });
    const reading = new Reading(plan.files, controller, publish, () => paneIsOpen(paneID));
    const message = await reading.run();
    publish({ phase: signal.aborted ? 'stopped' : 'done', message });
  } catch (error) {
    publish(signal.aborted ? { phase: 'stopped' } : { phase: 'failed', message: errorText(error) });
  } finally {
    session.controller = undefined;
  }
}

/** Stops a reading; what it found stays listed. */
export function stopCodeReading(paneID: string): void {
  sessions.get(paneID)?.controller?.abort();
}

/** Forgets every reading: for tests. */
export function resetCodeReadings(): void {
  for (const session of sessions.values()) session.controller?.abort();
  sessions.clear();
}
