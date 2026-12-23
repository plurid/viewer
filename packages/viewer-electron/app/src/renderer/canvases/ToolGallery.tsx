import type { GalleryToolID } from '@/domain/canvases/gallery';
import { galleryTools } from '@/domain/canvases/gallery';
import { tr } from '@/domain/language/text';

/** The tools that ship with Viewer. Adding one makes a copy of the person's own. */
export function ToolGallery({
  query,
  busy,
  onAdd,
}: {
  query: string;
  busy: boolean;
  onAdd(tool: GalleryToolID): void;
}) {
  const needle = query.trim().toLocaleLowerCase();
  const tools = galleryTools().filter(({ title, detail }) =>
    `${title} ${detail}`.toLocaleLowerCase().includes(needle),
  );
  return (
    <div className="tool-gallery">
      <p className="tool-library-hint">
        {tr(
          'A tool runs without a model or a network, and reads only the files you drop on it. Your copy is yours to change.',
        )}
      </p>
      <ul>
        {tools.map(({ id, title, detail, author }) => (
          <li key={id}>
            <div>
              <h2>{title}</h2>
              <p>{detail}</p>
              <small>
                {author ? tr('By {author} · Reviewed', { author }) : tr('Made by Viewer')}
              </small>
            </div>
            <button
              disabled={busy}
              aria-label={tr('Add {tool}', { tool: title })}
              onClick={() => onAdd(id)}
            >
              {tr('Add')}
            </button>
          </li>
        ))}
      </ul>
      {!tools.length && (
        <p className="tool-library-hint">{tr('No tools match “{query}”.', { query })}</p>
      )}
    </div>
  );
}
