import { trNodes } from '@/renderer/ui/tr-nodes';
import { tr, trMessage } from '@/domain/language/text';
import { modelDataLabels } from '@/domain/models/permissions';
import type { ModelDataLevel } from '@/domain/models/permissions';
import { relativePathLabel } from '@/domain/files/paths';
import { baseName } from '@/domain/workspaces/planes';
import { Disclosure } from '@/renderer/ui/Disclosure';
import '@/renderer/canvases/canvas.css';
import { useEffect, useId, useRef } from 'react';
import type { ChatPane as Pane } from '@/domain/contracts';
import { acceptsDrop, droppedPaths } from '@/renderer/explorer/sections';
import { report } from '@/renderer/state/store';
import { ChoiceButton, MenuButton } from '@/renderer/ui/ChoiceMenu';
import { Icon } from '@/renderer/ui/Icon';
import { Empty, Loading } from '@/renderer/ui/primitives';
import { Composer } from './Composer';
import { Transcript } from './Transcript';
import { useConversation } from './useConversation';
import './chat.css';
import { useWorkspace } from '@/renderer/workspace/context';
import { flushCanvasWrites } from '@/renderer/canvases/writes';
import { messageAuthor } from './presentation';

// the button that gives the level the sentence above it names
const allowLabels: Readonly<Record<ModelDataLevel, string>> = {
  names: tr('Allow Names'),
  excerpts: tr('Allow Excerpts'),
  'full-text': tr('Allow Full Text'),
  images: tr('Allow Text and Pictures'),
};

