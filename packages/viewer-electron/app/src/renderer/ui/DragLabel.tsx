import type { DragEvent } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { FileEntry } from '../../domain/contracts';
import { fileFamily } from '../../domain/files/entries';
import { FileName } from './FileName';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import './drag-label.css';

/**
 * Shows a dragged item under the pointer as its icon and name. Without it Chromium takes a picture
 * of the whole row or tile as the space draws it, so a plane seen from afar gives a name too small
 * to read. The label grows with a plane seen from near, so it is never smaller than the name it
 * was taken from, and does not shrink with one seen from afar. For `dragstart`, the only event that
 * may set a drag's picture.
 */
export function showDragLabel(event: DragEvent<HTMLElement>, entry: FileEntry): void {
  const item = event.currentTarget;
  const zoom = item.getBoundingClientRect().height / item.offsetHeight || 1;
  const holder = document.createElement('div');
  holder.className = 'drag-label';
  holder.setAttribute('aria-hidden', 'true');
  holder.style.setProperty('--drag-label-zoom', String(Math.min(Math.max(zoom, 1), 1.5)));
  document.body.append(holder);
  const root = createRoot(holder);
  const family = fileFamily(entry);
  flushSync(() =>
    root.render(
      <span className="drag-label-card">
        <span className={`file-icon family-${family}`}>
          <Icon name={family as IconName} size={20} />
        </span>
        <FileName name={entry.name} />
      </span>,
    ),
  );
  // the holder's left padding keeps the card clear of the pointer and of the + macOS puts beside it
  event.dataTransfer.setDragImage(holder, 0, holder.offsetHeight / 2);
  // Chromium takes the picture when dragstart returns
  setTimeout(() => {
    root.unmount();
    holder.remove();
  });
}
