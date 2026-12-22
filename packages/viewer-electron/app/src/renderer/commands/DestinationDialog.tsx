import { tr, trMessage } from '@/domain/language/text';
import { trashLocation } from '@/domain/files/trash';
import { operateFrom } from './file-operation';
import { useState } from 'react';
import type { CommandContext } from './registry';
import { Dialog } from '@/renderer/ui/primitives';
import { useViewer } from '@/renderer/state/store';
import { Icon } from '@/renderer/ui/Icon';
import { DestinationField } from '@/renderer/ui/DestinationField';
import { useHomeText } from '@/renderer/ui/PathLabel';
import { errorText } from '@/renderer/ui/error-text';
import { plural } from '@/domain/plural';

/** Selection is captured before choosing a destination; confirmation runs the operation. */
export function DestinationDialog({
  kind,
  context,
  onClose,
}: {
  kind: 'copy' | 'move';
  context: CommandContext;
  onClose(): void;
}) {
  const [path, setPath] = useState(context.directory || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const favorites = useViewer((state) => state.saved.favorites);
  const locations = useViewer((state) => state.bootstrap.locations);
  const name = kind === 'copy' ? tr('Copy') : tr('Move');
  const shownError = useHomeText(error);
  return (
    <Dialog title={tr('{name} to Folder', { name })} onClose={onClose}>
      <form
        className="dialog-form"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError('');
          try {
            const destination = await window.viewer.stat(path);
            if (!destination.directory) throw new Error(tr('Choose a folder.'));
            await operateFrom(context, {
              kind,
              destination: destination.path,
            });
            onClose();
          } catch (error) {
            setError(errorText(error));
            setBusy(false);
          }
        }}
      >
        <p className="muted">
          {context.selection.length === 1
            ? (context.selection[0]?.name ?? '')
            : plural(context.selection.length, 'selected item')}
        </p>
        <DestinationField
          label={tr('Destination')}
          path={path}
          onChange={setPath}
          disabled={busy}
        />
        <div className="destination-options">
          {[...favorites, ...locations.map((item) => ({ ...item, name: tr(item.name) }))]
            .filter(
              (item, index, all) =>
                item.path !== trashLocation &&
                all.findIndex((other) => other.path === item.path) === index,
            )
            .slice(0, 12)
            .map((item) => (
              <button
                type="button"
                key={item.path}
                title={item.path}
                onClick={() => setPath(item.path)}
              >
                <Icon name="folder" size={15} />
                {item.name}
              </button>
            ))}
        </div>
        {error && (
          <p className="error" role="alert">
            {trMessage(shownError)}
          </p>
        )}
        <footer>
          <button type="button" onClick={onClose}>
            {tr('Cancel')}
          </button>
          <button className="primary" data-autofocus disabled={busy || !path.trim()}>
            {name}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
