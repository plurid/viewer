import { useState } from 'react';
import {
  maximumExtra,
  researchBase,
  type ResearchContext,
  type ResearchFolders,
} from './research-files';

export function FolderControls({
  context,
  folders,
  change,
}: {
  context: ResearchContext;
  folders: ResearchFolders;
  change: (next: ResearchFolders) => void;
}) {
  const [problem, setProblem] = useState('');
  const [choosing, setChoosing] = useState(false);
  const base = folders.root ?? researchBase(context);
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
      {base !== researchBase(context) && (
        <button
          className="research-folder"
          title={'Return to ' + researchBase(context)}
          aria-label={'Replace ' + base + ' with ' + researchBase(context)}
          onClick={() =>
            change({
              ...folders,
              root: undefined,
              extra: folders.extra.filter((path) => path !== researchBase(context)),
            })
          }
        >
          {base.split('/').pop() || '/'} ×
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
