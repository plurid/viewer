import { trMessage } from '@/domain/language/text';
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { Icon } from '@/renderer/ui/Icon';
import { dropHintPoint, followDropHint, shownDropHint, subscribeDropHint } from './drop-hint';
import './drop-hint.css';

/** Below the dragged card and clear of the pointer. */
const below = { x: 28, y: 30 };
const margin = 12;
const marks = { copy: 'plus', move: 'right', none: 'close' } as const;

/**
 * What a drop would do, beside the pointer while it is over a folder that takes it. The window
 * holds one, over its planes: it follows the pointer, and stays inside the window.
 */
export function DropHint() {
  const hint = useSyncExternalStore(subscribeDropHint, shownDropHint);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = root.current;
    if (!hint || !element) return;
    const place = (x: number, y: number) => {
      const left = Math.min(x + below.x, window.innerWidth - element.offsetWidth - margin);
      const under = y + below.y;
      const fits = under + element.offsetHeight + margin <= window.innerHeight;
      const top = fits ? under : y - below.y - element.offsetHeight;
      element.style.transform = `translate(${Math.max(margin, left)}px, ${Math.max(margin, top)}px)`;
    };
    const { x, y } = dropHintPoint();
    place(x, y);
    return followDropHint(place);
  }, [hint]);
  if (!hint) return null;
  return (
    <div className="drop-hint" ref={root} role="status" data-effect={hint.effect}>
      <span className="drop-hint-mark">
        <Icon name={marks[hint.effect]} size={12} />
      </span>
      <span className="drop-hint-text">
        <strong>{hint.title}</strong>
        {hint.detail && <span>{trMessage(hint.detail)}</span>}
      </span>
    </div>
  );
}
