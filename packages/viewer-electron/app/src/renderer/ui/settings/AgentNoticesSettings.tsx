import { tr, trMessage } from '@/domain/language/text';
import { Fragment, useEffect, useState } from 'react';
import { errorText } from '@/renderer/ui/error-text';
import { historyNames } from '@/domain/agents/sessions';
import type { NoticeRequest, NoticeState, WatchedSource } from '@/domain/agents/notices';
import { latestReplies } from '@/renderer/state/requests';
import { Button, Row } from '@/renderer/ui/primitives';
import type { SettingsEditor } from './editor';

const folders: Record<WatchedSource, string> = {
  codex: '~/.codex/sessions',
  claude: '~/.claude/projects',
};

/**
 * Under Say it aloud: the clients whose conversations Viewer watches for a finished turn, and a
 * test notification. A watch is the person's approval, given in a system dialog and kept by the
 * desktop: each switch shows that approval, and stays off when the dialog is cancelled.
 */
export function AgentNoticesDetail({ editor }: { editor: SettingsEditor }) {
  const { snapshot, error: setError } = editor;
  const { agents: on, spoken } = snapshot.settings.notifications;
  const [state, setState] = useState<NoticeState>();
  // a slow state read must not undo a change made after it
  const [request] = useState(latestReplies);
  const [ask] = useState(
    () => (wanted: NoticeRequest) =>
      request(window.viewer.agentNotices(wanted), setState, (error) => setError(errorText(error))),
  );
  useEffect(() => {
    ask({ kind: 'state' });
    return window.viewer.onEvent((event) => {
      if (event.type === 'agent-notices') ask({ kind: 'state' });
    });
  }, [ask, snapshot.revision]);
  if (!state) return null;
  return (
    <>
      {state.watchable.map((source) => {
        const watched = state.watching.includes(source);
        const problem = state.problems[source];
        return (
          <Fragment key={source}>
            <Row
              className="settings-row"
              data-watch-source={source}
              label={tr('Watch {value} conversations', { value: historyNames[source] })}
              detail={
                tr(
                  'Tells you when a turn ends or a question waits in a conversation you run in {client}, from the end of each conversation under {folder}.',
                  { client: historyNames[source], folder: folders[source] },
                ) +
                ' ' +
                (on || watched
                  ? tr('A system dialog asks you to confirm.')
                  : tr('Needs notifications on.'))
              }
              control={
                <input
                  type="checkbox"
                  checked={watched}
                  // an approval can always be taken back
                  disabled={!watched && !on}
                  onChange={(event) =>
                    ask({ kind: event.target.checked ? 'watch' : 'unwatch', source })
                  }
                />
              }
            />
            {problem && (
              <p className="settings-note" role="status">
                {trMessage(problem)}
              </p>
            )}
          </Fragment>
        );
      })}
      {!state.notifications && (
        <p className="settings-note">{tr('This version of Viewer shows no notifications.')}</p>
      )}
      {state.notifications && !state.speech && spoken && (
        <p className="settings-note">
          {tr('This version of Viewer shows notifications without the spoken line.')}
        </p>
      )}
      {state.failure && (
        <p className="settings-error" role="alert">
          {trMessage(state.failure)}
        </p>
      )}
      <div className="settings-actions" data-notice-actions>
        <Button
          variant="secondary"
          disabled={!on || !state.notifications}
          onClick={() => ask({ kind: 'test' })}
        >
          {tr('Send Test Notification')}
        </Button>
      </div>
    </>
  );
}
