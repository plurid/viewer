import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { previewProblem } from '@/renderer/previews/preview-problem';
import { useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import type { PreviewContext } from '@/renderer/previews/contracts';
import type { EPUBReference, EPUBChapter } from '@/domain/previews/documents/epub';
import type { BookMatch } from '@/renderer/previews/epub-content';
import { readBookChapter, bookNodes, searchBook } from '@/renderer/previews/epub-content';
import { usePreviewState } from '@/renderer/previews/state';
import { usePreviewScroll } from '@/renderer/previews/scroll';
import { PreviewToolbar, usePreviewCommands } from '@/renderer/previews/controls';
import { IconButton, Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { plural } from '@/domain/plural';
import { useOfficeDocument } from '@/renderer/previews/useOfficeDocument';
import { EPUBBookmarks } from '@/renderer/previews/EPUBBookmarks';
import { mobiFormats } from '@/domain/previews/documents/reading-book';
import { readEPUBBookmarks } from '@/domain/previews/documents/epub-bookmarks';
import type { CSSProperties } from 'react';
export { chapterNodes } from '@/renderer/previews/epub-content';
const emptyChapters: EPUBChapter[] = [];
/** The only pictures a book may carry inline: base64 PNG, JPEG, GIF or WebP, as the desktop
 * reader checked them. */
const pictureURL = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** The reflowable book reader. */
export default function EPUBPreview(context: PreviewContext) {
  const extension = context.resource.entry.extension.toLowerCase();
  const kind =
    extension === 'fb2'
      ? 'FictionBook'
      : mobiFormats.includes(extension)
        ? tr('Kindle or Mobipocket book')
        : 'EPUB';
  const { document, error, retry } = useOfficeDocument(context);
  const [chapter, setChapter] = usePreviewState(context, 'epub.chapter', 0);
  useEffect(() => {
    if (context.evidence?.anchor.kind === 'epub') setChapter(context.evidence.anchor.chapter);
  }, [context.evidence, setChapter]);
  const [size, setSize] = usePreviewState(context, 'epub.size', context.reading?.fontSize ?? 16);
  const [contents, setContents] = usePreviewState(context, 'epub.contents', true);
  const [savedBookmarks, setBookmarks] = usePreviewState<unknown>(context, 'epub.bookmarks', []);
  const bookmarks = useMemo(() => readEPUBBookmarks(savedBookmarks), [savedBookmarks]);
  const [marking, setMarking] = useState(false);
  const chapters = document?.chapters || emptyChapters;
  const position = Math.min(chapter, Math.max(0, chapters.length - 1));
  const html = chapters[position]?.html || '';
  const content = useMemo(() => readBookChapter(html), [html]);
  const chapterRef = useRef<HTMLElement>(null);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; matches: BookMatch[]; limited: boolean }>();
  const [searchError, setSearchError] = useState('');
  const [match, setMatch] = useState<BookMatch>();
  const [jump, setJump] = useState<{
    chapter: number;
    fragment?: string;
    match?: BookMatch;
    top?: number;
    left?: number;
  }>();
  const [back, setBack] = useState<{ chapter: number; top: number; left: number }[]>([]);
  const [navigationError, setNavigationError] = useState('');
  const searchField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (finding) searchField.current?.focus();
  }, [finding]);
  useEffect(() => {
    setSearchError('');
    if (!query.trim()) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void searchBook(chapters, query, abort.signal).then(
        (result) => {
          if (!abort.signal.aborted) setFound({ query, ...result });
        },
        (error: unknown) => {
          if (!abort.signal.aborted)
            setSearchError(
              previewProblem(error, tr("Viewer couldn't search the text in this book.")),
            );
        },
      );
    }, 180);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [chapters, query]);
  const saveReturn = () =>
    setBack((previous) =>
      [
        ...previous,
        {
          chapter: position,
          top: chapterRef.current?.scrollTop ?? 0,
          left: chapterRef.current?.scrollLeft ?? 0,
        },
      ].slice(-32),
    );
  const navigate = (target: EPUBReference) => {
    const next = chapters.findIndex((chapter) => chapter.path === target.path);
    if (next < 0) return;
    saveReturn();
    setNavigationError('');
    setMatch(undefined);
    setChapter(next);
    setJump({ chapter: next, fragment: target.fragment });
  };
  const images = useMemo(
    () => new Set(document?.epub?.images.filter((image) => !image.data).map((image) => image.path)),
    [document?.epub],
  );
  const pictures = useMemo(
    () =>
      new Map(
        document?.epub?.images.flatMap((image) =>
          image.data && pictureURL.test(image.data) ? [[image.path, image.data] as const] : [],
        ),
      ),
    [document?.epub],
  );
  const nodes = bookNodes(content, {
    chapter: chapters[position],
    chapters,
    images,
    pictures,
    context,
    navigate,
    match: match?.chapter === position ? match : undefined,
  });
  usePreviewScroll(context.state, chapterRef, 'epub', {
    ready: !!document,
    section: String(position),
    restore: !context.evidence,
  });
  useLayoutEffect(() => {
    const element = chapterRef.current;
    if (!jump || jump.chapter !== position || !element || !document) return;
    if (jump.top !== undefined) {
      element.scrollTop = jump.top;
      element.scrollLeft = jump.left ?? 0;
    } else {
      const destination = jump.match
        ? element.querySelector<HTMLElement>('[data-epub-match]')
        : jump.fragment
          ? Array.from(element.querySelectorAll<HTMLElement>('[data-epub-anchor]')).find(
              (node) => node.dataset.epubAnchor === jump.fragment,
            )
          : undefined;
      if (destination) {
        destination.scrollIntoView({ block: 'center' });
        destination.focus({ preventScroll: true });
      } else if (jump.fragment)
        setNavigationError(tr("This link points to a part of the book that isn't shown."));
      else element.scrollTop = 0;
    }
    setJump(undefined);
  }, [jump, position, document]);
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'epub-find',
          label: tr('Find in Book'),
          aliases: ['search', 'epub'],
          available: !!chapters.length,
          run: () => setFinding(true),
        },
        {
          id: 'epub-bookmarks',
          label: tr('Show Bookmarks'),
          aliases: ['save reading position', 'epub'],
          available: !!chapters.length,
          run: () => setMarking(true),
        },
        {
          id: 'epub-contents',
          label: contents && !marking ? tr('Hide Contents') : tr('Show Contents'),
          available: !!chapters.length,
          run: () => {
            setContents(marking ? true : !contents);
            setMarking(false);
          },
        },
        {
          id: 'epub-next',
          label: tr('Next Chapter'),
          available: position < chapters.length - 1,
          run: () => setChapter(position + 1),
        },
        {
          id: 'epub-previous',
          label: tr('Previous Chapter'),
          available: position > 0,
          run: () => setChapter(position - 1),
        },
      ],
      [chapters.length, position, setChapter, setContents, contents, marking],
    ),
  );
  if (error)
    return (
      <PreviewFailure
        context={context}
        icon="warning"
        title={tr("Can't open this {kind}", { kind })}
        detail={error}
        onRetry={context.retry ?? retry}
      />
    );
  if (!document) return <Loading label={tr('Reading {kind}…', { kind })} />;
  return (
    <div className="epub-viewer">
      <PreviewToolbar context={context}>
        <IconButton
          icon="list"
          label={tr('Show contents')}
          aria-pressed={contents && !marking}
          onClick={() => {
            setContents(marking ? true : !contents);
            setMarking(false);
          }}
        />
        <IconButton
          icon="left"
          label={tr('Previous chapter')}
          disabled={!position}
          onClick={() => setChapter(position - 1)}
        />
        {/* "9 / 24" and "10 / 24" hold one width, so Next stays under the pointer */}
        <span
          className="readout"
          style={
            { '--readout-width': `${String(chapters.length).length * 2 + 3}ch` } as CSSProperties
          }
        >
          {position + 1} / {chapters.length}
        </span>
        <IconButton
          icon="right"
          label={tr('Next chapter')}
          disabled={position >= chapters.length - 1}
          onClick={() => setChapter(position + 1)}
        />
        {back.length > 0 && (
          <button
            aria-label={tr('Back to reading position')}
            onClick={() => {
              const previous = back.at(-1)!;
              setBack((items) => items.slice(0, -1));
              setChapter(previous.chapter);
              setMatch(undefined);
              setJump(previous);
            }}
          >
            {tr('Back')}
          </button>
        )}
        <span className="toolbar-spacer" />
        <button aria-pressed={marking} onClick={() => setMarking(!marking)}>
          {tr('Bookmarks')}
        </button>
        <button aria-pressed={finding} onClick={() => setFinding(!finding)}>
          {tr('Find in Book')}
        </button>
        <button aria-label={tr('Smaller text')} onClick={() => setSize(Math.max(12, size - 1))}>
          A−
        </button>
        <button aria-label={tr('Larger text')} onClick={() => setSize(Math.min(30, size + 1))}>
          A+
        </button>
      </PreviewToolbar>
      {navigationError && (
        <p className="inline-warning" role="status">
          {trMessage(navigationError)}
        </p>
      )}
      {finding && (
        <section className="epub-search" aria-label={tr('Find in book')}>
          <div>
            <input
              ref={searchField}
              type="search"
              aria-label={tr('Find text')}
              placeholder={tr('Find')}
              maxLength={160}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation();
                  setFinding(false);
                }
              }}
            />
            <span className="muted" role="status">
              {trMessage(searchError) ||
                (query.trim()
                  ? found?.query === query
                    ? `${found.limited ? `${found.matches.length.toLocaleString(currentLanguage())}+ matches` : plural(found.matches.length, 'match', 'matches')}${document.truncated || found.limited ? ' · Searched part of the book' : ''}`
                    : tr('Searching…')
                  : tr('Find text in this book'))}
            </span>
          </div>
          {found?.query === query && (
            <ol>
              {found.matches.map((item, index) => (
                <li key={index}>
                  <button
                    onClick={() => {
                      saveReturn();
                      setChapter(item.chapter);
                      setMatch(item);
                      setJump({ chapter: item.chapter, match: item });
                    }}
                  >
                    <strong>{chapters[item.chapter]?.title}</strong> <span>{item.quote}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
      <div className="epub-body">
        {marking ? (
          <EPUBBookmarks
            bookmarks={bookmarks}
            chapters={chapters}
            current={() => ({
              chapter: position,
              path: chapters[position]?.path ?? '',
              top: Math.max(0, Math.round(chapterRef.current?.scrollTop ?? 0)),
              left: Math.max(0, Math.round(chapterRef.current?.scrollLeft ?? 0)),
            })}
            change={setBookmarks}
            open={(bookmark) => {
              const chapter = bookmark.path
                ? chapters.findIndex((item) => item.path === bookmark.path)
                : bookmark.chapter;
              if (chapter < 0 || !chapters[chapter]) return;
              saveReturn();
              setMatch(undefined);
              setNavigationError('');
              setChapter(chapter);
              setJump({ chapter, top: bookmark.top, left: bookmark.left });
            }}
          />
        ) : (
          contents && (
            <nav aria-label={tr('{kind} contents', { kind })}>
              {chapters.map((item, index) => (
                <button
                  key={index}
                  aria-current={position === index ? 'page' : undefined}
                  onClick={() => setChapter(index)}
                >
                  {item.title}
                </button>
              ))}
            </nav>
          )
        )}
        <article
          ref={chapterRef}
          key={position}
          className="epub-chapter"
          style={{ fontSize: size }}
        >
          {nodes}
          {(document.truncated || content.limited) && (
            <p className="muted">{tr("The rest of this book isn't shown.")}</p>
          )}
        </article>
      </div>
    </div>
  );
}
