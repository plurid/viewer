import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef } from 'react';
import { Empty, Loading } from '@/renderer/ui/primitives';
import { useWorkspace } from '@/renderer/workspace/context';
import { report, updatePane } from '@/renderer/state/store';
import { useGitReview } from './useGitReview';
import type { ReviewMode } from '@/domain/comparison/review';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { useVirtualizer } from '@tanstack/react-virtual';
import { plural } from '@/domain/plural';
import { FileName } from '@/renderer/ui/FileName';
import { baseName, parentPath } from '@/domain/workspaces/planes';

export default function GitChanges({
  path,
  paneID,
  manual,
}: {
  path: string;
  paneID: string;
  manual?: boolean;
}) {
  if (manual)
    return (
      <Empty
        title={tr('Ready for Git review')}
        detail={tr(
          'Load this task’s changes when you are ready. Git may run this repository’s configured filters.',
        )}
      >
        <button type="button" onClick={() => updatePane(paneID, { activation: undefined })}>
          {tr('Load Git changes')}
        </button>
      </Empty>
    );
  return <ActiveGitChanges path={path} paneID={paneID} />;
}
function ActiveGitChanges({ path, paneID }: { path: string; paneID: string }) {
  const review = useGitReview(path, paneID);
  const workspace = useWorkspace();
  const scroll = useRef<HTMLDivElement>(null);
  const changes = review.snapshot?.files ?? [];
  const selection = changes.findIndex((file) => file.id === review.selected?.id);
  const move = (delta: number) => {
    const next = changes[selection + delta];
    if (next) review.change({ selectedPath: next.path });
  };
  const { file, position } = review;
  useEffect(() => {
    if (scroll.current && file) scroll.current.scrollTop = position(file.path);
  }, [file, position]);
  const files = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: changes.length,
    getScrollElement: () => files.current,
    estimateSize: () => 40,
    overscan: 8,
  });
  useEffect(() => {
    if (selection >= 0 && files.current?.clientHeight)
      virtual.scrollToIndex(selection, { align: 'auto' });
  }, [selection, virtual]);
  const stage = review.view.mode === 'staged' ? tr('Unstage') : tr('Stage');
  return (
    <section
      className="git-review"
      aria-label={tr('Git review')}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.altKey && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          move(event.key === 'ArrowDown' ? 1 : -1);
        }
      }}
    >
      <div className="diff-toolbar">
        <label>
          {tr('Changes')}{' '}
          <ChoiceButton
            label={tr('Review changes')}
            value={review.view.mode}
            disabled={review.busy}
            onChoose={(mode) => review.change({ mode: mode as ReviewMode })}
            choices={[
              { value: 'unstaged', label: tr('Unstaged') },
              { value: 'staged', label: tr('Staged') },
              { value: 'branch', label: tr('Against base') },
            ]}
          />
        </label>
        {review.view.mode === 'branch' && (
          <label>
            {tr('Base')}{' '}
            <ChoiceButton
              label={tr('Review base')}
              value={review.selectedBase?.id ?? (review.view.baseCommit ? 'saved' : '')}
              onChoose={(id) => {
                const base = review.branches.find((branch) => branch.id === id);
                if (base) review.change({ baseCommit: base.commit, baseName: base.name });
              }}
              choices={[
                ...(!review.selectedBase && review.view.baseCommit
                  ? [
                      {
                        value: 'saved',
                        label: tr('{baseName} · saved {baseCommit}', {
                          baseName: review.view.baseName,
                          baseCommit: review.view.baseCommit.slice(0, 8),
                        }),
                      },
                    ]
                  : []),
                ...review.branches.map((branch) => ({ value: branch.id, label: branch.name })),
              ]}
            />
          </label>
        )}
        <span className="git-review-branch">{review.snapshot?.branch}</span>
        <button disabled={review.busy} onClick={review.refresh}>
          {tr('Refresh')}
        </button>
      </div>
      {review.error && (
        <div className="git-review-error" role="alert">
          {trMessage(review.error)}
        </div>
      )}
      <div className="git-review-body">
        <div className="git-review-files" role="list" aria-label={tr('Changed files')} ref={files}>
          <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
            {virtual.getVirtualItems().map((item) => {
              const change = changes[item.index]!;
              return (
                <div
                  role="listitem"
                  key={change.id}
                  style={{
                    position: 'absolute',
                    top: item.start,
                    height: item.size,
                    width: '100%',
                  }}
                >
                  <button
                    className="git-review-file"
                    aria-pressed={change.id === review.selected?.id}
                    disabled={review.busy}
                    // the name leads and keeps its extension; its folder follows and gives way
                    title={change.path}
                    onClick={() => review.change({ selectedPath: change.path })}
                  >
                    <span className="git-badge">{change.status}</span>
                    <FileName className="git-review-name" name={baseName(change.path)} />
                    {change.path.includes('/') && (
                      <span className="git-review-folder">{parentPath(change.path)}</span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
        <div className="git-review-content">
          <div className="diff-toolbar">
            <button
              aria-label={tr('Previous changed file')}
              disabled={selection <= 0 || review.busy}
              onClick={() => move(-1)}
            >
              {tr('Previous')}
            </button>
            <button
              aria-label={tr('Next changed file')}
              disabled={selection < 0 || selection >= changes.length - 1 || review.busy}
              onClick={() => move(1)}
            >
              {tr('Next')}
            </button>
            {review.selected ? (
              <FileName className="git-review-path" name={review.selected.path} />
            ) : (
              <span className="git-review-path">{tr('Changed files')}</span>
            )}
            {review.selected && (
              <button
                onClick={() =>
                  void workspace
                    .openGitDiff(review.snapshot!.root + '/' + review.selected!.path, paneID)
                    .catch(report)
                }
              >
                {tr('Open Diff')}
              </button>
            )}
            {review.file && !review.file.problem && review.view.mode !== 'branch' && (
              <button
                disabled={review.busy}
                onClick={() => void review.apply(review.file!.hunks.map((hunk) => hunk.id))}
              >
                {tr('{stage} All Hunks', { stage })}
              </button>
            )}
          </div>
          <div
            className="git-review-patch"
            ref={scroll}
            onScroll={(event) => {
              if (review.file) review.savePosition(review.file.path, event.currentTarget.scrollTop);
            }}
          >
            {review.reading ? (
              <Loading label={tr('Reading changes…')} />
            ) : !changes.length ? (
              <Empty
                title={tr('No changes')}
                detail={
                  review.view.mode === 'branch'
                    ? tr('No changes against this base.')
                    : tr(
                        review.view.mode === 'staged'
                          ? 'Nothing is staged.'
                          : 'Nothing is unstaged.',
                      )
                }
              />
            ) : review.error && !review.file ? (
              <Empty
                title={tr('Can’t show this file’s changes')}
                detail={tr('Refresh to load the current changes.')}
              />
            ) : !review.file ? (
              <Loading label={tr('Reading patch…')} />
            ) : review.file.problem ? (
              <Empty title={tr('Can’t review this file by hunk')} detail={review.file.problem} />
            ) : (
              review.file.hunks.map((hunk, index) => (
                <section
                  className="git-review-hunk"
                  key={hunk.id}
                  aria-label={tr('Hunk {value}', { value: index + 1 })}
                >
                  <header>
                    <code>{hunk.heading}</code>
                    {review.view.mode !== 'branch' && (
                      <button disabled={review.busy} onClick={() => void review.apply([hunk.id])}>
                        {tr('{stage} Hunk', { stage })} {index + 1}
                      </button>
                    )}
                  </header>
                  <pre>
                    {hunk.lines.map((line, index) => (
                      <span
                        key={index}
                        className={
                          line.startsWith('+')
                            ? 'git-line-added'
                            : line.startsWith('-')
                              ? 'git-line-removed'
                              : ''
                        }
                      >
                        {line || ' '}
                      </span>
                    ))}
                  </pre>
                </section>
              ))
            )}
          </div>
        </div>
      </div>
      <footer className="git-review-footer">
        {plural(changes.length, 'changed file')}
        {changes.length > 1 && tr(' · ⌥↑ / ⌥↓ moves between files')}
        {review.view.mode === 'branch' && tr(' · Includes working changes')}
      </footer>
    </section>
  );
}