export default function ChatPlane({ pane }: { pane: Pane }) {
  const workspace = useWorkspace();
  const errorID = useId();
  const { state, actions } = useConversation(pane);
  const {
    document,
    draft,
    providers,
    provider,
    permission,
    level,
    allowed,
    busy,
    recent,
    running,
    error,
  } = state;
  const seenCanvas = useRef<{ conversation: string; canvas?: string }>(undefined);
  useEffect(() => {
    if (!document) return;
    const previous = seenCanvas.current;
    seenCanvas.current = { conversation: document.id, canvas: document.canvasID };
    if (
      previous?.conversation === document.id &&
      previous.canvas !== document.canvasID &&
      document.canvasID &&
      document.status === 'running'
    )
      void workspace.openCanvas(document.canvasID, pane.id, false).catch(report);
  }, [document, pane.id, workspace]);
  if (!document)
    return error ? (
      <Empty icon="warning" title={tr('Can’t open this chat')} detail={error} />
    ) : (
      <Loading label={tr('Opening Chat…')} />
    );
  return (
    <section
      className="chat-plane"
      data-conversation-id={pane.conversationID}
      aria-label={tr('Conversation')}
      onDragOver={(event) => {
        if (acceptsDrop(event) && !running && !busy) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!acceptsDrop(event) || running || busy) return;
        event.preventDefault();
        void droppedPaths(event).then(actions.attach).catch(actions.reportError);
      }}
    >
      <header
        className="chat-toolbar"
        aria-label={tr('Chat controls')}
        data-viewer-overlay-protected="chat-toolbar"
      >
        <ChoiceButton
          className="chat-model"
          label={tr('Chat model')}
          value={provider?.id ?? ''}
          placeholder={tr('Choose a model')}
          choices={providers.map((item) => ({ value: item.id, label: item.name }))}
          onChoose={actions.selectProvider}
          disabled={busy || running || !providers.length}
        />
        <button type="button" disabled={busy || running} onClick={() => void actions.addFolder()}>
          {tr('Add Folder…')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void (async () => {
              const reply = await window.viewer.chat({ kind: 'canvas', id: document.id });
              if (!Array.isArray(reply) && reply.canvasID)
                await workspace.openCanvas(reply.canvasID, pane.id);
            })().catch(actions.reportError)
          }
        >
          {tr('Canvas')}
        </button>
        {/* one menu of the other conversations, filled as the plane opens: no second control
            appears beside the toolbar */}
        <MenuButton
          label={tr('Conversations')}
          disabled={busy}
          items={recent
            .filter((item) => item.id !== pane.conversationID)
            .map((item) => ({
              value: item.id,
              label: item.title,
              detail: item.problem ?? item.path,
            }))}
          onChoose={(id) => void actions.open(id)}
        />
        <MenuButton
          label={tr('More')}
          disabled={busy}
          items={[
            {
              value: 'open-canvas',
              label: tr('Open Canvas…'),
              unavailable: running ? tr('Wait for the reply to finish.') : undefined,
            },
            { value: 'tool-library', label: tr('Tool Library') },
            { value: 'export', label: tr('Export…') },
          ]}
          onChoose={(value) => {
            if (value === 'open-canvas') void actions.importCanvas();
            else if (value === 'tool-library') workspace.openToolLibrary(pane.id);
            else void actions.exportTranscript();
          }}
        />
      </header>
      <div className="chat-context" role="group" aria-label={tr('Attached context')}>
        <span className="chat-context-label">{tr('Context')}</span>
        {document.scopes.length ? (
          <ul className="chat-context-items">
            {document.scopes.map((scope) => {
              const relative = relativePathLabel(document.path, scope.path);
              // the conversation's own folder, by its name
              const label = relative === '.' ? baseName(scope.path) : relative;
              return (
                <li key={scope.path}>
                  <button
                    type="button"
                    title={scope.path}
                    aria-label={tr('Open {label}', { label })}
                    onClick={() =>
                      void workspace
                        .openPath(scope.path, {
                          paneID: pane.id,
                          linked: true,
                          activate: true,
                        })
                        .catch(actions.reportError)
                    }
                  >
                    <Icon name={scope.directory ? 'folder' : 'file'} size={14} />
                    <span>{label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p>{tr('Drop files or folders here to add context.')}</p>
        )}
      </div>
      {document.branch && (
        <div className="chat-branch">
          <button
            onClick={() =>
              void workspace
                .openChat(document.branch!.conversationID, pane.id, {
                  id: document.branch!.messageID,
                  start: document.branch!.start,
                  end: document.branch!.end,
                })
                .catch(actions.reportError)
            }
          >
            {tr('Source Conversation')}
          </button>
          <blockquote>{document.branch.quote}</blockquote>
          <Disclosure variant="compact" summary={tr('Inherited context')}>
            <p>{tr('Taken from the quoted message; later messages aren’t included.')}</p>
            {document.branch.context.map((message) => (
              <p key={message.id}>
                {messageAuthor(message)}: {message.text}
              </p>
            ))}
          </Disclosure>
        </div>
      )}
      <Transcript
        focusMessage={pane.focusMessage}
        messages={document.messages}
        onQuote={(selection) =>
          void (async () => {
            await flushCanvasWrites();
            const reply = await window.viewer.chat({
              kind: 'branch',
              id: document.id,
              revision: document.revision,
              ...selection,
            });
            if (!Array.isArray(reply)) await workspace.openChat(reply.id, pane.id);
          })().catch(actions.reportError)
        }
        running={running}
        onReview={actions.review}
        onOpen={(path) =>
          void workspace
            .openPath(path, { paneID: pane.id, linked: true, activate: true })
            .catch(actions.reportError)
        }
      />
      <footer className="chat-footer" data-viewer-overlay-protected="chat-composer">
        {error && (
          <p className="chat-error" role="alert" id={errorID}>
            <Icon name="warning" size={16} />
            <span>{trMessage(error)}</span>
          </p>
        )}
        {!provider ? (
          <div className="chat-setup">
            <p>{tr('Choose a model to start a conversation.')}</p>
            <button
              type="button"
              onClick={() => void window.viewer.openSettings('settings.providers').catch(report)}
            >
              {tr('Add a Model in Settings')}
            </button>
          </div>
        ) : permission.loading ? (
          <p className="chat-permission-loading" role="status">
            {tr('Checking data permission…')}
          </p>
        ) : !allowed ? (
          <div className="chat-permission">
            <p>
              {trNodes(
                level === 'names'
                  ? '{endpoint} needs permission to receive file names and your request.'
                  : '{endpoint} needs permission to receive {data}.',
                {
                  endpoint: <span className="chat-endpoint">{provider.endpoint}</span>,
                  data: modelDataLabels[level],
                },
              )}
            </p>
            <button type="button" disabled={busy} onClick={() => void actions.grantPermission()}>
              {allowLabels[level]}
            </button>
          </div>
        ) : null}
        <Composer
          target={pane.id + ':' + document.id}
          draft={draft}
          busy={busy}
          running={running}
          allowed={allowed}
          describedBy={error ? errorID : undefined}
          hint={
            !provider
              ? tr('Add a model in Settings to send a message.')
              : !allowed
                ? tr('You can write a message before allowing data access.')
                : running
                  ? tr('Reply in progress. You can write your next message.')
                  : undefined
          }
          onChange={actions.changed}
          onSend={() => void actions.send()}
          onStop={() => void actions.stop()}
        />
      </footer>
    </section>
  );
}
