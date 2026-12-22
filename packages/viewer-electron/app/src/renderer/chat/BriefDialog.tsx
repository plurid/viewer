import { tr, trMessage } from '@/domain/language/text';
import { useState } from 'react';
import { chatDraftLimit } from '@/domain/models/chat';
import { errorText } from '@/renderer/ui/error-text';
import { CopyButton, Dialog } from '@/renderer/ui/primitives';
import { useWorkspace } from '@/renderer/workspace/context';
import { WorkDialog } from '@/renderer/agents/WorkDialog';
import './chat.css';

export function BriefDialog({
  initial,
  directory,
  onClose,
}: {
  initial: string;
  directory?: string;
  onClose(): void;
}) {
  const [delegating, setDelegating] = useState(false);
  const workspace = useWorkspace();
  const [text, setText] = useState(initial.slice(0, chatDraftLimit));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const draft = async () => {
    setBusy(true);
    try {
      await workspace.newChat([], text, false);
      onClose();
    } catch (e) {
      setProblem(errorText(e));
      setBusy(false);
    }
  };
  if (delegating && directory)
    return (
      <WorkDialog
        directory={directory}
        evidence={[{ name: 'Conversation excerpt', text }]}
        onClose={() => setDelegating(false)}
      />
    );
  return (
    <Dialog
      wide
      title={tr('Prepare Handoff')}
      className="handoff-dialog"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="handoff">
        <label htmlFor="handoff-brief">{tr('Handoff brief')}</label>
        <textarea
          data-autofocus
          id="handoff-brief"
          rows={10}
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
          maxLength={chatDraftLimit}
          disabled={busy}
        />
        <small>
          {tr(
            'Review this excerpt for private details. A chat draft saves this text locally without attaching files or sending a message.',
          )}
        </small>
        {problem && (
          <p role="alert" className="chat-error">
            {trMessage(problem)}
          </p>
        )}
      </div>
      <footer>
        <CopyButton
          copy={{ text }}
          appearance="text"
          label={tr('Copy Brief')}
          disabled={busy || !text.trim()}
        />
        {directory && (
          <button disabled={busy || !text.trim()} onClick={() => setDelegating(true)}>
            {tr('Delegate…')}
          </button>
        )}
        <button disabled={busy} onClick={onClose}>
          {tr('Cancel')}
        </button>
        <button className="primary" disabled={busy || !text.trim()} onClick={() => void draft()}>
          {tr('Open as Chat Draft')}
        </button>
      </footer>
    </Dialog>
  );
}
