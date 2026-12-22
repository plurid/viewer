import { tr, trMessage } from '@/domain/language/text';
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
        setProblem(tr('This folder is already included.'));
      else change({ ...folders, extra: [...folders.extra, path] });
    } catch {
      setProblem(tr('Could not open this folder.'));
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
        title={tr('Also check visible subfolders of each selected folder')}
        onClick={() => change({ ...folders, recursive: !folders.recursive })}
      >
        {tr('Subfolders')}
      </button>
      {context.services.chooseFolder && (
        <button
          disabled={choosing || folders.extra.length >= maximumExtra}
          onClick={() => void add()}
        >
          {tr('Add Folder…')}
        </button>
      )}
      {base !== researchBase(context) && (
        <button
          className="research-folder"
          title={tr('Return to {researchBase}', { researchBase: researchBase(context) })}
          aria-label={tr('Replace {base} with {researchBase}', {
            base,
            researchBase: researchBase(context),
          })}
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
          title={tr('Exclude {path} from this check', { path })}
          aria-label={tr('Exclude {path}', { path })}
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
          {trMessage(problem)}
        </span>
      )}
    </>
  );
}
