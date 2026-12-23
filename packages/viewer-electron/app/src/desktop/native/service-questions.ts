/**
 * What Viewer asks in a native dialog before a service goes ahead. Each question names what will be
 * read, sent, run or removed; the service that asks holds the authority the answer gives.
 */
import type { BrowserWindow } from 'electron';
import type { HistorySource } from '@/domain/agents/sessions';
import { historyNames } from '@/domain/agents/sessions';
import { createTaskLabel } from '@/domain/agents/review';
import type { AgentTaskSetup } from '@/domain/agents/task-workflow';
import { taskWorkflowReviewDetail } from '@/domain/agents/task-workflow';
import type { ModelProvider } from '@/domain/services';
import type { SpeechProvider } from '@/domain/speech/providers';
import { tr } from '@/domain/language/text';
import { modelEndpoint } from '@/domain/models/permissions';
import { confirmNatively } from './native-confirmation';

type Parent = BrowserWindow | undefined;

export const askToRemoveShellCommand = (window: Parent, file: string) =>
  confirmNatively(
    window,
    tr('Uninstall the viewer shell command?'),
    tr(
      'Move this exact script to the Trash:\n{file}\n\nNo folder or shell startup file is changed.',
      { file },
    ),
    tr('Move to Trash'),
  );

/** A key saved before keys were tied to an endpoint is tied only once the person allows it. */
export const askToSendSavedKey = (window: Parent, provider: ModelProvider) =>
  confirmNatively(
    window,
    tr('Send your saved {name} API key to {modelEndpoint}?', {
      name: provider.name,
      modelEndpoint: modelEndpoint(provider),
    }),
    tr(
      'This key was saved before Viewer tied each key to the address it was entered for. Allow it, and it is sent only to this address from now on; to use it elsewhere, enter it again in Settings → Models.',
    ),
    tr('Allow'),
  );

export const askToSendRecordings = (window: BrowserWindow, provider: SpeechProvider) =>
  confirmNatively(
    window,
    tr('Allow recordings to {name}?', { name: provider.name }),
    tr(
      'Recordings up to 60 seconds will be sent to {endpoint} using {model}, when you finish recording or release the shortcut. No file names or document contents are attached. Audio access is separate from microphone permission. You can revoke it in Settings → Speech.',
      { endpoint: provider.endpoint, model: provider.model },
    ),
    tr('Allow recordings'),
  );

export const askToCreateTask = (window: Parent, setup: AgentTaskSetup) =>
  confirmNatively(
    window,
    tr('Create this branch task?'),
    taskWorkflowReviewDetail(setup),
    tr(createTaskLabel),
  );

export const askToSendWork = (window: BrowserWindow, detail: string) =>
  confirmNatively(window, tr('Send this work to the selected providers?'), detail, tr('Send'));

export function askToShowHistory(window: BrowserWindow, source: HistorySource): Promise<boolean> {
  const detail =
    source === 'codex'
      ? tr(
          'Viewer reads conversation titles and messages under ~/.codex/sessions and ~/.codex/session_index.jsonl.',
        )
      : source === 'claude'
        ? tr(
            'Viewer reads messages under ~/.claude/projects and checks the session list from ~/.local/bin/claude on Mac.',
          )
        : tr(
            'Viewer reads the conversation list from ~/.local/bin/agy on Mac. Antigravity does not supply messages in this list.',
          );
  return confirmNatively(
    window,
    tr('Show {client} history in Viewer?', { client: historyNames[source] }),
    detail +
      '\n\n' +
      tr(
        'All Viewer windows can see this history until you disconnect or quit. It can contain private information. Nothing is sent to a model.',
      ),
    tr('Show History'),
  );
}

export function askToWatchConversations(
  window: BrowserWindow,
  source: Exclude<HistorySource, 'agy'>,
): Promise<boolean> {
  const detail =
    source === 'codex'
      ? tr(
          'Viewer reads the end of each conversation under ~/.codex/sessions when it changes, and its title from ~/.codex/session_index.jsonl.',
        )
      : tr('Viewer reads the end of each conversation under ~/.claude/projects when it changes.');
  return confirmNatively(
    window,
    tr('Watch {client} conversations for finished turns and questions?', {
      client: historyNames[source],
    }),
    detail +
      '\n\n' +
      tr(
        'It looks for the client’s own record that a turn ended or that it asks you a question, then shows a notification with the project and the conversation’s title. Nothing is sent to a model, and nothing is started or resumed. Viewer reads only while notifications are on. This stays allowed until you turn it off in Settings → Agents.',
      ),
    tr('Watch'),
  );
}

export const askToGenerateModel = (window: Parent, prompt: string) =>
  confirmNatively(
    window,
    tr('Generate a 3D model with fal?'),
    tr(
      'Send the reviewed photo and object mask to fal.ai for Meta SAM 3D Objects. This is a paid generation using your fal account. Only these two images are sent. Selection: {prompt}',
      { prompt },
    ),
    tr('Generate 3D'),
  );

export const askToClearJournal = (window: Parent, file: string) =>
  confirmNatively(
    window,
    tr('Move Journal history to the Trash?'),
    tr(
      'Move this exact file, including all recorded events, to the OS Trash:\n{file}\n\nA new empty Journal will be created. Operation receipts, consent records and other logs are kept.',
      { file },
    ),
    tr('Move to Trash'),
  );

export const askToRemoveCheckpoint = (window: Parent) =>
  confirmNatively(
    window,
    tr('Remove this checkpoint?'),
    tr('Its saved copy is deleted and cannot be restored.'),
    tr('Remove'),
  );
