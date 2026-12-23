/**
 * Repeats work while the window is visible. A hidden window keeps no timer; shown again, it catches
 * up at once and goes on. The first run is the caller's. Returns what ends it, so an effect can
 * return it as it is.
 */
export function whileVisible(work: () => void, interval: number): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const pause = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const go = () => {
    timer ??= setInterval(work, interval);
  };
  const changed = () => {
    if (document.hidden) return pause();
    if (timer !== undefined) return;
    go();
    work();
  };
  if (!document.hidden) go();
  document.addEventListener('visibilitychange', changed);
  return () => {
    pause();
    document.removeEventListener('visibilitychange', changed);
  };
}
