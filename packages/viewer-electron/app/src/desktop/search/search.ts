import path from 'node:path';
import { opendir } from 'node:fs/promises';
import { spotlightAvailable, spotlightNames, spotlightTagged } from './spotlight';
import type { SearchRequest, SearchBatch, FileEntry } from '@/domain/contracts';
import {
  matchesQuery,
  parseFileQuery,
  QueryError,
  type FileQuery,
  type QueryEntry,
} from '@/domain/search/query';
import { absolute, entryForScan as entry } from '@/desktop/files/filesystem';
import { itemTagger } from '@/desktop/files/folder-tags';
import type { FolderTags } from '@/desktop/files/folder-tags';
import { HiddenPaths } from '@/desktop/files/hidden-paths';
import { searchExclusions } from './exclusions';
import { commonSearchExclusions } from '@/domain/search/exclusions';
import { assertLocalPath } from '@/desktop/files/local-path';

export class Search {
  private requests = new Map<string, AbortController>();
  private work = new Set<Promise<void>>();
  private closed = false;
  constructor(
    private emit: (batch: SearchBatch) => void,
    /** Spotlight lookup; absent where it cannot run (other platforms, the App Store build). */
    private spotlight:
      | ((root: string, query: string, signal: AbortSignal) => Promise<string[]>)
      | null = spotlightAvailable ? spotlightNames : null,
    /** Spotlight's Finder tags, for `tag:`. */
    private tagged: (
      root: string,
      tag: string,
      signal: AbortSignal,
    ) => Promise<string[]> = spotlightTagged,
    private authorize: (file: string) => Promise<void> = async () => {},
    private exclusions: () => readonly string[] = () => commonSearchExclusions,
    /** Whether to find what a repository's `.gitignore` leaves out too. */
    private includeIgnored: () => boolean = () => false,
    /** Finder tags to show on what is found; an agent's search reads none. */
    private tags: FolderTags | null = null,
  ) {}
  cancel(id: string): void {
    this.requests.get(id)?.abort();
  }
  async quiesce(): Promise<void> {
    for (const controller of this.requests.values()) controller.abort();
    await Promise.allSettled(this.work);
  }
  close(): Promise<void> {
    this.closed = true;
    return this.quiesce();
  }
  start(request: SearchRequest): void {
    assertLocalPath(request.root);
    if (this.closed) throw new Error('Folder search has closed.');
    // the file query language (domain/search/query.ts), as the folder filter and the index read it
    let query: FileQuery;
    try {
      query = parseFileQuery(request.query);
    } catch (error) {
      throw error instanceof QueryError ? new Error(error.message) : error;
    }
    this.cancel(request.id);
    const abort = new AbortController();
    this.requests.set(request.id, abort);
    const work = this.walk({ ...request, root: absolute(request.root) }, query, abort).finally(
      () => {
        if (this.requests.get(request.id) === abort) this.requests.delete(request.id);
        this.work.delete(work);
      },
    );
    this.work.add(work);
    void work.catch(() => {});
  }
  private async walk(
    request: SearchRequest,
    query: FileQuery,
    abort: AbortController,
  ): Promise<void> {
    const excluded = searchExclusions(this.exclusions());
    const queue = [{ path: request.root, hidden: false }];
    const visibility = new HiddenPaths();
    let visited = 0,
      errors = 0,
      found = 0,
      truncated = false;
    let entries: FileEntry[] = [];
    let tick = Date.now();
    const flush = (done: boolean, error?: string) => {
      this.emit({
        id: request.id,
        entries,
        done,
        visited,
        errors,
        truncated,
        ...(error ? { error } : {}),
      });
      entries = [];
      tick = Date.now();
    };
    // a tag's files from Spotlight first: the walk then asks each item about them
    const tags = new Map<string, Set<string>>();
    if (excluded(request.root)) {
      flush(true);
      return;
    }
    try {
      for (const tag of query.tags)
        tags.set(tag, new Set(await this.tagged(request.root, tag, abort.signal)));
    } catch (error) {
      flush(
        true,
        'Finder tag lookup failed: ' + (error instanceof Error ? error.message : String(error)),
      );
      return;
    }
    const facts = { tagged: (tag: string) => tags.get(tag) };
    const everything = this.includeIgnored();
    // a search that starts inside an ignored folder is for what is in it
    const start = everything ? undefined : await visibility.ignores.ignoredRoot(request.root, true);
    const ignored = async (file: string, directory: boolean) => {
      if (everything) return false;
      const root = await visibility.ignores.ignoredRoot(file, directory);
      return root !== undefined && root !== start;
    };
    const hiddenPart = (relative: string) =>
      !request.showHidden && relative.split(path.sep).some((part) => part.startsWith('.'));
    // Spotlight answers indexed folders almost at once, by a word of the name; the walk below
    // still completes the list, because Spotlight cannot tell an unindexed folder from one
    // without matches.
    const shown = new Set<string>();
    const addTags = this.tags ? itemTagger(this.tags) : async () => {};
    const word = query.words.toSorted((a, b) => b.length - a.length)[0];
    if (this.spotlight && word)
      try {
        for (const file of await this.spotlight(request.root, word, abort.signal)) {
          if (abort.signal.aborted || shown.size >= 2000) break;
          const relative = path.relative(request.root, file);
          if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
          if (hiddenPart(relative) || excluded(file)) continue;
          try {
            await this.authorize(file);
            const hidden = await visibility.hidden(file, request.root);
            if (!request.showHidden && hidden) continue;
            const item = await entry(file);
            item.hidden ||= hidden;
            if (!request.showHidden && item.hidden) continue;
            if (await ignored(file, item.kind === 'directory')) continue;
            if (!matchesQuery(query, item, facts)) continue;
            await addTags(item);
            entries.push(item);
            shown.add(file);
            found++;
          } catch {
            // The walk reports anything it cannot read.
          }
          if (entries.length >= 64) flush(false);
        }
        if (entries.length) flush(false);
      } catch {
        // Spotlight is only a shortcut; the walk is authoritative.
      }
    try {
      let cursor = 0;
      while (cursor < queue.length && !abort.signal.aborted) {
        const current = queue[cursor++]!;
        const folder = current.path;
        if (excluded(folder)) continue;
        try {
          await this.authorize(folder);
          const hidden = await visibility.names(folder);
          const directory = await opendir(folder);
          for await (const child of directory) {
            if (abort.signal.aborted) break;
            const childHidden =
              current.hidden || child.name.startsWith('.') || hidden.has(child.name);
            if (!request.showHidden && childHidden) continue;
            visited++;
            const file = path.join(folder, child.name);
            if (excluded(file) || (await ignored(file, child.isDirectory()))) continue;
            // Do not recurse through symlinks (cycles and unintended external trees).
            if (child.isDirectory()) queue.push({ path: file, hidden: childHidden });
            if (!shown.has(file)) {
              // a directory read answers names, extensions and kinds; sizes and dates need a stat
              const light: QueryEntry = {
                name: child.name,
                path: file,
                extension: path.extname(child.name).slice(1).toLowerCase(),
                directory: child.isDirectory(),
                hidden: childHidden,
                kind: child.isSymbolicLink()
                  ? 'symlink'
                  : child.isDirectory()
                    ? 'directory'
                    : 'file',
              };
              // Link targets and size-dependent document kinds cannot be decided from a dirent.
              if (
                query.needsStat ||
                child.isSymbolicLink() ||
                light.extension === 'key' ||
                light.extension === 'pub' ||
                matchesQuery(query, light, facts)
              )
                try {
                  await this.authorize(file);
                  const item = await entry(file);
                  item.hidden ||= childHidden;
                  if (matchesQuery(query, item, facts)) {
                    await addTags(item);
                    entries.push(item);
                    found++;
                  }
                } catch {
                  errors++;
                }
            }
            if (entries.length >= 64 || Date.now() - tick > 150) flush(false);
            if (found >= 20000 || visited >= 500000) {
              truncated = true;
              queue.length = 0;
              break;
            }
          }
        } catch {
          errors++;
        }
      }
    } finally {
      flush(true);
    }
  }
}
