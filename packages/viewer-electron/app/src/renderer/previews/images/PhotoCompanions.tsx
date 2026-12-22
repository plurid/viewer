import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import { sameCapturedItem } from '@/domain/files/entries';
import type { FileEntry } from '@/domain/contracts';
import { photoCompanions, localPhotograph } from '@/domain/previews/images/companions';
import type { PreviewContext } from '@/renderer/previews/contracts';
import './companions.css';

export function PhotoCompanions({ context }: { context: PreviewContext }) {
  const { active, resource, openRelated, interactive, signal } = context;
  const { list, stat } = context.services;
  const [results, set] = useState<{ id: string; files: FileEntry[] }>();
  const [problem, message] = useState('');
  const pending = useRef<AbortController | undefined>(undefined);
  const entry = resource.entry;
  const supported =
    active && interactive && !!openRelated && !!stat && !!list && localPhotograph(entry);

  useEffect(() => {
    if (!supported || !list || signal.aborted) return;
    let live = true;
    const timer = setTimeout(() => {
      if (signal.aborted) return;
      void list(entry.parent).then(
        ({ entries }) => {
          if (live && !signal.aborted)
            set({ id: resource.id, files: photoCompanions(entry, entries) });
        },
        () => {
          if (live) set(undefined);
        },
      );
    }, 140);
    return () => {
      live = false;
      clearTimeout(timer);
      pending.current?.abort();
    };
  }, [entry, resource.id, supported, list, signal]);

  async function inspect(file: FileEntry) {
    if (!stat || !openRelated || signal.aborted) return;
    message('');
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    const current = await stat(file.path).catch(() => undefined);
    if (request.signal.aborted || signal.aborted) return;
    if (
      !current ||
      current.path !== file.path ||
      !localPhotograph(current) ||
      !sameCapturedItem(current, file) ||
      current.modified !== file.modified ||
      current.size !== file.size
    ) {
      message(tr('This file changed. Reopen the preview to refresh the matches.'));
      return;
    }
    openRelated(current.path);
  }

  if (!supported || results?.id !== resource.id || !results.files.length) return null;
  return (
    <div className="photo-companions" aria-label={tr('Possible photo companions')}>
      <span className="muted">{tr('Same name')}</span>
      {results.files.map((file) => (
        <button
          key={file.path}
          title={tr('Open alongside · {name}', { name: file.name })}
          onClick={() => void inspect(file)}
        >
          {file.name}
        </button>
      ))}
      {problem && <span role="alert">{trMessage(problem)}</span>}
    </div>
  );
}
