import { tr } from '@/domain/language/text';
import { SourceCondition } from '@/domain/comparison/sources';
import type { ComparisonResult } from '@/domain/comparison/folders';
import { baseName } from '@/domain/workspaces/planes';
import { clock } from './clock';
import type { FolderComparison } from './useFolderComparison';

/** What a person must know before they rely on the results, or nothing while they are current. */
function staleText(
  result: ComparisonResult,
  { sources, watching }: Pick<FolderComparison, 'sources' | 'watching'>,
): string | undefined {
  const left = sources?.sides.left ?? SourceCondition.Current;
  const right = sources?.sides.right ?? SourceCondition.Current;
  if (left === SourceCondition.Missing || right === SourceCondition.Missing) {
    const name = baseName(left === SourceCondition.Missing ? result.left : result.right);
    return tr(
      '{name} was moved, renamed or deleted, or its disk isn’t connected. The results are from before.',
      { name },
    );
  }
  if (left === SourceCondition.Unfollowed || right === SourceCondition.Unfollowed) {
    const name = baseName(left === SourceCondition.Unfollowed ? result.left : result.right);
    return tr(
      'Viewer no longer follows changes in {name}: its access was turned off or its disk was ejected. The results are from {time}.',
      { name, time: clock(result.created) },
    );
  }
  if (left === SourceCondition.Changed || right === SourceCondition.Changed)
    return tr(
      'Files here changed after this comparison, so its results can be out of date. Refresh compares again and keeps your ticks.',
    );
  if (!watching)
    return tr(
      'These results are from {time}, and Viewer doesn’t know what changed since. Refresh compares again and keeps your ticks.',
      { time: clock(result.created) },
    );
  return undefined;
}

/** One line over the results once the files are not known to be what was compared. */
export function StaleResults({
  comparison,
  result,
}: {
  comparison: FolderComparison;
  result: ComparisonResult;
}) {
  const text = comparison.running ? undefined : staleText(result, comparison);
  if (!text) return null;
  return (
    <p className="inline-warning editing-bar" role="status">
      {text}
      <button onClick={() => void comparison.refresh()}>{tr('Refresh')}</button>
    </p>
  );
}
