/** What a failed run leaves for whoever reads it: the error, the page's state and a picture. */
import { pageCall } from '@tests/native/runtime/page-function';
import type { SmokeLaunch } from './launch';
import type { Smoke } from './session';

/** What the page shows when a run fails: visibility, focus, motion, canvases and text layers. */
function failureDiagnostics() {
  return {
    visibility: document.visibilityState,
    focus: document.hasFocus(),
    motion: document.querySelector('[data-plurid-motion]')?.getAttribute('data-plurid-motion'),
    canvas: Array.from(document.querySelectorAll('canvas'), (canvas) => ({
      width: canvas.width,
      height: canvas.height,
    })),
    textLayers: Array.from(document.querySelectorAll('.textLayer'), (layer) =>
      layer.innerHTML.slice(0, 200),
    ),
  };
}

export async function reportFailure(
  error: unknown,
  launch: SmokeLaunch,
  smoke: Smoke | undefined,
): Promise<void> {
  console.error(error);
  console.error(
    'Renderer diagnostics:',
    smoke?.rendererLog.slice(-10) ?? [],
    smoke?.exceptions ?? [],
  );
  console.error(launch.app.output().slice(-3500));
  if (!smoke?.connected()) return;
  console.error(
    await smoke.evaluate(pageCall(failureDiagnostics)).catch(() => 'No diagnostic DOM'),
  );
  await smoke.snapshot('failure.png').catch(() => undefined);
  console.error(await smoke.text().catch(() => 'Renderer unavailable'));
}
