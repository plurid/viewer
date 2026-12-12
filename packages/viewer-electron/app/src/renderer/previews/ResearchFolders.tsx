import { useState } from 'react';
import { maximumExtra, type ResearchFolders } from './research-files';
import type { PreviewContext } from './contracts';

export function FolderControls({
  context,
  folders,
  change,
}: {
  context: PreviewContext;
  folders: ResearchFolders;
  change: (next: ResearchFolders) => void;
}) {
  const [problem, setProblem] = useState('');
  const [choosing, setChoosing] = useState(false);
  const base = context.resource.entry.parent;
  async function add() {
    setProblem('');
    setChoosing(true);
    try {
      const path = await context.services.chooseFolder?.(base);
      if (!path || context.signal.aborted) return;
      if (path === base || folders.extra.includes(path))
        setProblem('This folder is already included.');
      else change({ ...folders, extra: [...folders.extra, path] });
    } catch {
      setProblem('Could not open this folder.');
    } finally {
      setChoosing(false);
    }
  }
  return (
    <>
      <button
        className="button-secondary"
        aria-pressed={folders.recursive}
        disabled={choosing}
        title="Also check visible subfolders of each selected folder"
        onClick={() => change({ ...folders, recursive: !folders.recursive })}
      >
        Subfolders
      </button>
      {context.services.chooseFolder && (
        <button
          disabled={choosing || folders.extra.length >= maximumExtra}
          onClick={() => void add()}
        >
          Add Folder…
        </button>
      )}
      {folders.extra.map((path) => (
        <button
          key={path}
          className="research-folder"
          disabled={choosing}
          title={'Exclude ' + path + ' from this check'}
          aria-label={'Exclude ' + path}
          onClick={() => {
            setProblem('');
            change({ ...folders, extra: folders.extra.filter((value) => value !== path) });
          }}
        >
          {path.split('/').pop() || '/'} ×
        </button>
      ))}
      {problem && (
        <span role="alert" className="reference-warning">
          {problem}
        </span>
      )}
    </>
  );
}
