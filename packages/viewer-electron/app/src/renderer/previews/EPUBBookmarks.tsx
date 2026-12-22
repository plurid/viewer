import { tr, trMessage } from '@/domain/language/text';
import { useState } from 'react';
import type { EPUBChapter } from '@/domain/previews/documents/epub';
import type { EPUBBookmark } from '@/domain/previews/documents/epub-bookmarks';
import { saveEPUBBookmark } from '@/domain/previews/documents/epub-bookmarks';
import { errorText } from '@/renderer/ui/error-text';

export function EPUBBookmarks({
  bookmarks,
  chapters,
  current,
  change,
  open,
}: {
  bookmarks: readonly EPUBBookmark[];
  chapters: readonly EPUBChapter[];
  current(): Omit<EPUBBookmark, 'id' | 'name'>;
  change(value: EPUBBookmark[]): void;
  open(bookmark: EPUBBookmark): void;
}) {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<EPUBBookmark>();
  const [error, setError] = useState('');
  return (
    <nav className="epub-bookmarks" aria-label={tr('Book bookmarks')}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          try {
            const point = editing ?? current();
            const title = name.trim() || chapters[point.chapter]?.title || tr('Reading position');
            change(
              saveEPUBBookmark(bookmarks, {
                ...point,
                id: editing?.id ?? crypto.randomUUID(),
                name: title.slice(0, 80),
              }),
            );
            setEditing(undefined);
            setName('');
            setError('');
          } catch (error) {
            setError(errorText(error));
          }
        }}
      >
        <label>
          {tr('Bookmark name')}
          <input
            value={name}
            maxLength={80}
            placeholder={tr('Current chapter')}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <button type="submit">{editing ? tr('Save Name') : tr('Add Bookmark')}</button>
        {editing && (
          <button
            type="button"
            onClick={() => {
              setEditing(undefined);
              setName('');
              setError('');
            }}
          >
            {tr('Cancel Rename')}
          </button>
        )}
      </form>
      {error && <p role="alert">{trMessage(error)}</p>}
      {!bookmarks.length && <p className="muted">{tr('Save a position to return to it later.')}</p>}
      <ol>
        {bookmarks.map((bookmark) => {
          const available = bookmark.path
            ? chapters.some((chapter) => chapter.path === bookmark.path)
            : !!chapters[bookmark.chapter];
          return (
            <li key={bookmark.id}>
              <button disabled={!available} onClick={() => open(bookmark)}>
                {bookmark.name}
              </button>
              {!available && (
                <small className="muted">{tr("This chapter isn't in the book now")}</small>
              )}
              <div className="epub-bookmark-actions">
                <button
                  aria-label={tr('Rename bookmark {name}', { name: bookmark.name })}
                  onClick={() => {
                    setEditing(bookmark);
                    setName(bookmark.name);
                    setError('');
                  }}
                >
                  {tr('Rename')}
                </button>
                <button
                  aria-label={tr('Remove bookmark {name}', { name: bookmark.name })}
                  onClick={() => {
                    change(bookmarks.filter((item) => item.id !== bookmark.id));
                    if (editing?.id === bookmark.id) {
                      setEditing(undefined);
                      setName('');
                    }
                    setError('');
                  }}
                >
                  {tr('Remove')}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
