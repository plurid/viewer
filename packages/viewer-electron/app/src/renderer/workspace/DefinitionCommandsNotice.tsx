import { plural } from '@/domain/plural';
import { tr, trMessage } from '@/domain/language/text';
import { useId } from 'react';
import { Button } from '@/renderer/ui/primitives';
import './definition-commands-notice.css';

interface DefinitionCommandsNoticeProps {
  count: number;
  disabledReason?: string;
  onRunAll(): void;
  onNotNow(): void;
}

export function DefinitionCommandsNotice({
  count,
  disabledReason,
  onRunAll,
  onNotNow,
}: DefinitionCommandsNoticeProps) {
  const reasonID = useId();
  if (count < 1) return null;
  const commands = plural(count, 'command');
  return (
    <section className="bar definition-commands-notice" aria-label={tr('Workspace commands')}>
      <span role="status">{tr('{commands} in this workspace', { commands })}</span>
      <Button
        variant="secondary"
        disabled={Boolean(disabledReason)}
        aria-describedby={disabledReason ? reasonID : undefined}
        onClick={onRunAll}
      >
        {count === 1 ? tr('Run Command') : tr('Run all {commands}', { commands })}
      </Button>
      <Button variant="secondary" onClick={onNotNow}>
        {tr('Not now')}
      </Button>
      {disabledReason ? (
        <p id={reasonID} role="status">
          {trMessage(disabledReason)}
        </p>
      ) : null}
    </section>
  );
}
