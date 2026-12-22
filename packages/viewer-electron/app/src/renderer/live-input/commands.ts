import { tr } from '@/domain/language/text';
import type { CommandDefinition } from '@/renderer/commands/registry';
import type { WindowScopes } from '@/renderer/commands/window-commands/scope';
import { getState } from '@/renderer/state/store';

/** Opens the workspace's Live Transcript plane. Offered only where live transcripts are on. */
export function liveInputWindowCommands({
  actions,
  windowScope,
}: WindowScopes): CommandDefinition[] {
  return [
    {
      id: 'live-transcript',
      label: 'Transcribe Live Audio…',
      group: 'Speech',
      icon: 'microphone',
      aliases: ['live captions', 'live transcript', 'lecture notes', 'subtitles', 'dictation'],
      detail: tr('Writes down what the microphone hears, on this Mac. No audio is kept.'),
      // the microphone is the person's to open
      humanOnly: true,
      when: (context) =>
        actions.ready && windowScope(context) && getState().bootstrap.liveInputAvailable === true,
      run: () => actions.workspace.openTranscript(),
    },
  ];
}
