import { tr } from '@/domain/language/text';
import { useState } from 'react';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { Dialog } from '@/renderer/ui/primitives';
import { useShortcutGlyphs } from '@/renderer/keys/hints';

/**
 * VIEWS: the space's saved camera positions, to fly to, rename or remove. Views 1–9
 * are the numbered ones (⌥⌘1–9); others carry the names they were saved under.
 */
export function ViewsDialog({
  workspace,
  onClose,
}: {
  workspace: WorkspaceController;
  onClose(): void;
}) {
  const [, refresh] = useState(0);
  const [renaming, setRenaming] = useState<{ name: string; text: string } | null>(null);
  const views = workspace.bookmarks();
  const changed = () => refresh((value) => value + 1);
  // the keys that save views 1 and 9, as this window's shortcuts have them
  const saveFirst = useShortcutGlyphs('bookmark.save.1');
  const saveLast = useShortcutGlyphs('bookmark.save.9');
  return (
    <Dialog title={tr('Views')} onClose={onClose} className="views-dialog">
      {views.length ? (
        <ul className="views-list">
          {views.map((view) => (
            <li key={view.name}>
              {renaming?.name === view.name ? (
                <form
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      event.stopPropagation();
                      setRenaming(null);
                    }
                  }}
                  onSubmit={(event) => {
                    event.preventDefault();
                    const to = renaming.text.trim();
                    if (to && to !== view.name) workspace.renameBookmark(view.name, to);
                    setRenaming(null);
                    changed();
                  }}
                >
                  <input
                    autoFocus
                    aria-label={tr('New name for {label}', { label: view.label })}
                    value={renaming.text}
                    maxLength={100}
                    onChange={(event) => setRenaming({ ...renaming, text: event.target.value })}
                  />
                  <button type="button" onClick={() => setRenaming(null)}>
                    {tr('Cancel')}
                  </button>
                  <button type="submit">{tr('Rename')}</button>
                </form>
              ) : (
                <>
                  <span className="views-name">{view.label}</span>
                  <button
                    aria-label={tr('Go to {label}', { label: view.label })}
                    onClick={() => {
                      onClose();
                      workspace.goBookmark(view.name);
                    }}
                  >
                    {tr('Go')}
                  </button>
                  <button
                    aria-label={tr('Rename {label}', { label: view.label })}
                    onClick={() => setRenaming({ name: view.name, text: view.label })}
                  >
                    {tr('Rename')}
                  </button>
                  <button
                    aria-label={tr('Remove {label}', { label: view.label })}
                    onClick={() => {
                      workspace.removeBookmark(view.name);
                      changed();
                    }}
                  >
                    {tr('Remove')}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="dialog-copy">
          <p>
            {saveFirst && saveLast
              ? tr(
                  'No views yet. Choose Save View…, or press {saveFirst} to {saveLast}, to keep the camera as a view.',
                  { saveFirst, saveLast },
                )
              : tr('No views yet. Choose Save View… to keep the camera as a view.')}
          </p>
        </div>
      )}
      <footer>
        <button className="primary" data-autofocus onClick={onClose}>
          {tr('Done')}
        </button>
      </footer>
    </Dialog>
  );
}
