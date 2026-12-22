import { tr } from '@/domain/language/text';
import { Button } from '@/renderer/ui/primitives';

export const projectManagerConsentText = tr(
  'VS Code Project Manager has a project list on this Mac. Use its projects as defined workspaces? Viewer reads the list and never changes it.',
);

export function ProjectManagerOffer({
  busy,
  onChoose,
}: {
  busy: boolean;
  onChoose(enabled: boolean): void;
}) {
  return (
    <section className="workspace-project-manager-offer" aria-label={tr('Use VS Code Projects')}>
      <p>{projectManagerConsentText}</p>
      <div>
        <Button variant="primary" disabled={busy} onClick={() => onChoose(true)}>
          {tr('Use VS Code Projects')}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => onChoose(false)}>
          {tr('Don’t Use')}
        </Button>
      </div>
    </section>
  );
}
