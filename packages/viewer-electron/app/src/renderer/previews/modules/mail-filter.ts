import { tr } from '@/domain/language/text';
import { useMemo, useState } from 'react';
import type { Mailbox } from '@/domain/previews/mail/mailbox';

/** Message reads and attachment saves always use the source position, including after filtering. */
export function useMailFilter({ messages }: Mailbox, selected: number) {
  const [query, setQuery] = useState('');
  const [folder, setFolder] = useState('');
  const folders = useMemo(() => {
    const paths = new Set(
      messages.map((row) => row.folder).filter((path): path is string => !!path),
    );
    const choices = [...paths]
      .sort((a, b) => a.localeCompare(b))
      .map((path) => ({
        value: path,
        label: path.split(' / ').at(-1) || path,
        detail: path.includes(' / ') ? path : undefined,
      }));
    return [{ value: '', label: tr('All folders') }, ...choices];
  }, [messages]);
  const positions = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return messages.flatMap((row, id) => {
      if (folder && row.folder !== folder) return [];
      if (words.length) {
        const text = [row.from, row.subject, row.folder, row.date].join(' ').toLowerCase();
        if (!words.every((word) => text.includes(word))) return [];
      }
      return [id];
    });
  }, [messages, query, folder]);
  const index = Math.max(0, positions.indexOf(Math.min(selected, messages.length - 1)));
  function clear() {
    setQuery('');
    setFolder('');
  }
  return { query, setQuery, folder, setFolder, folders, positions, index, clear };
}
