import {
  matchesQuery,
  parseFileQuery,
  QueryError,
  withoutTopWords,
  foldText,
  type FileQuery,
} from '@/domain/search/query';
import type { QuerySnapshot } from '@/domain/workspaces/collections';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { opendir, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import type { FileEntry } from '@/domain/contracts';
import type { DocumentData } from '@/domain/services';
import { searchEvidence, sourceVersion, sameSourceVersion } from '@/domain/files/inspection';
import type {
  ApplicationSettings,
  IndexedQuery,
  IndexedResult,
  IndexStatus,
} from '@/domain/services';
import { absolute, entryForScan as entry } from '@/desktop/files/filesystem';
import { HiddenPaths } from '@/desktop/files/hidden-paths';
import { searchExclusions, searchExclusionRules } from './exclusions';
import {
  isScanEvidence,
  ScanReaderUnavailable,
  type ScanReader,
  type ScanText,
} from './scan-reader';
import { errorMessage } from '@/domain/errors';
import { containsPath } from '@/desktop/files/containment';
const maxIndexedCharacters = 150_000;
const candidateLimit = 20_000;
type IndexRoot = IndexStatus['roots'][number];
type SearchSettings = ApplicationSettings['search'];
/** Pictures macOS reads text in; a PDF is read when it has next to no text of its own. */
const scanExtensions = 'pdf jpg jpeg png heic heif tif tiff webp gif bmp avif'.split(' ');
/** Fewer characters than this in a PDF’s own pages make it a scan, as Inspect File counts them. */
const scannedPDFCharacters = 100;
/** How long after a change on disk new scans and photos are looked for. */
const scanDelay = 3000;
/** `scans.lines` for a PDF with text of its own, which needs no reading. */
const notScanned = -1;
/** Everything but the scan settings, which change without the folders being read again. */
export function nameScope(config: SearchSettings): string {
  const { scanRoots: _roots, scanPaused: _paused, scanLimitMB: _limit, ...names } = config;
  return JSON.stringify(names);
}
/** SQLite substr counts Unicode code points. JavaScript string length counts UTF-16 units. */
const sqlLength = (value: string) => Array.from(value).length;

interface IndexedEntry extends FileEntry {
  hiddenRoot?: string;
  /** The item Git ignores that this one is, or is in. */
  ignoredRoot?: string;
}
function indexedEntry(row: { path: string; data: string }): IndexedEntry {
  const item = JSON.parse(row.data) as IndexedEntry;
  item.path = row.path;
  item.parent ??= path.dirname(row.path);
  item.name ??= path.basename(row.path);
  return item;
}

/** What decides which scans and photos are read, and whether they are. */
const scanScope = (config: SearchSettings) =>
  JSON.stringify([config.scanRoots ?? [], config.scanPaused ?? false, config.scanLimitMB]);

/** A document's own text, then the text read from its pictures. */
function withScan(own: DocumentData, scan: ScanText | undefined): DocumentData {
  if (!scan) return own;
  const read = scan.evidence.map((part) => part.text).join('\n');
  return {
    ...own,
    evidence: [...own.evidence, ...scan.evidence],
    text: own.text ? own.text + '\n' + read : read,
    truncated: own.truncated || scan.truncated,
  };
}

export class FileIndex {
  private db: DatabaseSync;
  private compaction?: Promise<void>;
  private scopePending = false;
  private scopeReady = Promise.resolve();
  /**
   * Each stamp is later than the last, even within one millisecond: a crawl compares its stamp
   * with the rows', and one in the same millisecond as the crawl before could not tell that crawl's
   * rows from its own, so a file that had gone stayed. Still the clock's, so the stamps
   * kept on disk order with a new session's.
   */
  private stamped = 0;
  private stamp(): number {
    return (this.stamped = Math.max(Date.now(), this.stamped + 1));
  }
  private roots: IndexStatus['roots'] = [];
  private generation = 0;
  private count?: number;
  /** Rows changed since the count: a crawl recounts at most every two seconds (`status`). */
  private countStale = false;
  private countedAt = 0;
  private config?: ApplicationSettings['search'];
  private excluded: (file: string) => boolean;
  /** The configuration the last `configure` applied (not the initial scope), to tell a repeat. */
  private applied?: string;
  /** A rebuild extracts every document again; any other crawl keeps text stored for its version. */
  private rebuilding = false;
  private active?: Promise<void>;
  private updates: Promise<void> = Promise.resolve();
  /** The pass over scans and photos: apart from `active`, which updates wait for. */
  private scanning?: Promise<void>;
  private scanAgain = false;
  private scanTimer?: ReturnType<typeof setTimeout>;
  private scanAbort?: AbortController;
  private scanCounts?: { read: number; waiting: number };
  private scanFailure = false;
  constructor(
    private file: string,
    private emit: (value: IndexStatus) => void = () => {},
    private extract?: (file: string) => Promise<string | DocumentData>,
    initialScope?: ApplicationSettings['search'],
    private scanner?: Pick<ScanReader, 'read' | 'close'>,
  ) {
    this.config = initialScope;
    this.excluded = searchExclusions(initialScope?.exclusions ?? []);
    this.db = new DatabaseSync(file);
    try {
      this.db.exec(`
        PRAGMA auto_vacuum=INCREMENTAL;
        PRAGMA journal_mode=WAL;
        PRAGMA journal_size_limit=8388608;
        PRAGMA busy_timeout=2000;
        CREATE TABLE IF NOT EXISTS files(
          path TEXT PRIMARY KEY, root TEXT, name TEXT, extension TEXT, size INTEGER,
          modified REAL, hidden INTEGER, directory INTEGER, data TEXT, seen INTEGER
        );
        CREATE INDEX IF NOT EXISTS files_root ON files(root);
        CREATE INDEX IF NOT EXISTS files_ext ON files(extension);
        CREATE INDEX IF NOT EXISTS files_name ON files(name,path);
        CREATE VIRTUAL TABLE IF NOT EXISTS names
          USING fts5(name, content, path UNINDEXED, tokenize='trigram');
      `);
      this.db.exec(
        'CREATE TABLE IF NOT EXISTS source_documents(path TEXT PRIMARY KEY, version TEXT NOT NULL, document TEXT NOT NULL)',
      );
      // Text read from pictures, apart from a document's own: it takes long to read, so a crawl
      // keeps it, and turning it off removes it alone. A row that leaves `files` leaves here too.
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS scans(
          path TEXT PRIMARY KEY, version TEXT NOT NULL, lines INTEGER NOT NULL, document TEXT
        );
        CREATE TRIGGER IF NOT EXISTS files_scans AFTER DELETE ON files
          BEGIN DELETE FROM scans WHERE path=old.path; END;
      `);
      this.db.exec('CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)');
      const version = Number(
        (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version,
      );
      if (version < 2) {
        // Reconcile the disposable search index without touching any source file.
        this.db.exec(`
          BEGIN;
          CREATE TEMP TABLE previous_content AS SELECT path,content FROM names;
          CREATE INDEX previous_content_path ON previous_content(path);
          DELETE FROM names;
          INSERT INTO names(rowid,name,content,path)
            SELECT files.rowid,files.name,coalesce(previous_content.content,''),files.path
            FROM files LEFT JOIN previous_content ON files.path=previous_content.path;
          DROP TABLE previous_content;
          PRAGMA user_version=2;
          COMMIT;
        `);
      }
      // The next crawl, which every start runs, fills it in.
      if (version < 3)
        this.db.exec(`
          BEGIN;
          ALTER TABLE files ADD COLUMN ignored INTEGER NOT NULL DEFAULT 0;
          PRAGMA user_version=3;
          COMMIT;
        `);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  static async open(
    file: string,
    emit?: (value: IndexStatus) => void,
    extract?: (file: string) => Promise<string | DocumentData>,
    initialScope?: ApplicationSettings['search'],
    scanner?: Pick<ScanReader, 'read' | 'close'>,
  ) {
    await mkdir(path.dirname(file), { recursive: true });
    try {
      return new FileIndex(file, emit, extract, initialScope, scanner);
    } catch (error) {
      // SQLITE_CORRUPT or SQLITE_NOTADB. The index is derived from the folders, so a damaged one
      // is kept aside with its journal and built again, instead of failing every search until
      // it is removed by hand.
      if (![11, 26].includes(((error as { errcode?: number }).errcode ?? 0) & 0xff)) throw error;
      const kept = `${file}.unreadable-${Date.now()}`;
      for (const suffix of ['', '-wal', '-shm'])
        await rename(file + suffix, kept + suffix).catch((failure: NodeJS.ErrnoException) => {
          if (!suffix || failure.code !== 'ENOENT') throw failure;
        });
      return new FileIndex(file, emit, extract, initialScope, scanner);
    }
  }
  put(
    item: FileEntry,
    root: string,
    seen = this.stamp(),
    content: string | DocumentData = '',
  ): void {
    this.putMany([{ item, root, seen, content }]);
  }
  ingest(items: FileEntry[], root: string): void {
    for (let start = 0; start < items.length; start += 100)
      if (
        !this.putMany(
          items
            .slice(start, start + 100)
            .map((item) => ({ item, root, seen: this.stamp(), content: '' })),
        )
      )
        break;
  }
  /** `content` undefined: a document unchanged since its text was stored, which stays as it is. */
  private putMany(
    items: { item: FileEntry; root: string; seen: number; content?: string | DocumentData }[],
  ): boolean {
    if (items.length && this.atLimit(items[0]!.root)) return false;
    this.transaction(() => this.write(items));
    return true;
  }
  private transaction(work: () => void): void {
    this.db.exec('BEGIN');
    try {
      work();
      this.db.exec('COMMIT');
      this.countStale = true;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  /** In a transaction. The size limit is the caller's to check: taking text away never waits on it. */
  private write(
    items: { item: FileEntry; root: string; seen: number; content?: string | DocumentData }[],
  ): void {
    const drop = this.db.prepare(
      'DELETE FROM names WHERE rowid=(SELECT rowid FROM files WHERE path=?)',
    );
    const file = this.db.prepare(
      `INSERT INTO files VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET
        root=excluded.root, name=excluded.name, extension=excluded.extension,
        size=excluded.size, modified=excluded.modified, hidden=excluded.hidden,
        directory=excluded.directory, data=excluded.data, seen=excluded.seen,
        ignored=excluded.ignored`,
    );
    const name = this.db.prepare(
      'INSERT INTO names(rowid,name,content,path) VALUES((SELECT rowid FROM files WHERE path=?),?,?,?)',
    );
    for (const { item, root, seen, content } of items) {
      if (content !== undefined) drop.run(item.path);
      file.run(
        item.path,
        root,
        foldText(item.name),
        item.extension,
        item.size,
        item.modified,
        +item.hidden,
        +item.directory,
        JSON.stringify({
          ...item,
          path: undefined,
          parent: item.parent === path.dirname(item.path) ? undefined : item.parent,
          name: item.name === path.basename(item.path) ? undefined : item.name,
        }),
        seen,
        +((item as IndexedEntry).ignoredRoot !== undefined),
      );
      if (content === undefined) continue;
      const own: DocumentData =
        typeof content === 'string'
          ? {
              path: item.path,
              metadata: {},
              evidence: content ? [{ source: 'text', text: content }] : [],
              text: content,
              truncated: content.length > maxIndexedCharacters,
            }
          : content;
      const original = withScan(own, this.keptScan(item));
      name.run(
        item.path,
        foldText(item.name),
        foldText(original.text.slice(0, maxIndexedCharacters)),
        original.text ? item.path : null,
      );
      this.db.prepare('DELETE FROM source_documents WHERE path=?').run(item.path);
      if (original.text) {
        let remaining = maxIndexedCharacters;
        const evidence = original.evidence.flatMap((part) => {
          const text = part.text.slice(0, remaining);
          remaining -= text.length;
          return text ? [{ source: part.source, anchor: part.anchor, text }] : [];
        });
        this.db.prepare('INSERT INTO source_documents VALUES(?,?,?)').run(
          item.path,
          JSON.stringify(sourceVersion(item)),
          JSON.stringify({
            evidence,
            coverageReason: original.coverageReason,
            truncated:
              original.truncated ||
              original.text.length > maxIndexedCharacters ||
              original.evidence.reduce((n, item) => n + item.text.length, 0) > maxIndexedCharacters,
          }),
        );
      }
    }
  }
  remove(file: string): void {
    const paths = this.db
      .prepare('SELECT path FROM files WHERE path=? OR substr(path,1,?)=?')
      .all(file, sqlLength(file) + 1, file + '/') as { path: string }[];
    this.db.exec('BEGIN');
    try {
      for (const row of paths) {
        this.db
          .prepare('DELETE FROM names WHERE rowid=(SELECT rowid FROM files WHERE path=?)')
          .run(row.path);
        this.db.prepare('DELETE FROM files WHERE path=?').run(row.path);
        this.db.prepare('DELETE FROM source_documents WHERE path=?').run(row.path);
      }
      this.db.exec('COMMIT');
      this.count = undefined;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private scope(): { where: string[]; params: (string | number)[] } {
    const roots = this.config?.roots;
    const where = [
      roots?.length ? `files.root IN (${roots.map(() => '?').join(',')})` : roots ? '0=1' : '1=1',
    ];
    const params: (string | number)[] = [...(roots || [])];
    const rules = searchExclusionRules(this.config?.exclusions ?? []);
    for (const rule of rules.paths) {
      const prefix = rule.endsWith(path.sep) ? rule : rule + path.sep;
      where.push('NOT (files.path=? OR substr(files.path,1,?)=?)');
      params.push(rule, sqlLength(prefix), prefix);
    }
    for (const rule of rules.names) {
      where.push('instr(?||files.path||?,?)=0');
      params.push(path.sep, path.sep, path.sep + rule + path.sep);
    }
    return { where, params };
  }
  /** The main database, excluding its transient write-ahead log. A purge can leave
   * reusable pages until compaction returns them to the filesystem. */
  private bytes(usedOnly = false): number {
    const pages = Number(this.db.prepare('PRAGMA page_count').get()?.page_count);
    const pageSize = Number(this.db.prepare('PRAGMA page_size').get()?.page_size);
    const reusable = usedOnly
      ? Number(this.db.prepare('PRAGMA freelist_count').get()?.freelist_count)
      : 0;
    return (pages - reusable) * pageSize;
  }
  /** Stop between bounded transactions, leaving the last complete batch searchable.
   * Permission changes, exclusions and removal of stale entries always remain possible. */
  private atLimit(owner: string): boolean {
    const limit = this.config?.indexLimitMB;
    if (!limit || this.bytes(true) < limit * 1_000_000) return false;
    const root = this.roots.find((item) => item.path === owner);
    if (root && root.status !== 'paused' && root.status !== 'limited') {
      // A reopened index may already hold more entries than a new, lower budget permits.
      root.count = Number(
        this.db.prepare('SELECT count(*) AS n FROM files WHERE root=?').get(owner)?.n,
      );
      root.status = 'limited';
    }
    return true;
  }
  status(): IndexStatus {
    if (this.scopePending && this.config) {
      const { roots, paused } = this.config;
      return {
        roots: roots.map((path) => ({
          path,
          status: paused ? 'paused' : 'indexing',
          count: 0,
          errors: 0,
        })),
        count: 0,
        running: !paused && roots.length > 0,
        bytes: this.bytes(),
      };
    }
    const crawling = this.roots.some((root) => root.status === 'indexing');
    if (
      this.count === undefined ||
      (this.countStale && (!crawling || Date.now() - this.countedAt >= 2000))
    ) {
      // Excluded rows are purged when the exclusions change (`configure`), so the roots alone
      // decide what counts. Filtering every path by the exclusions took a second on 2.5 million
      // rows, and a crawl recounted after every flush: previews waited behind it.
      const roots = this.config?.roots;
      const where = roots?.length
        ? `root IN (${roots.map(() => '?').join(',')})`
        : roots
          ? '0=1'
          : '1=1';
      this.count = Number(
        (
          this.db
            .prepare('SELECT count(*) AS n FROM files WHERE ' + where)
            .get(...(roots ?? [])) as {
            n: number;
          }
        ).n,
      );
      this.countStale = false;
      this.countedAt = Date.now();
    }
    return {
      roots: this.roots.map((root) => ({ ...root })),
      count: this.count,
      running: this.roots.some((root) => root.status === 'indexing'),
      scans: this.scanStatus(),
      bytes: this.bytes(),
    };
  }
  query(request: IndexedQuery, limitCap = 500, includeEvidence = true): IndexedResult {
    const root = request.root;
    const indexed =
      !this.scopePending &&
      (!root ||
        !!this.config?.roots.some(
          (indexedRoot) => containsPath(indexedRoot, root) && !this.excluded(root),
        ));
    // THE FILE QUERY LANGUAGE: domain/search/query.ts, as the folder filter reads it
    let parsed: FileQuery;
    try {
      parsed = parseFileQuery(request.query.trim());
    } catch (error) {
      if (error instanceof QueryError) throw new Error(error.message);
      throw error;
    }
    const { where, params } = this.scope();
    if (this.scopePending) where.push('0=1');
    // SQL narrows by what every match has, the terms side by side at the top; the query then
    // decides each row, so OR, -, patterns, tags and created dates read as they do elsewhere
    const top = !parsed.root ? [] : parsed.root.kind === 'and' ? parsed.root.nodes : [parsed.root];
    const words: string[] = [];
    // `name:` words: the name column alone, with document text on too
    const named: string[] = [];
    let exact = true;
    for (const node of top) {
      if (node.kind === 'text') words.push(node.text);
      else if (node.kind === 'name') named.push(node.text);
      else if (node.kind === 'ext') {
        where.push(`files.extension IN (${node.extensions.map(() => '?').join(',')})`);
        params.push(...node.extensions);
      } else if (node.kind === 'type' && (node.type === 'file' || node.type === 'folder')) {
        where.push('files.directory=?');
        params.push(node.type === 'folder' ? 1 : 0);
        // an app is a folder on disk and not one here: the query decides
        if (node.type === 'folder') exact = false;
      } else if (node.kind === 'size') {
        where.push('files.directory=0 AND files.size' + node.op + '?');
        params.push(node.bytes);
      } else if (node.kind === 'date' && node.field === 'modified') {
        if (node.from !== undefined) {
          where.push('files.modified>=?');
          params.push(node.from);
        }
        if (node.to !== undefined) {
          where.push('files.modified<?');
          params.push(node.to);
        }
      } else exact = false;
    }
    if (root) {
      const prefix = root.replace(/\/$/, '') + '/';
      if (request.recursive === false) {
        where.push("substr(files.path,1,?)=? AND instr(substr(files.path,?),'/')=0");
        params.push(sqlLength(prefix), prefix, sqlLength(prefix) + 1);
      } else {
        where.push('(files.path=? OR substr(files.path,1,?)=?)');
        params.push(root, sqlLength(prefix), prefix);
      }
    }
    if (!request.showHidden) {
      if (root) {
        // An explicitly opened hidden folder does not hide its ordinary children.
        const prefix = root.replace(/\/$/, '') + '/';
        where.push(
          "(files.hidden=0 OR (json_extract(files.data,'$.hiddenRoot') IS NOT NULL AND substr(json_extract(files.data,'$.hiddenRoot'),1,?)<>?))",
        );
        params.push(sqlLength(prefix), prefix);
      } else where.push('files.hidden=0');
    }
    if (!this.config?.includeIgnored) {
      if (root) {
        // A search that starts in an ignored folder, or inside it, is for what is there.
        const prefix = root.replace(/\/$/, '') + '/';
        where.push("(files.ignored=0 OR substr(json_extract(files.data,'$.ignoredRoot'),1,?)<>?)");
        params.push(sqlLength(prefix), prefix);
      } else where.push('files.ignored=0');
    }
    let join = '';
    const long = words.filter((word) => word.length >= 3);
    const short = words.filter((word) => word.length < 3);
    const longNamed = named.filter((word) => word.length >= 3);
    const shortNamed = named.filter((word) => word.length < 3);
    const phrase = (word: string) => '"' + word.replace(/"/g, '""') + '"';
    if (long.length || longNamed.length) {
      const term = [
        ...long.map((word) => (request.content ? '' : 'name:') + phrase(word)),
        ...longNamed.map((word) => 'name:' + phrase(word)),
      ].join(' ');
      // Frequent terms should stop at a page, rather than sort hundreds of thousands of hits.
      // Sparse terms keep the FTS-driven plan. The probe is bounded and never copies file data.
      const frequent =
        Number(
          (
            this.db
              .prepare(
                'SELECT count(*) AS n FROM (SELECT rowid FROM names WHERE names MATCH ? LIMIT 16385)',
              )
              .get(term) as { n: number }
          ).n,
        ) > 16384;
      join = frequent
        ? ' INDEXED BY files_name CROSS JOIN names ON names.rowid=files.rowid '
        : ' JOIN names ON names.rowid=files.rowid ';
      where.push('names MATCH ?');
      params.push(term);
    } else if (short.length || shortNamed.length) join = ' JOIN names ON names.rowid=files.rowid ';
    for (const word of shortNamed) {
      where.push('instr(names.name,?)>0');
      params.push(word);
    }
    for (const word of short) {
      where.push(
        request.content
          ? '(instr(names.name,?)>0 OR instr(names.content,?)>0)'
          : 'instr(names.name,?)>0',
      );
      params.push(...(request.content ? [word, word] : [word]));
    }
    // words in document text are SQL's alone: the query checks the rest
    const check = request.content ? withoutTopWords(parsed) : parsed;
    if (request.content && check.root) exact = false;
    const tags = new Map<string, Set<string>>();
    const facts = {
      tagged: (tag: string) => {
        if (!request.tagged || !Object.hasOwn(request.tagged, tag)) return;
        const paths = request.tagged[tag];
        if (!paths) return;
        if (!tags.has(tag)) tags.set(tag, new Set(paths));
        return tags.get(tag);
      },
    };
    const limit = Math.max(1, Math.min(limitCap, request.limit ?? 150));
    const offset = Math.max(0, request.offset ?? 0);
    const select = this.db.prepare(
      'SELECT files.path,files.data FROM files' +
        join +
        ' WHERE ' +
        where.join(' AND ') +
        ' ORDER BY files.name,files.path LIMIT ? OFFSET ?',
    );
    let entries: FileEntry[];
    let more: boolean;
    let scanLimited = false;
    const decode = (row: { path: string; data: string }): FileEntry => {
      const { hiddenRoot, ignoredRoot: _ignoredRoot, ...item } = indexedEntry(row);
      if (root && hiddenRoot) item.hidden = hiddenRoot !== root && containsPath(root, hiddenRoot);
      return item;
    };
    if (exact) {
      const rows = select.all(...params, limit + 1, offset) as { path: string; data: string }[];
      entries = rows.slice(0, limit).map(decode);
      more = rows.length > limit;
    } else {
      // Stream one ordered result. Only the extra row distinguishes a full scan
      // from one that reached its budget. It is never matched or decoded.
      entries = [];
      more = false;
      let read = 0;
      let matched = 0;
      for (const row of select.iterate(...params, candidateLimit + 1, 0)) {
        if (read++ === candidateLimit) {
          scanLimited = true;
          break;
        }
        const item = decode(row as { path: string; data: string });
        if (!matchesQuery(check, item, facts)) continue;
        if (matched++ < offset) continue;
        if (entries.length === limit) {
          more = true;
          break;
        }
        entries.push(item);
      }
    }
    const evidence =
      request.content && includeEvidence
        ? entries.flatMap((item) => {
            const source = this.db
              .prepare('SELECT version,document FROM source_documents WHERE path=?')
              .get(item.path) as { version: string; document: string } | undefined;
            if (!source || source.version !== JSON.stringify(sourceVersion(item))) return [];
            return (
              searchEvidence(item, JSON.parse(source.document) as DocumentData, parsed.words) ?? []
            );
          })
        : undefined;
    return {
      entries,
      evidence,
      more,
      indexed,
      scanLimited,
      status: this.status(),
    };
  }
  snapshot(request: IndexedQuery): QuerySnapshot {
    const result = this.query({ ...request, offset: 0, limit: 10000 }, 10000, false);
    if (!result.indexed)
      throw new Error('Index this location before selecting all indexed matches.');
    if (
      result.status.roots.some(
        (root) =>
          root.status === 'limited' &&
          (!request.root ||
            containsPath(root.path, request.root) ||
            containsPath(request.root, root.path)),
      )
    )
      throw new Error(
        'The index size limit was reached. Raise it or exclude folders in Settings → Search before selecting all matches.',
      );
    if (
      result.status.running ||
      result.status.roots.some(
        (root) =>
          (!request.root || containsPath(root.path, request.root)) && root.status !== 'ready',
      )
    )
      throw new Error(
        'Wait for this location to finish indexing before taking a selection snapshot.',
      );
    if (result.scanLimited)
      throw new Error('This query reached its scan limit. Narrow it before selecting all matches.');
    if (result.more)
      throw new Error(
        'This query has more than 10,000 matches. Narrow the query before taking a basket snapshot.',
      );
    return {
      id: randomUUID(),
      // the tags' paths were looked up for this query: the snapshot keeps the query only
      query: { ...request, offset: undefined, limit: undefined, tagged: undefined },
      entries: result.entries,
      created: Date.now(),
      coverage: 'indexed-matches',
    };
  }
  configure(config: ApplicationSettings['search'], rebuild = false): Promise<void> {
    // An unchanged configuration crawls again only the roots it could not read, which a folder pick
    // may have made readable: every pick configured the index anew, and every configuration crawled
    // every root from the start. A rebuild crawls everything and extracts every document again.
    const applied = nameScope(config);
    if (!rebuild && applied === this.applied) {
      const scans = scanScope(config) !== scanScope(this.config!);
      this.config = config;
      if (scans) this.configureScans();
      this.retryOffline();
      return this.scopeReady;
    }
    this.applied = applied;
    this.scanAbort?.abort();
    this.rebuilding = rebuild;
    this.config = config;
    this.excluded = searchExclusions(config.exclusions);
    // Each purge reads every row, which takes seconds in a large index, and every launch configured
    // anew: they run only when the folders, their text permission or the exclusions changed.
    const purge = JSON.stringify([
      config.roots,
      config.contentRoots,
      [...config.exclusions].sort(),
    ]);
    const generation = ++this.generation;
    const applyScope = () => {
      if (generation !== this.generation) return;
      this.scopePending = true;
      try {
        if (this.meta('purged') !== purge) {
          this.purge(config);
          this.setMeta('purged', purge);
        }
        if (rebuild) this.db.exec('DELETE FROM scans');
        this.purgeScans();
        this.scopePending = false;
      } catch (error) {
        this.applied = undefined;
        throw error;
      }
    };
    this.count = undefined;
    if (this.compaction) {
      this.scopePending = true;
      this.scopeReady = this.compaction.catch(() => {}).then(applyScope);
    } else {
      applyScope();
      this.scopeReady = Promise.resolve();
    }
    const ready = this.scopeReady;
    this.active = (this.active ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        await ready;
        if (generation !== this.generation) return;
        this.roots = config.roots.map((path) => ({
          path,
          status: config.paused ? 'paused' : 'indexing',
          count: 0,
          errors: 0,
        }));
        this.emit(this.status());
        if (!config.paused) await this.crawl(this.roots, generation);
        // the rebuild is done: a later crawl of a changed folder keeps what it extracted
        if (generation !== this.generation) return;
        this.rebuilding = false;
        try {
          await this.reclaim(generation, rebuild);
        } catch {
          // Space recovery can need extra disk space. Searches and watcher updates still work.
          console.warn('The file index could not reclaim unused disk space.');
        }
        this.readScans();
      });
    return ready;
  }
  private async reclaim(generation: number, rebuild: boolean): Promise<void> {
    const free = this.db.prepare('PRAGMA freelist_count');
    const available = () => Number(free.get()?.freelist_count);
    if (available() < (rebuild ? 1 : 256)) return;
    if (Number(this.db.prepare('PRAGMA auto_vacuum').get()?.auto_vacuum) === 2) {
      // Return up to a MiB of 4 KiB pages at a time so the worker can answer searches.
      while (generation === this.generation && available() > 0) {
        this.db.exec('PRAGMA incremental_vacuum(256)');
        await new Promise((resolve) => setImmediate(resolve));
      }
    } else if (this.file !== ':memory:') {
      // SQLite needs one full VACUUM to enable incremental recovery on an existing database.
      // Its separate WAL connection leaves queries available; scope changes wait to write.
      const worker = new Worker(
        `
        const { workerData } = require('node:worker_threads');
        const { DatabaseSync } = require('node:sqlite');
        const db = new DatabaseSync(workerData);
        try { db.exec('PRAGMA auto_vacuum=INCREMENTAL; VACUUM'); }
        finally { db.close(); }
      `,
        { eval: true, workerData: this.file },
      );
      this.compaction = new Promise<void>((resolve, reject) => {
        worker.once('error', reject);
        worker.once('exit', (code) =>
          code === 0 ? resolve() : reject(new Error('The index could not be compacted.')),
        );
      });
      try {
        await this.compaction;
      } finally {
        this.compaction = undefined;
      }
    }
    this.db.exec('PRAGMA wal_checkpoint(PASSIVE)');
  }
  /**
   * Removes what the configuration no longer allows: rows outside the folders, body text outside
   * the text-permitted folders, and rows the exclusions now name. Every row left is searchable,
   * so `status` counts by root alone.
   */
  private purge(config: ApplicationSettings['search']): void {
    // Revoked folder authority must remove names and metadata as well as body text.
    const deniedPaths: string[] = [],
      deniedArgs: (string | number)[] = [];
    for (const root of config.roots) {
      const prefix = root.replace(/\/$/, '') + '/';
      deniedPaths.push('NOT (path=? OR substr(path,1,?)=?)');
      deniedArgs.push(root, sqlLength(prefix), prefix);
    }
    const where = deniedPaths.length ? deniedPaths.join(' AND ') : '1';
    this.db
      .prepare('DELETE FROM names WHERE rowid IN (SELECT rowid FROM files WHERE ' + where + ')')
      .run(...deniedArgs);
    this.db.prepare('DELETE FROM files WHERE ' + where).run(...deniedArgs);
    // A narrower configured folder can still cover rows owned by a removed root, even offline.
    if (config.roots.length) {
      const owners = [...config.roots].sort((a, b) => b.length - a.length);
      const cases = owners.map(() => 'WHEN path=? OR substr(path,1,?)=? THEN ?').join(' ');
      const params = owners.flatMap((root) => {
        const prefix = root.endsWith(path.sep) ? root : root + path.sep;
        return [root, sqlLength(prefix), prefix, root];
      });
      const placeholders = owners.map(() => '?').join(',');
      this.db
        .prepare(
          'UPDATE files SET root=CASE ' +
            cases +
            ' ELSE root END WHERE root NOT IN (' +
            placeholders +
            ')',
        )
        .run(...params, ...owners);
    }
    // Excluded folders and names, which a crawl skips but an earlier configuration indexed.
    const rules = searchExclusionRules(config.exclusions);
    const excluded: string[] = [],
      excludedArgs: (string | number)[] = [];
    for (const rule of rules.paths) {
      const prefix = rule.endsWith(path.sep) ? rule : rule + path.sep;
      excluded.push('(path=? OR substr(path,1,?)=?)');
      excludedArgs.push(rule, sqlLength(prefix), prefix);
    }
    for (const rule of rules.names) {
      excluded.push('instr(?||path||?,?)>0');
      excludedArgs.push(path.sep, path.sep, path.sep + rule + path.sep);
    }
    if (excluded.length) {
      const named = excluded.join(' OR ');
      this.db
        .prepare('DELETE FROM names WHERE rowid IN (SELECT rowid FROM files WHERE ' + named + ')')
        .run(...excludedArgs);
      this.db.prepare('DELETE FROM files WHERE ' + named).run(...excludedArgs);
    }
    // Revoking text-index permission removes stored body text, even while paused.
    const denied = ["content<>''"],
      args: (string | number)[] = [];
    for (const root of config.contentRoots) {
      const prefix = root.replace(/\/$/, '') + '/';
      denied.push('NOT (path=? OR substr(path,1,?)=?)');
      args.push(root, sqlLength(prefix), prefix);
    }
    this.db.prepare("UPDATE names SET content='' WHERE " + denied.join(' AND ')).run(...args);
    this.db.exec(
      "DELETE FROM source_documents WHERE path NOT IN (SELECT path FROM files) OR path IN (SELECT path FROM names WHERE content='')",
    );
  }
  private meta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key=?').get(key) as
      { value: string } | undefined;
    return row?.value;
  }
  private setMeta(key: string, value: string): void {
    this.db
      .prepare(
        'INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      )
      .run(key, value);
  }
  /** Crawls again, in the current configuration, the roots that could not be read. */
  private retryOffline(): void {
    if (this.config?.paused) return;
    const generation = this.generation;
    this.active = (this.active ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        if (generation !== this.generation) return;
        const offline = this.roots.filter((root) => root.status === 'offline');
        for (const root of offline) {
          root.status = 'indexing';
          root.count = 0;
          root.errors = 0;
        }
        if (offline.length) {
          this.emit(this.status());
          await this.crawl(offline, generation);
          this.readScans();
        }
      });
  }
  // READING SCANS AND PHOTOS

  /** Whether the person lets this item's pictures be read: its folder, with Contents on too. */
  private scanAllowed(item: IndexedEntry): boolean {
    const covered = (roots: readonly string[] = []) =>
      roots.some((root) => containsPath(root, item.path));
    return (
      covered(this.config?.scanRoots) &&
      covered(this.config?.contentRoots) &&
      !this.namesOnly(item) &&
      !this.excluded(item.path)
    );
  }
  /** The text read from this version of the item; what was read from another version goes. */
  private keptScan(item: FileEntry): ScanText | undefined {
    const row = this.db
      .prepare('SELECT version,document FROM scans WHERE path=?')
      .get(item.path) as { version: string; document: string | null } | undefined;
    if (!row) return undefined;
    if (row.version !== JSON.stringify(sourceVersion(item)) || !this.scanAllowed(item)) {
      this.db.prepare('DELETE FROM scans WHERE path=?').run(item.path);
      return undefined;
    }
    return row.document ? (JSON.parse(row.document) as ScanText) : undefined;
  }
  /** The document's own text as stored, without what was read from its pictures. */
  private ownText(file: string): DocumentData {
    const row = this.db.prepare('SELECT document FROM source_documents WHERE path=?').get(file) as
      { document: string } | undefined;
    const stored = row && (JSON.parse(row.document) as DocumentData);
    const evidence = (stored?.evidence ?? []).filter((part) => !isScanEvidence(part));
    return {
      path: file,
      metadata: {},
      evidence,
      text: evidence.map((part) => part.text).join('\n'),
      truncated: !!stored?.truncated && evidence.length > 0,
      coverageReason: stored?.coverageReason,
    };
  }
  /** In a transaction: stores one row's text again, after its scan text came or went. */
  private refreshText(file: string): void {
    const row = this.db.prepare('SELECT path,root,data,seen FROM files WHERE path=?').get(file) as
      { path: string; root: string; data: string; seen: number } | undefined;
    if (row)
      this.write([
        { item: indexedEntry(row), root: row.root, seen: row.seen, content: this.ownText(file) },
      ]);
  }
  /** Turning a folder off removes the text read there, also while reading is paused. */
  private purgeScans(): void {
    const roots = JSON.stringify([this.config?.scanRoots ?? [], this.config?.contentRoots ?? []]);
    if (this.meta('scans') !== roots) {
      const rows = this.db
        .prepare(
          'SELECT files.path,files.data,scans.lines FROM scans JOIN files ON files.path=scans.path',
        )
        .all() as { path: string; data: string; lines: number }[];
      const gone = rows.filter((row) => !this.scanAllowed(indexedEntry(row)));
      if (gone.length)
        this.transaction(() => {
          const drop = this.db.prepare('DELETE FROM scans WHERE path=?');
          for (const row of gone) {
            drop.run(row.path);
            if (row.lines > 0) this.refreshText(row.path);
          }
        });
      this.setMeta('scans', roots);
    }
    this.scanCounts = undefined;
  }
  private configureScans(): void {
    this.scanAbort?.abort();
    if (!this.compaction) this.purgeScans();
    else {
      // nothing can be written until the index is compacted, and nothing turned off may show
      this.scopePending = true;
      this.scopeReady = this.compaction
        .catch(() => {})
        .then(() => {
          this.purgeScans();
          this.scopePending = false;
        });
    }
    void this.scopeReady.then(() => {
      this.readScans();
      this.emit(this.status());
    });
  }
  /** Rows still to be read. Hidden files, and what a photo library makes of its originals, are not. */
  private scansWaiting(): { where: string; params: (string | number)[] } | undefined {
    const config = this.config;
    const roots = (config?.scanRoots ?? []).flatMap((scan) =>
      (config?.contentRoots ?? []).flatMap((content) =>
        containsPath(content, scan) ? [scan] : containsPath(scan, content) ? [content] : [],
      ),
    );
    if (!this.scanner || !roots.length) return undefined;
    const params: (string | number)[] = [
      ...scanExtensions,
      Math.min(64, config?.scanLimitMB ?? 20) * 1_000_000,
    ];
    const inside = [...new Set(roots)].map((root) => {
      const prefix = root.replace(/\/$/, '') + '/';
      params.push(root, sqlLength(prefix), prefix);
      return 'files.path=? OR substr(files.path,1,?)=?';
    });
    return {
      where:
        `files.extension IN (${scanExtensions.map(() => '?').join(',')}) AND files.directory=0 ` +
        'AND files.hidden=0 AND files.size BETWEEN 1 AND ? ' +
        (config?.includeIgnored ? '' : 'AND files.ignored=0 ') +
        "AND json_extract(files.data,'$.notDownloaded') IS NULL " +
        "AND json_extract(files.data,'$.kind')='file' " +
        "AND instr(files.path,'.photoslibrary/resources/')=0 " +
        `AND (${inside.join(' OR ')}) ` +
        'AND NOT EXISTS (SELECT 1 FROM scans WHERE scans.path=files.path)',
      params,
    };
  }
  private scanStatus(): IndexStatus['scans'] {
    const waiting = this.scansWaiting();
    if (!waiting) return undefined;
    this.scanCounts ??= {
      read: Number(this.db.prepare('SELECT count(*) AS n FROM scans WHERE lines>=0').get()?.n),
      waiting: Number(
        this.db
          .prepare('SELECT count(*) AS n FROM files WHERE ' + waiting.where)
          .get(...waiting.params)?.n,
      ),
    };
    return {
      ...this.scanCounts,
      state: this.scanFailure
        ? 'unavailable'
        : this.config?.scanPaused || this.config?.paused
          ? 'paused'
          : this.scanning
            ? 'reading'
            : 'ready',
    };
  }
  /** After a change on disk. Looking for what is unread takes a moment in a large photo library, so
   * only a scan, a photo or a folder asks for it, and a burst of them asks once. */
  private scanSoon(file: string): void {
    const extension = path.extname(file).slice(1).toLowerCase();
    if (this.scanTimer || (extension && !scanExtensions.includes(extension))) return;
    if (!this.scansWaiting()) return;
    this.scanTimer = setTimeout(() => {
      this.scanTimer = undefined;
      this.readScans();
    }, scanDelay);
  }
  /** Starts the pass, or has the running one look again: a file changed, or the settings did. */
  private readScans(): void {
    this.scanCounts = undefined;
    if (this.scanning) {
      this.scanAgain = true;
      return;
    }
    if (this.config?.paused || this.config?.scanPaused || !this.scansWaiting()) return;
    this.scanFailure = false;
    this.scanning = this.scanPass()
      .catch((error: unknown) => {
        this.scanFailure = error instanceof ScanReaderUnavailable;
        console.warn('Reading scans and photos stopped: ' + errorMessage(error));
      })
      .then(() => {
        this.scanner?.close();
        this.scanning = undefined;
        this.scanCounts = undefined;
        if (this.scanAgain && !this.scanFailure) {
          this.scanAgain = false;
          this.readScans();
        }
      });
    const { scanning } = this;
    void scanning.then(() => {
      if (!this.scanning && this.db.isOpen) this.emit(this.status());
    });
  }
  /** The newest first: what a person looks for is usually recent. */
  private async scanPass(): Promise<void> {
    const generation = this.generation;
    // gone, moved or changed since the crawl: the next change or crawl brings them again
    const skipped = new Set<string>();
    let told = Date.now();
    for (;;) {
      this.scanAgain = false;
      const abort = (this.scanAbort = new AbortController());
      const going = () => generation === this.generation && !abort.signal.aborted;
      const waiting = this.config?.scanPaused ? undefined : this.scansWaiting();
      if (!waiting || generation !== this.generation) return;
      const rows = this.db
        .prepare(
          `SELECT files.path,files.root,files.data FROM files WHERE ${waiting.where} ORDER BY files.modified DESC LIMIT ?`,
        )
        .all(...waiting.params, 200 + skipped.size) as {
        path: string;
        root: string;
        data: string;
      }[];
      const next = rows.filter((row) => !skipped.has(row.path));
      if (!next.length) return;
      for (const row of next) {
        await this.compaction?.catch(() => {});
        if (!going()) break;
        const item = indexedEntry(row);
        const current = async () => {
          const now = await entry(row.path).catch(() => undefined);
          return now?.kind === 'file' && sameSourceVersion(sourceVersion(item), sourceVersion(now));
        };
        if (item.extension === 'pdf' && this.hasOwnPages(row.path)) {
          this.storeScan(item, undefined);
          continue;
        }
        if (!(await current())) {
          skipped.add(row.path);
          continue;
        }
        if (!going()) break;
        if (this.atLimit(row.root)) return;
        const started = Date.now();
        let scan: ScanText;
        try {
          scan = await this.scanner!.read(row.path, item.extension === 'pdf', abort.signal);
        } catch (error) {
          if (!going()) break;
          if (error instanceof ScanReaderUnavailable) throw error;
          if ((error as NodeJS.ErrnoException).code) {
            // not readable now: a permission or a disk can come back
            skipped.add(row.path);
            continue;
          }
          // a file that stops the reader, or takes too long, is not tried until it changes
          scan = { evidence: [], truncated: false };
        }
        if (!(await current())) {
          skipped.add(row.path);
          continue;
        }
        await this.compaction?.catch(() => {});
        if (!going()) break;
        this.storeScan(item, scan);
        if (Date.now() - told > 1000) {
          told = Date.now();
          this.emit(this.status());
        }
        // as long at rest as at work: hours of photos should not keep the fans running
        await this.rest(Math.min(2000, Date.now() - started), abort.signal);
      }
    }
  }
  private rest(milliseconds: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, milliseconds);
      signal.addEventListener('abort', done, { once: true });
    });
  }
  private hasOwnPages(file: string): boolean {
    const pages = this.ownText(file).evidence.filter((part) => part.source.startsWith('page '));
    return pages.reduce((sum, part) => sum + part.text.length, 0) >= scannedPDFCharacters;
  }
  /** `scan` undefined: a PDF with text of its own. */
  private storeScan(item: FileEntry, scan: ScanText | undefined): void {
    // the row can have changed or gone while the file was read
    const row = this.db.prepare('SELECT path,data FROM files WHERE path=?').get(item.path) as
      { path: string; data: string } | undefined;
    const version = JSON.stringify(sourceVersion(item));
    if (!row || JSON.stringify(sourceVersion(indexedEntry(row))) !== version) return;
    const text = !!scan?.evidence.length;
    this.transaction(() => {
      this.db
        .prepare('INSERT OR REPLACE INTO scans VALUES(?,?,?,?)')
        .run(
          item.path,
          version,
          scan ? scan.evidence.length : notScanned,
          text ? JSON.stringify(scan) : null,
        );
      if (text) this.refreshText(item.path);
    });
    if (this.scanCounts) {
      this.scanCounts.waiting = Math.max(0, this.scanCounts.waiting - 1);
      if (scan) this.scanCounts.read++;
    }
  }
  /** For tests: the pass over scans and photos, and any it asked for, is done. */
  async scansSettled(): Promise<void> {
    if (this.scanTimer) {
      clearTimeout(this.scanTimer);
      this.scanTimer = undefined;
      this.readScans();
    }
    while (this.scanning) await this.scanning;
  }

  /** An ignored item keeps its name, for a search inside its folder, and none of its text. */
  private namesOnly(item: IndexedEntry): boolean {
    return item.ignoredRoot !== undefined && !this.config?.includeIgnored;
  }
  /** Whether the document's text, and its search row, are stored for its current version. */
  private extracted(item: FileEntry): boolean {
    const row = this.db
      .prepare(
        'SELECT source_documents.version AS version FROM source_documents JOIN files ON files.path=source_documents.path JOIN names ON names.rowid=files.rowid WHERE source_documents.path=?',
      )
      .get(item.path) as { version: string } | undefined;
    return row?.version === JSON.stringify(sourceVersion(item));
  }
  /** The filename pass stores metadata and keeps text only for unchanged documents.
   * Read pending documents in row order without keeping a second list of paths in memory. */
  private async fillText(
    owner: string,
    root: IndexRoot,
    seen: number,
    generation: number,
  ): Promise<boolean> {
    const config = this.config;
    if (
      !config?.indexLimitMB ||
      !this.extract ||
      !config.contentRoots.some(
        (folder) => containsPath(folder, root.path) || containsPath(root.path, folder),
      )
    )
      return true;
    const next = this.db.prepare(
      'SELECT rowid, path, data FROM files WHERE root=? AND seen=? AND rowid>? AND directory=0 AND size<=16000000 ' +
        'AND NOT EXISTS (SELECT 1 FROM source_documents WHERE source_documents.path=files.path) ORDER BY rowid LIMIT 100',
    );
    let after = 0;
    let tick = Date.now();
    while (generation === this.generation) {
      const rows = next.all(owner, seen, after) as { rowid: number; path: string; data: string }[];
      if (!rows.length) return true;
      for (const row of rows) {
        after = row.rowid;
        if (!config.contentRoots.some((root) => containsPath(root, row.path))) continue;
        const item = indexedEntry(row);
        // its text is read once it is on this Mac: reading it now would download it
        if (item.kind !== 'file' || item.notDownloaded || this.namesOnly(item)) continue;
        if (this.atLimit(owner)) return false;
        // A path may have become a link since the filename pass. Only extract and
        // publish for the captured version and the still-authorized generation.
        const version = sourceVersion(item);
        const unchanged = async () => {
          const current = await entry(row.path).catch(() => undefined);
          return current?.kind === 'file' && sameSourceVersion(version, sourceVersion(current));
        };
        if (!(await unchanged())) {
          root.errors++;
          continue;
        }
        if (generation !== this.generation) return false;
        const content = await this.extract(row.path).catch(() => '');
        if (generation !== this.generation) return false;
        if (content && !(await unchanged())) {
          root.errors++;
          continue;
        }
        if (generation !== this.generation) return false;
        if (content && !this.putMany([{ item, root: owner, seen, content }])) return false;
        if (Date.now() - tick > 500) {
          this.emit(this.status());
          tick = Date.now();
        }
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    return false;
  }

  async settled(): Promise<void> {
    await this.active;
  }
  private async crawl(
    roots: IndexRoot[],
    generation: number,
    owner?: string,
    visibility?: HiddenPaths,
  ) {
    const pending: { root: IndexRoot; seen: number }[] = [];
    for (const root of roots) {
      if (generation !== this.generation) return;
      const seen = await this.crawlNames(root, generation, owner, visibility);
      if (seen !== undefined) pending.push({ root, seen });
    }
    for (const { root, seen } of pending) {
      if (generation !== this.generation) return;
      const complete = await this.fillText(owner ?? root.path, root, seen, generation);
      if (generation !== this.generation) return;
      if (complete) root.status = 'ready';
      this.emit(this.status());
    }
  }

  private async crawlNames(
    root: IndexRoot,
    generation: number,
    ownerRoot = root.path,
    visibility = new HiddenPaths(),
  ): Promise<number | undefined> {
    const buffer: {
      item: FileEntry;
      root: string;
      seen: number;
      content?: string | DocumentData;
    }[] = [];
    const stop = () => {
      if (generation === this.generation) this.emit(this.status());
      return undefined;
    };
    if (this.atLimit(ownerRoot)) return stop();
    const flush = () => {
      if (!buffer.length) return true;
      const written = this.putMany(buffer);
      if (written) root.count += buffer.length;
      buffer.length = 0;
      return written;
    };
    const seen = this.stamp();
    const queue = [absolute(root.path)];
    const unreadable = new Set<string>();
    let cursor = 0;
    let tick = 0;
    while (cursor < queue.length && generation === this.generation) {
      const folder = queue[cursor++];
      if (folder === undefined || this.excluded(folder)) continue;
      try {
        const directory = await opendir(folder);
        for await (const child of directory) {
          if (generation !== this.generation) return;
          const file = path.join(folder, child.name);
          if (this.excluded(file)) continue;
          try {
            const item: IndexedEntry = await entry(file);
            item.hiddenRoot = await visibility.hiddenRoot(file, ownerRoot);
            item.hidden ||= item.hiddenRoot !== undefined;
            if (await visibility.notDownloaded(file)) item.notDownloaded = true;
            item.ignoredRoot = await visibility.ignores.ignoredRoot(file, child.isDirectory());
            let content: string | DocumentData | undefined = '';
            if (
              !item.directory &&
              item.kind === 'file' &&
              item.size <= 16000000 &&
              this.config?.contentRoots.some((root) => containsPath(root, file))
            )
              // A document whose text is stored for this version keeps it: every crawl (each
              // launch, each configuration) extracted every document under the content roots again.
              content =
                !this.rebuilding && !this.namesOnly(item) && this.extracted(item)
                  ? undefined
                  : this.config.indexLimitMB || item.notDownloaded || this.namesOnly(item)
                    ? ''
                    : ((await this.extract?.(file).catch(() => '')) ?? '');
            item.hidden ||= path
              .relative(ownerRoot, file)
              .split('/')
              .some((part) => part.startsWith('.'));
            if (generation !== this.generation) return;
            buffer.push({ item, root: ownerRoot, seen, content });
            if (buffer.length >= 100 && !flush()) return stop();
            if (child.isDirectory()) queue.push(file);
          } catch {
            unreadable.add(file);
            root.errors++;
          }
          if (Date.now() - tick > 500) {
            tick = Date.now();
            this.emit(this.status());
          }
        }
      } catch {
        unreadable.add(folder);
        root.errors++;
        if (folder === root.path) {
          flush();
          root.status = 'offline';
          this.emit(this.status());
          return;
        }
      }
      if (cursor > 2000) {
        queue.splice(0, cursor);
        cursor = 0;
      }
    }
    if (generation !== this.generation) return;
    if (!flush()) return stop();
    const prefix = root.path.replace(/\/$/, '') + '/';
    const unseen = this.db.prepare(
      'SELECT rowid,path FROM files WHERE root=? AND seen<? AND substr(path,1,?)=? AND rowid>? ORDER BY rowid LIMIT 500',
    );
    // An unreadable directory protects its old descendants. Readable siblings can still expire.
    const protectedPath = (file: string) => {
      if (!unreadable.size) return false;
      for (let at = file; at !== path.dirname(at); at = path.dirname(at))
        if (unreadable.has(at)) return true;
      return false;
    };
    let after = 0;
    while (generation === this.generation) {
      const stale = unseen.all(ownerRoot, seen, sqlLength(prefix), prefix, after) as {
        rowid: number;
        path: string;
      }[];
      if (!stale.length) break;
      after = stale[stale.length - 1]!.rowid;
      this.db.exec('BEGIN');
      try {
        for (const file of stale) {
          if (protectedPath(file.path)) continue;
          this.db
            .prepare('DELETE FROM names WHERE rowid=(SELECT rowid FROM files WHERE path=?)')
            .run(file.path);
          this.db.prepare('DELETE FROM files WHERE path=?').run(file.path);
          // its extracted text too, as `remove` does: it stayed until the next configuration
          this.db.prepare('DELETE FROM source_documents WHERE path=?').run(file.path);
        }
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    if (generation !== this.generation) return;
    this.count = undefined;
    return seen;
  }
  /** An update at capacity must never leave an old document matching its old contents. */
  private invalidateChanged(item: FileEntry) {
    const previous = this.db.prepare('SELECT path,data FROM files WHERE path=?').get(item.path) as
      { path: string; data: string } | undefined;
    if (!previous) return;
    const old = indexedEntry(previous);
    if (
      old.identity !== item.identity ||
      old.modified !== item.modified ||
      old.size !== item.size ||
      old.kind !== item.kind ||
      old.hidden !== item.hidden
    )
      this.remove(item.path);
  }
  update(file: string, removed = false, visibility?: HiddenPaths): Promise<void> {
    const flags = visibility ?? new HiddenPaths(undefined, 'item');
    const task = this.updates
      .catch(() => {})
      .then(async () => {
        await this.active;
        if (removed) {
          this.remove(file);
          this.emit(this.status());
          return;
        }
        const root = this.config?.roots.find((root) => containsPath(root, file));
        if (!root || this.excluded(file) || this.config?.paused) return;
        try {
          const generation = this.generation;
          const item: IndexedEntry = await entry(file);
          item.hiddenRoot = await flags.hiddenRoot(file, root);
          item.hidden ||= item.hiddenRoot !== undefined;
          item.hidden ||= path
            .relative(root, file)
            .split('/')
            .some((part) => part.startsWith('.'));
          if (this.atLimit(root)) {
            this.invalidateChanged(item);
            this.emit(this.status());
            return;
          }
          if (await flags.notDownloaded(file)) item.notDownloaded = true;
          item.ignoredRoot = await flags.ignores.ignoredRoot(file, item.kind === 'directory');
          let content: string | DocumentData | undefined = '';
          if (
            !item.directory &&
            item.kind === 'file' &&
            item.size <= 16000000 &&
            !this.namesOnly(item) &&
            this.config?.contentRoots.some((root) => containsPath(root, file))
          )
            // one whose contents went back to iCloud keeps the text read before
            content = item.notDownloaded
              ? this.extracted(item)
                ? undefined
                : ''
              : ((await this.extract?.(file).catch(() => '')) ?? '');
          if (generation !== this.generation) return;
          if (!this.putMany([{ item, root, seen: this.stamp(), content }])) {
            this.invalidateChanged(item);
            this.emit(this.status());
            return;
          }
          if (item.directory && item.kind !== 'symlink')
            await this.crawl(
              [{ path: file, status: 'indexing', count: 0, errors: 0 }],
              this.generation,
              root,
              visibility ?? new HiddenPaths(),
            );
        } catch {
          this.remove(file);
        }
        // changed, added or gone, its rules say which files beside and below it a search finds
        if (path.basename(file) === '.gitignore' && containsPath(root, path.dirname(file)))
          await this.crawl(
            [{ path: path.dirname(file), status: 'indexing', count: 0, errors: 0 }],
            this.generation,
            root,
            visibility ?? new HiddenPaths(),
          );
        this.scanSoon(file);
        this.emit(this.status());
      });
    this.updates = task;
    return task;
  }
  async close(): Promise<void> {
    this.generation++;
    clearTimeout(this.scanTimer);
    this.scanAbort?.abort();
    await this.active;
    await this.updates;
    await this.scanning;
    this.scanner?.close();
    this.db.close();
  }
}
