import { tr } from '@/domain/language/text';
import { openInApp } from '@/renderer/state/recent-files';
import { useEffect, useState } from 'react';
import { report } from '@/renderer/state/store';

const names = new Map<string, { until: number; promise: Promise<string | undefined> }>();
function applicationName(path: string): Promise<string | undefined> {
  const cached = names.get(path);
  if (cached && cached.until > Date.now()) return cached.promise;
  // Resolve only for an explicit open control, never for every file or passive plane.
  const promise = window.viewer.applications([path]).then((choices) => choices.defaultName);
  const item = { until: Date.now() + 30000, promise };
  names.set(path, item);
  void promise.catch(() => {
    if (names.get(path) === item) names.delete(path);
  });
  if (names.size > 32) names.delete(names.keys().next().value!);
  return promise;
}

export function OpenDefaultButton({
  path,
  onOpen,
  onError = report,
}: {
  path: string;
  onOpen?(): void;
  onError?(error: unknown): void;
}) {
  const [application, setApplication] = useState<{ path: string; name?: string }>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void applicationName(path).then(
      (name) => {
        if (live) setApplication({ path, name });
      },
      () => {
        if (live) setApplication({ path });
      },
    );
    return () => {
      live = false;
    };
  }, [path]);
  // Shown once the app is known, so the button never changes its label and width under the
  // pointer, from Open to Open in Preview.
  if (application?.path !== path) return null;
  const label = application.name ? tr('Open in {name}', { name: application.name }) : tr('Open');
  return (
    <button
      className="open-default-button"
      disabled={busy}
      onClick={() => {
        onOpen?.();
        setBusy(true);
        void openInApp(path)
          .catch(onError)
          .finally(() => setBusy(false));
      }}
    >
      {label}
    </button>
  );
}
