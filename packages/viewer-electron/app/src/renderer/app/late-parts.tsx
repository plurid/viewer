/**
 * THE WINDOW'S LATE PARTS: what the first screen does not show loads when it is first used. The
 * command palette is an ordinary first action, so its code is fetched once the window is idle, and
 * what is typed before that still reaches it.
 */
import { tr } from '@/domain/language/text';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { ComponentProps } from 'react';
import type { CommandPalette } from '@/renderer/commands/CommandPalette';
import { checkSession, subscribeCheck } from '@/renderer/fabrication/check';
import { report } from '@/renderer/state/store';
import { lazyComponent, preloadWhenIdle } from '@/renderer/ui/lazy';
import { Dialog } from '@/renderer/ui/primitives';
import './late-parts.css';

export const Trash = lazyComponent(() =>
  import('@/renderer/ui/trash/Trash').then((module) => module.Trash),
);
export const Volumes = lazyComponent(() =>
  import('@/renderer/ui/navigation/Volumes').then((module) => module.Volumes),
);
const LaserCheckPanel = lazyComponent(() =>
  import('@/renderer/fabrication/CheckPanel').then((module) => module.CheckPanel),
);
const LatePalette = lazyComponent(() =>
  import('@/renderer/commands/CommandPalette').then((module) => module.CommandPalette),
);

/** The laser job's check, once one is open; its panel knows which workspace it belongs to. */
export function OpenCheckPanel() {
  const open = useSyncExternalStore(subscribeCheck, () => !!checkSession());
  return open ? <LaserCheckPanel /> : null;
}

/** Adds text at the end of the field, as typing there would. */
function typeInto(field: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const prototype =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  // React tells its own writes from a person's by the element's own setter
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, field.value + text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Holds the keyboard for the moments the palette's code takes on a first ⌘K: an open dialog, so no
 * key reaches the plane behind it, whose field keeps what is typed. It is not drawn; only the
 * dimmed space around the palette shows, which then stays.
 */
function ArrivingPalette({ onType, onClose }: { onType(text: string): void; onClose(): void }) {
  return (
    <Dialog
      title={tr('Commands')}
      className="command-palette palette-arriving"
      onClose={onClose}
      closeOnBackdrop
    >
      <input
        data-autofocus
        aria-label={tr('Commands')}
        onChange={(event) => onType(event.target.value)}
      />
    </Dialog>
  );
}

export function WindowPalette(props: ComponentProps<typeof CommandPalette>) {
  const loaded = LatePalette.useLoaded();
  const typed = useRef('');
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    if (!loaded) {
      LatePalette.preload().catch((error: unknown) => {
        // never an undrawn dialog that keeps the keyboard
        close.current();
        report(error);
      });
      return;
    }
    // the palette has mounted and focused its field: a child's effects run before its parent's
    const field = document.activeElement;
    if (
      typed.current &&
      (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
    )
      typeInto(field, typed.current);
    typed.current = '';
  }, [loaded]);
  if (loaded) return <LatePalette {...props} />;
  return (
    <ArrivingPalette
      onType={(text) => {
        typed.current = text;
      }}
      onClose={props.onClose}
    />
  );
}

/** Fetches what an ordinary first action needs, while the window is idle. */
export const preloadLateParts = () => preloadWhenIdle([LatePalette]);
