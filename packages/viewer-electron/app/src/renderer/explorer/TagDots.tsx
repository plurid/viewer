import { shownTagLimit, tagsLabel } from '../../domain/files/information';
import type { FileTag } from '../../domain/files/information';

/**
 * An item's Finder tags as dots, three at most: the label names them all. A tag without a color
 * is a ring, so a tagged item always shows that it is.
 */
export function TagDots({ tags }: { tags?: readonly FileTag[] }) {
  if (!tags?.length) return null;
  const label = tagsLabel(tags);
  return (
    <span className="file-tags" role="img" aria-label={label} title={label}>
      {tags.slice(0, shownTagLimit).map((tag) => (
        <span key={tag.name} className={'tag-dot tag-color-' + tag.color} />
      ))}
    </span>
  );
}
