import type { Scene } from './types';

/** Why a run lists this scene without capturing it, if it does. `named` holds the scenes asked
 * for by id: naming one is the only way to let it replace what is on the clipboard. */
export function whyNotCaptured(scene: Scene, named: readonly string[]): string | undefined {
  if (scene.blocked) return scene.blocked;
  if (scene.replacesClipboard && !named.includes(scene.id))
    return 'It replaces what is on this Mac’s clipboard, so it runs only when named with --scene.';
  return undefined;
}
